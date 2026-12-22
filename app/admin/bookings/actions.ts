"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendBookingAdminNotification, sendBookingConfirmedEmail, sendBookingReceivedEmail } from "@/lib/email/send";
import type { BookingStatus } from "@/lib/supabase/types";
import { isSlotTakenError } from "@/lib/availability";

export type ActionResult = { ok: true } | { ok: false; message: string };

type AdminClient = ReturnType<typeof createAdminClient>;

function revalidateBooking(bookingId?: string) {
  revalidatePath("/admin/bookings");
  if (bookingId) revalidatePath(`/admin/bookings/${bookingId}`);
  revalidatePath("/admin");
  revalidatePath("/admin/calendar");
}

/** Every booking in the same multi-service visit as `bookingId` (just itself
 * for a single booking). select("*") keeps this working before the group
 * column exists. */
async function visitBookingIds(supabase: AdminClient, bookingId: string): Promise<string[]> {
  const { data: booking } = await supabase.from("bookings").select("*").eq("id", bookingId).single();
  const groupId = (booking as { booking_group_id?: string | null } | null)?.booking_group_id;
  if (!groupId) return [bookingId];
  const { data: group } = await supabase
    .from("bookings")
    .select("id, status")
    .eq("booking_group_id", groupId)
    .not("status", "in", "(cancelled,no_show)");
  const ids = (group ?? []).map((b) => b.id);
  return ids.includes(bookingId) ? ids : [bookingId, ...ids];
}

export async function updateBookingStatus(
  bookingId: string,
  status: BookingStatus,
): Promise<ActionResult> {
  const supabase = createAdminClient();

  // One deposit covers a whole multi-service visit, so taking it (or
  // confirming) moves every service in the visit along together. Cancel,
  // complete and no-show stay per service (one guest may not turn up).
  const groupWide = status === "confirmed" || status === "deposit_paid";
  const ids = groupWide ? await visitBookingIds(supabase, bookingId) : [bookingId];

  const { error } = await supabase.from("bookings").update({ status }).in("id", ids);
  if (error) return { ok: false, message: "Could not update the booking." };

  // Confirming means the deposit came in -- stamp it if it wasn't recorded
  // separately, so payment history isn't left blank.
  if (status === "confirmed" || status === "deposit_paid") {
    await supabase
      .from("bookings")
      .update({ deposit_paid_at: new Date().toISOString() })
      .in("id", ids)
      .is("deposit_paid_at", null);
  }

  if (status === "confirmed") {
    const [clientEmail, adminEmail] = await Promise.allSettled([
      sendBookingConfirmedEmail(bookingId),
      sendBookingAdminNotification(bookingId, "confirmed"),
    ]);
    if (clientEmail.status === "rejected") console.error("Failed to send booking-confirmed email", clientEmail.reason);
    if (adminEmail.status === "rejected") console.error("Failed to send booking-confirmed admin email", adminEmail.reason);
  }

  ids.forEach((id) => revalidateBooking(id));
  return { ok: true };
}

/** Permanently removes a booking (and its inspiration photos). The client
 * record is kept -- it may have other bookings. No email is sent; cancel
 * first if the client should be told. */
export async function deleteBooking(bookingId: string): Promise<ActionResult> {
  const supabase = createAdminClient();

  const { data: booking } = await supabase
    .from("bookings")
    .select("inspiration_image_urls")
    .eq("id", bookingId)
    .single();

  const { error } = await supabase.from("bookings").delete().eq("id", bookingId);
  if (error) {
    console.error("Booking delete failed:", error);
    return { ok: false, message: "Could not delete the booking." };
  }

  const photoPaths: string[] = booking?.inspiration_image_urls ?? [];
  if (photoPaths.length > 0) {
    const { error: storageError } = await supabase.storage.from("inspiration-photos").remove(photoPaths);
    if (storageError) console.error("Failed to remove inspiration photos for deleted booking", storageError);
  }

  revalidateBooking(bookingId);
  revalidatePath("/admin/clients", "layout");
  return { ok: true };
}

function addMinutesToTime(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const hh = Math.floor(total / 60).toString().padStart(2, "0");
  const mm = (total % 60).toString().padStart(2, "0");
  return `${hh}:${mm}:00`;
}

function toTimeWithSeconds(time: string) {
  return time.length === 5 ? `${time}:00` : time;
}

