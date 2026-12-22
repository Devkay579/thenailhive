"use client";

import { AnimatePresence, motion } from "framer-motion";
import { formatNaira } from "@/lib/mock-data";
import { LogoMark } from "@/components/ui/Logo";
import {
  findService,
  findServicePrice,
  formatDateLabel,
  formatDuration,
  formatTimeLabel,
  itemOwnerLabel,
  orderedItems,
  visitDurationMinutes,
  type BookableAddon,
  type BookableService,
  type CartItem,
  type WizardState,
} from "./types";

/** Price breakdown for one service in the visit. The deposit is rounded per
 * service, exactly as the server stores it, so the totals always match. */
export function itemTotals(
  services: BookableService[],
  addons: BookableAddon[],
  item: CartItem,
  depositPercent: number,
) {
  const service = findService(services, item.serviceId);
  const match = findServicePrice(services, item.servicePriceId);
  const selectedAddons = addons.filter((a) => item.addonIds.includes(a.id));
  const subtotal = match ? match.price.priceNgn + selectedAddons.reduce((sum, a) => sum + a.priceNgn, 0) : 0;
  const deposit = Math.round((subtotal * depositPercent) / 100);
  return { service, match, selectedAddons, subtotal, deposit };
}

export function computeTotals(
  services: BookableService[],
  addons: BookableAddon[],
  state: WizardState,
  depositPercent: number,
) {
  const lines = orderedItems(services, state).map((item) => ({
    item,
    owner: itemOwnerLabel(state, item),
    ...itemTotals(services, addons, item, depositPercent),
  }));
  const subtotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const deposit = lines.reduce((sum, l) => sum + l.deposit, 0);
  return { lines, subtotal, deposit, balance: subtotal - deposit };
}

/** "Plain Acrylic · Medium" (just the name for single-tier services). */
export function itemServiceLabel(t: ReturnType<typeof itemTotals>) {
  if (!t.service) return null;
  const length = t.service.prices.length > 1 ? t.match?.price.lengthLabel : null;
  return length ? `${t.service.name} · ${length}` : t.service.name;
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-end gap-3">
      <dt className="w-16 shrink-0 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-700">
        {label}
      </dt>
      <dd className="min-w-0 flex-1 border-b border-ink-950/20 pb-0.5">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={value ?? "empty"}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2 }}
            className={`block truncate font-script text-lg italic leading-tight ${value ? "text-wine-900" : "text-ink-700/30"}`}
          >
            {value ?? "—"}
          </motion.span>
        </AnimatePresence>
      </dd>
    </div>
  );
}

/**
 * The appointment card that fills itself in as the client moves through the
 * wizard: service, length, extras and slot are "handwritten" onto its lines,
 * and the tear-off section below the perforation carries the money. With
 * several services in the visit, each gets its own line with who it's for.
 */
export function BookingSummary({
  services,
  addons,
  state,
  depositPercent,
}: {
  services: BookableService[];
  addons: BookableAddon[];
  state: WizardState;
  depositPercent: number;
}) {
  const { lines, subtotal, deposit, balance } = computeTotals(services, addons, state, depositPercent);
  const multi = lines.length > 1 || state.people.length > 1;
  const showOwner = state.people.length > 1;
  const first = lines[0];
  const duration = visitDurationMinutes(services, state);

  return (
    <div className="overflow-hidden rounded-2xl bg-[#fffdf9] shadow-[0_2px_3px_rgb(26_21_18/0.08),18px_24px_40px_-20px_rgb(46_14_21/0.4)] ring-1 ring-ink-950/10">
      <div className="grain grain-light flex items-center justify-between bg-wine-900 px-6 py-4 text-cream-50">
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em]">Appointment Card</p>
        <LogoMark className="h-5 w-5 text-blush-300" />
      </div>

      <dl className="space-y-4 px-6 py-6">
        {multi ? (
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-700">
              {lines.length} services &middot; back-to-back
            </dt>
            <dd>
              <ol className="mt-2 space-y-2.5">
                {lines.map((l) => (
                  <li key={l.item.key} className="border-b border-ink-950/15 pb-1.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-700">
                        {showOwner ? l.owner : `Service ${lines.indexOf(l) + 1}`}
                      </span>
                      {l.subtotal ? (
                        <span className="text-xs font-semibold text-ink-950">{formatNaira(l.subtotal)}</span>
                      ) : null}
                    </div>
                    <p
                      className={`truncate font-script text-lg italic leading-tight ${l.service ? "text-wine-900" : "text-ink-700/30"}`}
                    >
                      {itemServiceLabel(l) ?? "Choosing…"}
                    </p>
                    {l.selectedAddons.length ? (
                      <p className="truncate text-xs text-ink-700">
                        + {l.selectedAddons.map((a) => a.name.split(" / ")[0]).join(", ")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            </dd>
          </div>
        ) : (
          <>
            <Field
              label="Service"
              value={first?.service?.name ?? null}
            />
            <Field
              label="Length"
              value={first?.match?.price.lengthLabel ?? null}
            />
            <Field
              label="Extras"
              value={first?.selectedAddons.length ? first.selectedAddons.map((a) => a.name.split(" / ")[0]).join(", ") : null}
            />
          </>
        )}
        <Field label="Date" value={state.date ? formatDateLabel(state.date) : null} />
        <Field label="Time" value={state.startTime ? formatTimeLabel(state.startTime) : null} />
        {multi && duration ? <Field label="Takes" value={`About ${formatDuration(duration)}`} /> : null}
      </dl>

      {/* Perforation */}
      <div className="relative">
        <span aria-hidden="true" className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-cream-50 ring-1 ring-ink-950/10" />
        <span aria-hidden="true" className="absolute -right-3 -top-3 h-6 w-6 rounded-full bg-cream-50 ring-1 ring-ink-950/10" />
        <div className="mx-5 border-t-2 border-dashed border-ink-950/15" />
      </div>

      <div className="space-y-2 px-6 pb-6 pt-5 text-sm">
        {subtotal > 0 ? (
          <>
            <div className="flex items-end">
              <span className="text-ink-700">Total</span>
              <span className="leader" aria-hidden="true" />
              <span className="font-display text-lg font-semibold text-ink-950">{formatNaira(subtotal)}</span>
            </div>
            <div className="flex items-end">
              <span className="text-ink-700">Deposit today ({depositPercent}%)</span>
              <span className="leader" aria-hidden="true" />
              <span className="font-display text-lg font-semibold text-wine-900">{formatNaira(deposit)}</span>
            </div>
            <div className="flex items-end">
              <span className="text-ink-700">Balance on the day</span>
              <span className="leader" aria-hidden="true" />
              <span className="font-display text-base font-semibold text-ink-950">{formatNaira(balance)}</span>
            </div>
          </>
        ) : (
          <p className="py-1 text-center font-script text-lg italic text-ink-700/70">
            Your total appears here
          </p>
        )}
      </div>
    </div>
  );
}
