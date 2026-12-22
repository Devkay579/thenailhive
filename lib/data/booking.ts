import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/** One service in a visit. */
export type BookingItem = {
  id: string;
  /** Who it's for; null = the person who booked. */
  guestName: string | null;
  serviceName: string;
  lengthLabel: string;
  addonNames: string[];
  startTime: string;
  endTime: string;
  subtotalNgn: number;
};

export type BookingDetails = {
  id: string;
  status: string;
  bookingDate: string;
  /** Start of the visit (its first service). */
  startTime: string;
  /** Totals across every service in the visit. */
  subtotalNgn: number;
  depositNgn: number;
  balanceNgn: number;
  /** The first service's details -- the whole booking when it's a single service. */
  serviceName: string;
  lengthLabel: string;
  addonNames: string[];
  /** Every service in the visit, in order. One entry for a single booking. */
  items: BookingItem[];
  clientName: string;
  clientEmail: string | null;
  clientPhone: string;
};

type BookingRow = {
  id: string;
  status: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  subtotal_ngn: number;
  deposit_ngn: number;
  balance_ngn: number;
  addon_ids: string[] | null;
  service_id: string;
  service_price_id: string | null;
  followup_service_price_id: string | null;
  client_id: string;
  booking_group_id?: string | null;
  guest_name?: string | null;
};

const INACTIVE = ["cancelled", "no_show"];

/** Fetches a booking -- and, for a multi-service visit, every booking in its
 * group -- for the /book/[id] confirmation page and the booking emails.
 * There is no customer login, so the booking's UUID itself acts as the
 * access token -- anyone with the link (effectively just the customer who
 * just created it) can view this one visit's summary. Uses the service-role
 * client since `bookings` has no anon read policy. */
export async function getBookingById(id: string): Promise<BookingDetails | null> {
  const supabase = createAdminClient();

  // select("*") so this keeps working before the group columns exist.
  const { data: booking, error } = await supabase.from("bookings").select("*").eq("id", id).single<BookingRow>();
  if (error || !booking) return null;

  let rows: BookingRow[] = [booking];
  if (booking.booking_group_id) {
    const { data: group } = await supabase
      .from("bookings")
      .select("*")
      .eq("booking_group_id", booking.booking_group_id)
      .order("start_time")
      .returns<BookingRow[]>();
    if (group?.length) rows = group;
  }
  // A guest who cancelled drops out of the visit; if everyone did, show them all.
  const live = rows.filter((r) => !INACTIVE.includes(r.status));
  if (live.length) rows = live;
  const lead = rows[0];

  const serviceIds = Array.from(new Set(rows.map((r) => r.service_id)));
  const priceIds = Array.from(
    new Set(rows.flatMap((r) => [r.service_price_id, r.followup_service_price_id]).filter(Boolean) as string[]),
  );
  const addonIds = Array.from(new Set(rows.flatMap((r) => r.addon_ids ?? [])));

  const [{ data: services }, { data: prices }, { data: client }, { data: addons }] = await Promise.all([
    supabase.from("services").select("id, name").in("id", serviceIds),
    priceIds.length
      ? supabase.from("service_prices").select("id, length_label, services(name)").in("id", priceIds)
      : Promise.resolve({ data: [] as { id: string; length_label: string; services: unknown }[] }),
    supabase.from("clients").select("name, email, phone").eq("id", lead.client_id).single(),
    addonIds.length
      ? supabase.from("addons").select("id, name").in("id", addonIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  const serviceName = new Map((services ?? []).map((s) => [s.id, s.name]));
  const priceById = new Map((prices ?? []).map((p) => [p.id, p]));
  const addonName = new Map((addons ?? []).map((a) => [a.id, a.name]));

  const items: BookingItem[] = rows.map((r) => {
    const name = serviceName.get(r.service_id) ?? "Service";
    const price = r.service_price_id ? priceById.get(r.service_price_id) : undefined;
    const followup = r.followup_service_price_id ? priceById.get(r.followup_service_price_id) : undefined;
    // Many-to-one embed: PostgREST returns an object, not the array the untyped client assumes.
    const followupName = (followup?.services as { name: string } | null | undefined)?.name;
    return {
      id: r.id,
      guestName: r.guest_name ?? null,
      // Removal + new set reads as "Removal Service + Plain Gel X · Medium".
      serviceName: followupName ? `${name} + ${followupName}` : name,
      lengthLabel: (followupName ? followup?.length_label : price?.length_label) ?? "",
      addonNames: (r.addon_ids ?? []).map((a) => addonName.get(a)).filter(Boolean) as string[],
      startTime: r.start_time,
      endTime: r.end_time,
      subtotalNgn: r.subtotal_ngn,
    };
  });

  return {
    id: lead.id,
    status: lead.status,
    bookingDate: lead.booking_date,
    startTime: lead.start_time,
    subtotalNgn: rows.reduce((sum, r) => sum + r.subtotal_ngn, 0),
    depositNgn: rows.reduce((sum, r) => sum + r.deposit_ngn, 0),
    balanceNgn: rows.reduce((sum, r) => sum + r.balance_ngn, 0),
    serviceName: items[0].serviceName,
    lengthLabel: items[0].lengthLabel,
    addonNames: items[0].addonNames,
    items,
    clientName: client?.name ?? "",
    clientEmail: client?.email ?? null,
    clientPhone: client?.phone ?? "",
  };
}

/** Plain-text one-liner per service, e.g. "Tolu: Plain Gel · Short (+ French tips)". */
export function describeItems(items: BookingItem[]) {
  return items.map((item) => {
    const who = item.guestName ? `${item.guestName}: ` : items.length > 1 ? "You: " : "";
    const length = item.lengthLabel ? ` · ${item.lengthLabel}` : "";
    const extras = item.addonNames.length ? ` (+ ${item.addonNames.join(", ")})` : "";
    return `${who}${item.serviceName}${length}${extras}`;
  });
}