// ---------------------------------------------------------------------------
// Moving bookings, alone or as a whole multi-service visit
// ---------------------------------------------------------------------------

const MINUTES_PER_DAY = 24 * 60;

/** Minutes since the epoch for a date + "HH:MM[:SS]" (Lagos local, no DST). */
function toAbsMinutes(date: string, time: string) {
  const [h, m] = time.split(":").map(Number);
  return Date.parse(`${date}T00:00:00Z`) / 60000 + h * 60 + m;
}

function fromAbsMinutes(abs: number) {
  const day = Math.floor(abs / MINUTES_PER_DAY);
  const minutes = abs - day * MINUTES_PER_DAY;
  return {
    date: new Date(day * MINUTES_PER_DAY * 60000).toISOString().slice(0, 10),
    time: addMinutesToTime("00:00:00", minutes),
  };
}

type Move = { id: string; fromAbs: number; date: string; start: string; end: string };

/** The other active bookings in `bookingId`'s visit, shifted by `deltaMinutes`
 * (same length each, so the visit keeps its shape). Empty for a single booking. */
async function siblingMoves(supabase: AdminClient, bookingId: string, deltaMinutes: number): Promise<Move[]> {
  const { data: booking } = await supabase.from("bookings").select("*").eq("id", bookingId).single();
  const groupId = (booking as { booking_group_id?: string | null } | null)?.booking_group_id;
  if (!groupId) return [];

  const { data: siblings } = await supabase
    .from("bookings")
    .select("id, booking_date, start_time, end_time")
    .eq("booking_group_id", groupId)
    .neq("id", bookingId)
    .not("status", "in", "(cancelled,no_show)");

  return (siblings ?? []).map((s) => {
    const fromAbs = toAbsMinutes(s.booking_date, s.start_time);
    const length = toAbsMinutes(s.booking_date, s.end_time) - fromAbs;
    const to = fromAbsMinutes(fromAbs + deltaMinutes);
    return { id: s.id, fromAbs, date: to.date, start: to.time, end: addMinutesToTime(to.time, length) };
  });
}

/** Writes moves one row at a time in the direction of travel, so a booking
 * never lands on a start time a sibling hasn't vacated yet (the unique
 * start-time index would reject it). `extra` adds other column updates per id. */
async function applyMoves(
  supabase: AdminClient,
  moves: Move[],
  deltaMinutes: number,
  extra: Record<string, Record<string, unknown>> = {},
) {
  const ordered = [...moves].sort((a, b) => (deltaMinutes > 0 ? b.fromAbs - a.fromAbs : a.fromAbs - b.fromAbs));
  for (const move of ordered) {
    const { error } = await supabase
      .from("bookings")
      .update({ booking_date: move.date, start_time: move.start, end_time: move.end, ...(extra[move.id] ?? {}) })
      .eq("id", move.id);
    if (error) return error;
  }
  return null;
}

function moveErrorMessage(error: { code?: string } | null, movedVisit: boolean): string {
  if (isSlotTakenError(error?.code)) {
    return movedVisit
      ? "Another booking already starts at one of those times. Some of the visit may have moved; check the Group visit card."
      : "Another booking already starts at that time.";
  }
  return movedVisit ? "Could not move the whole visit. Check the Group visit card." : "Could not save the booking.";
}

/** Total minutes for a booking's price tier(s). */
async function bookingDuration(supabase: AdminClient, priceIds: string[]) {
  if (!priceIds.length) return 60;
  const { data: prices } = await supabase.from("service_prices").select("id, duration_minutes").in("id", priceIds);
  return prices?.length ? prices.reduce((sum, p) => sum + p.duration_minutes, 0) : 60;
}

/** Moves a booking to a new date/time. For a multi-service visit,
 * `moveVisit` (the default) shifts every other service by the same amount so
 * the visit stays back-to-back. */
