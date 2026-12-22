"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendBookingAdminNotification, sendBookingReceivedEmail } from "@/lib/email/send";
import { isSlotTakenError, isTimeInsideBooking, rangeOverlapsBooking } from "@/lib/availability";

/** Most services one online booking can hold (matches the wizard). */
const MAX_ITEMS = 6;

const itemSchema = z.object({
  servicePriceId: z.string().uuid(),
  // Removal only: the set done straight after removal.
  nextServicePriceId: z.string().uuid().nullable().optional(),
  addonIds: z.array(z.string().uuid()).default([]),
  // Who this service is for; null/empty = the person booking.
  guestName: z.string().trim().max(60).nullable().optional(),
});

const createBookingSchema = z.object({
  // Services in the order they're done, back-to-back from startTime.
  items: z.array(itemSchema).min(1).max(MAX_ITEMS),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(20),
  email: z.string().trim().email(),
  instagram: z.string().trim().max(60).optional().or(z.literal("")),
  inspirationPaths: z.array(z.string()).max(3).default([]),
  // "Book this look": the gallery item the client booked from, if any.
  galleryItemId: z.string().uuid().nullable().optional(),
  policyAccepted: z.literal(true),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
});

export type CreateBookingInput = z.input<typeof createBookingSchema>;

export type CreateBookingResult =
  | { ok: true; bookingId: string }
  | { ok: false; error: "validation" | "slot_taken" | "unknown"; message: string };

function toTimeWithSeconds(time: string) {
  return time.length === 5 ? `${time}:00` : time;
}

function addMinutesToTime(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const hh = Math.floor(total / 60)
    .toString()
    .padStart(2, "0");
  const mm = (total % 60).toString().padStart(2, "0");
  return `${hh}:${mm}:00`;
}

const UNAVAILABLE = { ok: false, error: "validation", message: "That service option is no longer available." } as const;

