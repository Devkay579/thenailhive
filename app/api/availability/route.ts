import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { computeAvailableSlots, nowInLagos, todayInLagos, type TimeInterval } from "@/lib/availability";

const querySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // Every service tier in the visit, in order (repeats allowed: two people
  // having the same set). Sent by the booking wizard.
  priceIds: z.array(z.string().uuid()).min(1).max(12).optional(),
  // Single-service form (admin booking form).
  servicePriceId: z.string().uuid().optional(),
  // Removal bookings: the set done straight after removal, in the same slot.
  nextServicePriceId: z.string().uuid().optional(),
  // "1" = only offer start times where the whole visit fits.
  fit: z.literal("1").optional(),
});

// Minimum lead time for a same-day booking.
const SAME_DAY_LEAD_MINUTES = 60;

export async function GET(request: NextRequest) {
  const parsed = querySchema.safeParse({
    date: request.nextUrl.searchParams.get("date"),
    priceIds: request.nextUrl.searchParams.get("priceIds")?.split(",").filter(Boolean),
    servicePriceId: request.nextUrl.searchParams.get("servicePriceId") ?? undefined,
    nextServicePriceId: request.nextUrl.searchParams.get("nextServicePriceId") ?? undefined,
    fit: request.nextUrl.searchParams.get("fit") ?? undefined,
  });

  if (!parsed.success || (!parsed.data.priceIds && !parsed.data.servicePriceId)) {
    return NextResponse.json({ error: "Invalid date or service" }, { status: 400 });
  }

  const { date, servicePriceId, nextServicePriceId, fit } = parsed.data;
  const priceIds =
    parsed.data.priceIds ?? [servicePriceId!, ...(nextServicePriceId ? [nextServicePriceId] : [])];

  if (date < todayInLagos()) {
    return NextResponse.json({ slots: [] });
  }

  const supabase = createAdminClient();

  const uniqueIds = Array.from(new Set(priceIds));
  const { data: servicePrices, error: servicePriceError } = await supabase
    .from("service_prices")
    .select("id, duration_minutes")
    .in("id", uniqueIds)
    .eq("active", true);

  if (servicePriceError || !servicePrices || servicePrices.length !== uniqueIds.length) {
    return NextResponse.json({ error: "Unknown service option" }, { status: 404 });
  }

  // Sum per listed tier, so the same set booked for two people counts twice.
  const durationById = new Map(servicePrices.map((p) => [p.id, p.duration_minutes]));
  const durationMinutes = priceIds.reduce((sum, id) => sum + (durationById.get(id) ?? 0), 0);

  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();

  const [{ data: hours }, { data: blocked }, { data: bookings }] = await Promise.all([
    supabase
      .from("business_hours")
      .select("open_time, close_time, is_closed")
      .eq("weekday", weekday)
      .single(),
    supabase.from("blocked_slots").select("start_time, end_time").eq("date", date),
    supabase
      .from("bookings")
      .select("start_time, end_time")
      .eq("booking_date", date)
      .not("status", "in", "(cancelled,no_show)"),
  ]);

  if (!hours) {
    return NextResponse.json({ slots: [] });
  }

  const wholeDayBlocked = (blocked ?? []).some((b) => !b.start_time || !b.end_time);
  const blockedIntervals: TimeInterval[] = wholeDayBlocked
    ? []
    : (blocked ?? []).map((b) => ({ start: b.start_time!, end: b.end_time! }));

  const bookedIntervals: TimeInterval[] = (bookings ?? []).map((b) => ({ start: b.start_time, end: b.end_time }));

  const isToday = date === todayInLagos();
  const minStartMinutes = isToday
    ? (() => {
        const now = nowInLagos();
        return now.getUTCHours() * 60 + now.getUTCMinutes() + SAME_DAY_LEAD_MINUTES;
      })()
    : undefined;

  const slots = computeAvailableSlots({
    businessHours: {
      open_time: hours.open_time,
      close_time: hours.close_time,
      is_closed: hours.is_closed || wholeDayBlocked,
    },
    blockedIntervals,
    bookedIntervals,
    durationMinutes,
    minStartMinutes,
    requireFit: fit === "1",
  });

  return NextResponse.json({ slots });
}