export async function rescheduleBooking(
  bookingId: string,
  date: string,
  startTime: string,
  moveVisit = true,
): Promise<ActionResult> {
  const supabase = createAdminClient();

  const { data: booking, error: fetchError } = await supabase
    .from("bookings")
    .select("booking_date, start_time, service_price_id, followup_service_price_id")
    .eq("id", bookingId)
    .single();
  if (fetchError || !booking) return { ok: false, message: "Booking not found." };

  const priceIds = [booking.service_price_id, booking.followup_service_price_id].filter(Boolean) as string[];
  const durationMinutes = await bookingDuration(supabase, priceIds);

  const start = toTimeWithSeconds(startTime);
  const fromAbs = toAbsMinutes(booking.booking_date, booking.start_time);
  const delta = toAbsMinutes(date, start) - fromAbs;

  const self: Move = { id: bookingId, fromAbs, date, start, end: addMinutesToTime(start, durationMinutes) };
  const siblings = moveVisit ? await siblingMoves(supabase, bookingId, delta) : [];
  const error = await applyMoves(supabase, [self, ...siblings], delta);
  if (error) return { ok: false, message: moveErrorMessage(error, siblings.length > 0) };

  [bookingId, ...siblings.map((s) => s.id)].forEach((id) => revalidateBooking(id));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Admin-created and edited bookings (walk-ins, DM/WhatsApp bookings, changes
// agreed with the client). Unlike the public flow these may be placed
// outside business hours -- only the DB start-time constraint is enforced.
// ---------------------------------------------------------------------------

/** One service: who it's for, the tier (and removal follow-up) and extras. */
const serviceItemSchema = z.object({
  servicePriceId: z.string().uuid(),
  followupServicePriceId: z.string().uuid().nullable().optional(),
  addonIds: z.array(z.string().uuid()).default([]),
  // Who this service is for; empty/null = the client themself.
  guestName: z.string().trim().max(60).nullable().optional(),
});

const appointmentSchema = serviceItemSchema.extend({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
  // Editing one service of a multi-service visit: shift the others with it.
  moveVisit: z.boolean().default(true),
});

const createSchema = z.object({
  // Services in the order they're done, back-to-back from startTime.
  items: z.array(serviceItemSchema).min(1).max(8),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(20),
  email: z.string().trim().email().optional().or(z.literal("")),
  instagram: z.string().trim().max(60).optional().or(z.literal("")),
  status: z.enum(["pending_payment", "confirmed"]),
  notifyClient: z.boolean().default(false),
});

export type AdminAppointmentInput = z.input<typeof appointmentSchema>;
export type AdminCreateBookingInput = z.input<typeof createSchema>;

type Priced = {
  serviceId: string;
  subtotal: number;
  durationMinutes: number;
};

/** Prices one service from the DB (never trusts client-side totals).
 * `allowIds` lets an edit keep a price tier or extra that has since been
 * deactivated, so old bookings can still be saved. */
async function priceAppointment(
  supabase: AdminClient,
  input: z.output<typeof serviceItemSchema>,
  allowIds: Set<string> = new Set(),
): Promise<{ ok: true; priced: Priced } | { ok: false; message: string }> {
  const priceIds = [input.servicePriceId, input.followupServicePriceId].filter(Boolean) as string[];
  const { data: prices } = await supabase
    .from("service_prices")
    .select("id, service_id, price_ngn, duration_minutes, active, services(slug)")
    .in("id", priceIds);

  const main = prices?.find((p) => p.id === input.servicePriceId);
  const followup = input.followupServicePriceId
    ? prices?.find((p) => p.id === input.followupServicePriceId)
    : null;
  const usable = (p: { id: string; active: boolean }) => p.active || allowIds.has(p.id);

  if (!main || !usable(main)) return { ok: false, message: "That service option is no longer available." };
  if (input.followupServicePriceId) {
    // Many-to-one embed: PostgREST returns an object, not the array the untyped client assumes.
    const mainSlug = (main.services as unknown as { slug: string } | null)?.slug;
    if (!followup || !usable(followup) || mainSlug !== "removal" || followup.service_id === main.service_id) {
      return { ok: false, message: "A follow-up set can only be added after a removal." };
    }
  }

  let addonTotal = 0;
  if (input.addonIds.length) {
    const unique = Array.from(new Set(input.addonIds));
    const { data: addons } = await supabase.from("addons").select("id, price_ngn, active").in("id", unique);
    if (!addons || addons.length !== unique.length || addons.some((a) => !usable(a))) {
      return { ok: false, message: "One of the selected extras is no longer available." };
    }
    addonTotal = addons.reduce((sum, a) => sum + a.price_ngn, 0);
  }

  return {
    ok: true,
    priced: {
      serviceId: main.service_id,
      subtotal: main.price_ngn + (followup?.price_ngn ?? 0) + addonTotal,
      durationMinutes: main.duration_minutes + (followup?.duration_minutes ?? 0),
    },
  };
}

async function getDepositPercent(supabase: AdminClient) {
  const { data } = await supabase.from("settings").select("deposit_percent").eq("id", 1).single();
  return data?.deposit_percent ?? 20;
}

/** Creates a booking from the admin. Several services become one visit:
 * a row each, back-to-back from the start time, sharing a group id. */
export async function createAdminBooking(
  input: AdminCreateBookingInput,
): Promise<{ ok: true; bookingId: string } | { ok: false; message: string }> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Please check the form and try again." };
  const data = parsed.data;
  const supabase = createAdminClient();

  const priced: Priced[] = [];
  for (const item of data.items) {
    const pricing = await priceAppointment(supabase, item);
    if (!pricing.ok) return pricing;
    priced.push(pricing.priced);
  }

  // Match an existing client by phone, but never blank out details they
  // gave before just because this form left them empty.
  const { data: existing } = await supabase.from("clients").select("id").eq("phone", data.phone).maybeSingle();
  let clientId = existing?.id as string | undefined;
  if (clientId) {
    await supabase
      .from("clients")
      .update({
        name: data.name,
        ...(data.email ? { email: data.email } : {}),
        ...(data.instagram ? { instagram: data.instagram } : {}),
      })
      .eq("id", clientId);
  } else {
    const { data: created, error } = await supabase
      .from("clients")
      .insert({
        name: data.name,
        phone: data.phone,
        whatsapp: data.phone,
        email: data.email || null,
        instagram: data.instagram || null,
      })
      .select("id")
      .single();
    if (error || !created) return { ok: false, message: "Could not save the client's details." };
    clientId = created.id;
  }

  const depositPercent = await getDepositPercent(supabase);
  const isGroup = data.items.length > 1 || Boolean(data.items[0].guestName);
  const groupId = isGroup ? randomUUID() : null;

  let cursor = toTimeWithSeconds(data.startTime);
  const rows = data.items.map((item, index) => {
    const p = priced[index];
    const deposit = Math.round((p.subtotal * depositPercent) / 100);
    const start = cursor;
    cursor = addMinutesToTime(start, p.durationMinutes);
    return {
      client_id: clientId,
      service_id: p.serviceId,
      service_price_id: item.servicePriceId,
      followup_service_price_id: item.followupServicePriceId ?? null,
      addon_ids: item.addonIds,
      booking_date: data.date,
      start_time: start,
      end_time: cursor,
      subtotal_ngn: p.subtotal,
      deposit_ngn: deposit,
      balance_ngn: p.subtotal - deposit,
      status: data.status,
      deposit_paid_at: data.status === "confirmed" ? new Date().toISOString() : null,
      notes: index === 0 ? data.notes || null : null,
      // Only sent for visits, so single bookings don't depend on these columns.
      ...(groupId ? { booking_group_id: groupId, guest_name: item.guestName || null } : {}),
    };
  });

  // One multi-row insert: if any start time is taken, none of the visit is saved.
  const { data: inserted, error } = await supabase.from("bookings").insert(rows).select("id, start_time");

  if (error || !inserted?.length) {
    if (isSlotTakenError(error?.code)) {
      return {
        ok: false,
        message: isGroup
          ? "Another booking already starts at one of those times. Try a different start time."
          : "Another booking already starts at that time.",
      };
    }
    return { ok: false, message: "Could not create the booking." };
  }

  const lead = inserted.reduce((a, b) => (a.start_time <= b.start_time ? a : b));

  if (data.notifyClient && data.email) {
    try {
      if (data.status === "confirmed") await sendBookingConfirmedEmail(lead.id);
      else await sendBookingReceivedEmail(lead.id);
    } catch (err) {
      console.error("Failed to send admin-booking email", err);
    }
  }

  revalidateBooking();
  revalidatePath("/admin/clients");
  return { ok: true, bookingId: lead.id };
}

/** Edits one service. Its guest name can change too, and for a multi-service
 * visit, a new date/start time moves the rest of the visit with it unless
 * `moveVisit` is false. */
export async function updateAdminBooking(
  bookingId: string,
  input: AdminAppointmentInput,
): Promise<ActionResult> {
  const parsed = appointmentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Please check the form and try again." };
  const data = parsed.data;
  const supabase = createAdminClient();

  // "*" so this works before the group columns exist.
  const { data: current } = await supabase.from("bookings").select("*").eq("id", bookingId).single();
  if (!current) return { ok: false, message: "Booking not found." };

  const keep = new Set<string>(
    [current.service_price_id, current.followup_service_price_id, ...(current.addon_ids ?? [])].filter(Boolean),
  );
  const pricing = await priceAppointment(supabase, data, keep);
  if (!pricing.ok) return pricing;
  const { priced } = pricing;

  // A deposit that's already been paid stays what was paid; only the
  // balance moves with the new total.
  const deposit = current.deposit_paid_at
    ? current.deposit_ngn
    : Math.round((priced.subtotal * (await getDepositPercent(supabase))) / 100);
  const start = toTimeWithSeconds(data.startTime);

  const fromAbs = toAbsMinutes(current.booking_date, current.start_time);
  const delta = toAbsMinutes(data.date, start) - fromAbs;
  const inGroup = Boolean(current.booking_group_id);

  const self: Move = { id: bookingId, fromAbs, date: data.date, start, end: addMinutesToTime(start, priced.durationMinutes) };
  const siblings = inGroup && data.moveVisit && delta !== 0 ? await siblingMoves(supabase, bookingId, delta) : [];

  const error = await applyMoves(supabase, [self, ...siblings], delta, {
    [bookingId]: {
      service_id: priced.serviceId,
      service_price_id: data.servicePriceId,
      followup_service_price_id: data.followupServicePriceId ?? null,
      addon_ids: data.addonIds,
      subtotal_ngn: priced.subtotal,
      deposit_ngn: deposit,
      balance_ngn: Math.max(0, priced.subtotal - deposit),
      notes: data.notes || null,
      ...(inGroup ? { guest_name: data.guestName || null } : {}),
    },
  });
  if (error) return { ok: false, message: moveErrorMessage(error, siblings.length > 0) };

  [bookingId, ...siblings.map((s) => s.id)].forEach((id) => revalidateBooking(id));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Deposit payment record
// ---------------------------------------------------------------------------

const depositSchema = z.object({
  method: z.enum(["bank_transfer", "cash", "pos", "other"]),
  reference: z.string().trim().max(120).optional().or(z.literal("")),
  // <input type="datetime-local"> value, entered in Lagos time (UTC+1, no DST).
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
});

export async function recordDeposit(bookingId: string, formData: FormData): Promise<ActionResult> {
  const parsed = depositSchema.safeParse({
    method: formData.get("method"),
    reference: formData.get("reference") ?? "",
    paidAt: formData.get("paidAt"),
  });
  if (!parsed.success) return { ok: false, message: "Please choose a payment method and date." };

  const supabase = createAdminClient();
  const { data: booking } = await supabase.from("bookings").select("status").eq("id", bookingId).single();
  if (!booking) return { ok: false, message: "Booking not found." };

  // The deposit is paid once for the whole visit.
  const ids = await visitBookingIds(supabase, bookingId);
  const payment = {
    deposit_paid_at: new Date(`${parsed.data.paidAt}:00+01:00`).toISOString(),
    payment_method: parsed.data.method,
    payment_reference: parsed.data.reference || null,
  };

  const { error } = await supabase.from("bookings").update(payment).in("id", ids);
  if (error) return { ok: false, message: "Could not save the payment." };
  // Recording the money moves waiting bookings along; anything further
  // along (confirmed, completed...) keeps its status.
  await supabase.from("bookings").update({ status: "deposit_paid" }).in("id", ids).eq("status", "pending_payment");

  ids.forEach((id) => revalidateBooking(id));
  return { ok: true };
}

export async function clearDeposit(bookingId: string): Promise<ActionResult> {
  const supabase = createAdminClient();
  const ids = await visitBookingIds(supabase, bookingId);
  const { error } = await supabase
    .from("bookings")
    .update({ deposit_paid_at: null, payment_method: null, payment_reference: null })
    .in("id", ids);
  if (error) return { ok: false, message: "Could not clear the payment." };

  ids.forEach((id) => revalidateBooking(id));
  return { ok: true };
}
