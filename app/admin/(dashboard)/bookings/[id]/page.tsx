import { notFound } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { getBookingDetail } from "@/lib/data/admin/bookings";
import { AdminCard, StatusBadge, secondaryButtonClass } from "@/components/admin/ui";
import { BookingActions } from "@/components/admin/BookingActions";
import { PaymentPanel } from "@/components/admin/PaymentPanel";
import { DeleteBookingButton } from "@/components/admin/DeleteBookingButton";
import { formatNaira } from "@/lib/mock-data";

export default async function AdminBookingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const booking = await getBookingDetail(id);
  if (!booking) notFound();
  // A visit with several active services; null for a single booking.
  const groupVisit = booking.visit && booking.visit.items.length > 1 ? booking.visit : null;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/bookings" className="text-sm text-ink-700 hover:text-wine-900">
          &larr; Back to bookings
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink-950 sm:text-4xl">
            {booking.guestName ?? booking.clientName}
          </h1>
          <StatusBadge status={booking.status} />
          {booking.guestName ? (
            <span className="rounded-full bg-blush-100 px-2.5 py-1 text-xs font-semibold text-wine-900">
              Guest of {booking.clientName}
            </span>
          ) : null}
          <Link href={`/admin/bookings/${booking.id}/edit`} className={`${secondaryButtonClass} ml-auto h-9`}>
            Edit booking
          </Link>
        </div>
        <p className="text-sm text-ink-700">
          {booking.bookingDate} at {booking.startTime}–{booking.endTime} &middot; Ref:{" "}
          <span className="font-mono">{booking.bookingRef}</span>
        </p>
      </div>

      {booking.visit && booking.visit.items.length > 1 ? (
        <AdminCard title={`Group visit · ${booking.visit.items.length} services`}>
          <p className="mb-3 text-sm text-ink-700">
            Booked together by {booking.clientName}, back-to-back. One deposit of{" "}
            <span className="font-semibold text-ink-950">{formatNaira(booking.visit.depositNgn)}</span> covers the whole
            visit (total {formatNaira(booking.visit.subtotalNgn)}). Recording the deposit or confirming updates every
            service below; cancel, complete or no-show each one on its own.
          </p>
          <ol className="divide-y divide-ink-950/[0.07] text-sm">
            {booking.visit.items.map((item) => {
              const current = item.id === booking.id;
              return (
                <li key={item.id}>
                  <Link
                    href={`/admin/bookings/${item.id}`}
                    aria-current={current ? "page" : undefined}
                    className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 rounded-lg px-2 py-2 ${
                      current ? "bg-blush-100/70" : "hover:bg-cream-100"
                    }`}
                  >
                    <span className="font-medium text-ink-950">
                      {item.startTime.slice(0, 5)}–{item.endTime.slice(0, 5)} · {item.guestName ?? booking.clientName}
                    </span>
                    <span className="text-ink-700">
                      {item.serviceName}
                      {item.lengthLabel ? ` · ${item.lengthLabel}` : ""}
                      {item.addonNames.length ? ` + ${item.addonNames.join(", ")}` : ""}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
          {booking.visit.id !== booking.id ? (
            <p className="mt-3 text-xs text-ink-700">
              Notes, inspiration photos and any chosen look are on the{" "}
              <Link href={`/admin/bookings/${booking.visit.id}`} className="font-semibold text-wine-900 underline">
                first service
              </Link>
              .
            </p>
          ) : null}
        </AdminCard>
      ) : null}

      <AdminCard title="Actions">
        <BookingActions bookingId={booking.id} status={booking.status} inGroup={Boolean(groupVisit)} />
      </AdminCard>

      <AdminCard title="Payment">
        {groupVisit ? (
          <PaymentPanel
            bookingId={booking.id}
            subtotalNgn={groupVisit.subtotalNgn}
            depositNgn={groupVisit.depositNgn}
            balanceNgn={groupVisit.balanceNgn}
            depositPaidAt={booking.depositPaidAt}
            paymentMethod={booking.paymentMethod}
            paymentReference={booking.paymentReference}
            visit={{
              serviceCount: groupVisit.items.length,
              serviceSubtotalNgn: booking.subtotalNgn,
              serviceDepositNgn: booking.depositNgn,
            }}
          />
        ) : (
          <PaymentPanel
            bookingId={booking.id}
            subtotalNgn={booking.subtotalNgn}
            depositNgn={booking.depositNgn}
            balanceNgn={booking.balanceNgn}
            depositPaidAt={booking.depositPaidAt}
            paymentMethod={booking.paymentMethod}
            paymentReference={booking.paymentReference}
          />
        )}
      </AdminCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <AdminCard title="Booking Details">
          <dl className="divide-y divide-ink-950/[0.07] text-sm">
            <Row label="Appointment" value={`${booking.bookingDate} at ${booking.startTime}–${booking.endTime}`} accent />
            <Row label="Service" value={`${booking.serviceName}${booking.lengthLabel ? ` · ${booking.lengthLabel}` : ""}`} />
            {booking.addonNames.length > 0 && <Row label="Extras" value={booking.addonNames.join(", ")} />}
            {booking.notes && <Row label="Notes" value={booking.notes} />}
            <Row label="Booking submitted" value={new Date(booking.createdAt).toLocaleString("en-NG")} />
          </dl>
        </AdminCard>

        <AdminCard title="Client">
          <dl className="divide-y divide-ink-950/[0.07] text-sm">
            <Row label="Name" value={booking.clientName} />
            <Row label="Phone" value={booking.clientPhone} />
            {booking.clientEmail && <Row label="Email" value={booking.clientEmail} />}
            {booking.clientInstagram && <Row label="Instagram" value={`@${booking.clientInstagram}`} />}
          </dl>
        </AdminCard>
      </div>

      {booking.chosenLook && (
        <AdminCard title="Chosen Look">
          <div className="flex items-center gap-4">
            {booking.chosenLook.imageUrl ? (
              booking.chosenLook.mediaType === "video" ? (
                <video
                  src={booking.chosenLook.imageUrl}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  className="h-28 w-28 rounded-lg border border-ink-950/10 object-cover"
                />
              ) : (
                <a
                  href={booking.chosenLook.imageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative h-28 w-28 shrink-0 overflow-hidden rounded-lg border border-ink-950/10"
                >
                  <Image src={booking.chosenLook.imageUrl} alt={booking.chosenLook.title || "Chosen look"} fill sizes="112px" className="object-cover" />
                </a>
              )
            ) : null}
            <div className="text-sm">
              <p className="font-medium text-ink-950">{booking.chosenLook.title || booking.chosenLook.category}</p>
              <p className="text-ink-700">{booking.chosenLook.category} &middot; booked from the gallery</p>
            </div>
          </div>
        </AdminCard>
      )}

      {booking.inspirationUrls.length > 0 && (
        <AdminCard title="Inspiration Photos">
          <div className="flex flex-wrap gap-3">
            {booking.inspirationUrls.map((url) => (
              <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="relative h-28 w-28 overflow-hidden rounded-lg border border-ink-950/10">
                <Image src={url} alt="Inspiration" fill className="object-cover" unoptimized />
              </a>
            ))}
          </div>
        </AdminCard>
      )}

      <AdminCard title="Delete Booking">
        <p className="mb-3 text-sm text-ink-700">
          For test or duplicate bookings. To call off a real appointment, use Cancel above so it stays on record.
        </p>
        <DeleteBookingButton bookingId={booking.id} />
      </AdminCard>
    </div>
  );
}

function Row({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt className="text-ink-700">{label}</dt>
      <dd className={`text-right font-medium ${accent ? "text-wine-900" : "text-ink-950"}`}>{value}</dd>
    </div>
  );
}