export async function createBooking(input: CreateBookingInput): Promise<CreateBookingResult> {
  const parsed = createBookingSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation", message: "Please check the form and try again." };
  }
  const data = parsed.data;
  const supabase = createAdminClient();

  // --- Look up every price tier and add-on the visit uses, in one go each ---
  const priceIds = Array.from(
    new Set(data.items.flatMap((i) => [i.servicePriceId, ...(i.nextServicePriceId ? [i.nextServicePriceId] : [])])),
  );
  const { data: priceRows, error: priceError } = await supabase
    .from("service_prices")
    .select("id, service_id, price_ngn, duration_minutes, active")
    .in("id", priceIds);
  if (priceError || !priceRows || priceRows.length !== priceIds.length || priceRows.some((p) => !p.active)) {
    return UNAVAILABLE;
  }
  const priceById = new Map(priceRows.map((p) => [p.id, p]));

  const { data: serviceRows } = await supabase
    .from("services")
    .select("id, slug")
    .in("id", Array.from(new Set(priceRows.map((p) => p.service_id))));
  const slugById = new Map((serviceRows ?? []).map((s) => [s.id, s.slug]));

  const addonIds = Array.from(new Set(data.items.flatMap((i) => i.addonIds)));
  const addonPriceById = new Map<string, number>();
  if (addonIds.length > 0) {
    const { data: addonRows, error: addonError } = await supabase
      .from("addons")
      .select("id, price_ngn, active")
      .in("id", addonIds);
    if (addonError || !addonRows || addonRows.length !== addonIds.length || addonRows.some((a) => !a.active)) {
      return { ok: false, error: "validation", message: "One of the selected extras is no longer available." };
    }
    addonRows.forEach((a) => addonPriceById.set(a.id, a.price_ngn));
  }

  // A look that was hidden/deleted since the client opened the page shouldn't
  // block the booking -- just drop the reference.
  let galleryItemId: string | null = null;
  if (data.galleryItemId) {
    const { data: look } = await supabase
      .from("gallery_items")
      .select("id")
      .eq("id", data.galleryItemId)
      .eq("active", true)
      .maybeSingle();
    galleryItemId = look?.id ?? null;
  }

  const { data: settings } = await supabase
    .from("settings")
    .select("deposit_percent")
    .eq("id", 1)
    .single();
  const depositPercent = settings?.deposit_percent ?? 20;

  // --- Price and time each service, back-to-back from the chosen start ---
  const visitStart = toTimeWithSeconds(data.startTime);
  let cursor = visitStart;
  const planned = [];
  for (const item of data.items) {
    const price = priceById.get(item.servicePriceId)!;
    const next = item.nextServicePriceId ? priceById.get(item.nextServicePriceId)! : null;
    // Only removal can be followed by another service, and not by itself.
    if (next && (slugById.get(price.service_id) !== "removal" || next.service_id === price.service_id)) {
      return UNAVAILABLE;
    }

    const subtotal =
      price.price_ngn +
      (next?.price_ngn ?? 0) +
      item.addonIds.reduce((sum, id) => sum + (addonPriceById.get(id) ?? 0), 0);
    // Rounded per service, exactly like the wizard's summary.
    const deposit = Math.round((subtotal * depositPercent) / 100);
    const start = cursor;
    const end = addMinutesToTime(start, price.duration_minutes + (next?.duration_minutes ?? 0));
    cursor = end;

    planned.push({ item, price, next, subtotal, deposit, start, end });
  }
  const visitEnd = cursor;
  const isGroup = planned.length > 1 || Boolean(data.items[0].guestName);

  // The calendar hides taken times, but a page left open can still submit
  // one -- reject it here before creating anything. A multi-service visit
  // needs its whole back-to-back run clear.
  const { data: sameDay } = await supabase
    .from("bookings")
    .select("start_time, end_time")
    .eq("booking_date", data.date)
    .not("status", "in", "(cancelled,no_show)");
  const taken = (sameDay ?? []).map((b) => ({ start: b.start_time, end: b.end_time }));
  const clash =
    planned.length > 1 ? rangeOverlapsBooking(visitStart, visitEnd, taken) : isTimeInsideBooking(visitStart, taken);
  if (clash) {
    return {
      ok: false,
      error: "slot_taken",
      message:
        planned.length > 1
          ? "Part of that time was just booked by someone else. Please pick another start time."
          : "That time was just booked by someone else. Please pick another slot.",
    };
  }

  const { data: client, error: clientError } = await supabase
    .from("clients")
    .upsert(
      {
        name: data.name,
        phone: data.phone,
        whatsapp: data.phone,
        email: data.email,
        instagram: data.instagram || null,
      },
      { onConflict: "phone" },
    )
    .select("id")
    .single();

  if (clientError || !client) {
    return { ok: false, error: "unknown", message: "Could not save your details. Please try again." };
  }

  // One row per service so the calendar, lists and payments work as before;
  // a shared group id ties the visit together. Photos, notes and the chosen
  // look are stored once, on the first service.
  const groupId = isGroup ? randomUUID() : null;
  const rows = planned.map((p, index) => ({
    client_id: client.id,
    service_id: p.price.service_id,
    service_price_id: p.price.id,
    followup_service_price_id: p.next?.id ?? null,
    addon_ids: p.item.addonIds,
    booking_date: data.date,
    start_time: p.start,
    end_time: p.end,
    subtotal_ngn: p.subtotal,
    deposit_ngn: p.deposit,
    balance_ngn: p.subtotal - p.deposit,
    status: "pending_payment",
    inspiration_image_urls: index === 0 ? data.inspirationPaths : [],
    policy_accepted_at: new Date().toISOString(),
    notes: index === 0 ? data.notes || null : null,
    // Only sent when set, so ordinary bookings don't depend on these columns.
    ...(index === 0 && galleryItemId ? { gallery_item_id: galleryItemId } : {}),
    ...(groupId ? { booking_group_id: groupId, guest_name: p.item.guestName || null } : {}),
  }));

  // A single multi-row insert is one statement, so if any start time is
  // taken (unique index) none of the visit is saved.
  const { data: inserted, error: bookingError } = await supabase
    .from("bookings")
    .insert(rows)
    .select("id, start_time");

  if (bookingError || !inserted?.length) {
    if (isSlotTakenError(bookingError?.code)) {
      return {
        ok: false,
        error: "slot_taken",
        message: "That time was just booked by someone else. Please pick another slot.",
      };
    }
    // Group columns missing = supabase/schema.sql's latest section hasn't been run yet.
    if (groupId && (bookingError?.code === "PGRST204" || bookingError?.code === "42703")) {
      console.error("Group booking columns missing -- run the multi-service section of supabase/schema.sql", bookingError);
      return {
        ok: false,
        error: "unknown",
        message: "Booking several services at once isn't available just yet. Please book one service, or message us on WhatsApp.",
      };
    }
    console.error("Booking insert failed", bookingError);
    return { ok: false, error: "unknown", message: "Something went wrong creating your booking." };
  }

  // The visit's first service is its "lead" booking: the confirmation page and
  // emails start from it and pull in the rest of the group.
  const lead = inserted.reduce((a, b) => (a.start_time <= b.start_time ? a : b));

  // Best-effort -- a failed email should never block a successful booking.
  const [clientEmail, adminEmail] = await Promise.allSettled([
    sendBookingReceivedEmail(lead.id),
    sendBookingAdminNotification(lead.id, "new"),
  ]);
  if (clientEmail.status === "rejected") console.error("Failed to send booking-received email", clientEmail.reason);
  if (adminEmail.status === "rejected") console.error("Failed to send new-booking admin email", adminEmail.reason);

  return { ok: true, bookingId: lead.id };
}
