"use client";

import { AnimatePresence, motion } from "framer-motion";
import { formatNaira } from "@/lib/mock-data";
import { Nail3D, type NailFinish } from "@/components/three/Nail3D";
import { StepHeading, Tick, optionClass } from "./StepHeading";
import {
  MAX_ITEMS,
  MAX_PEOPLE,
  findPerson,
  personLabel,
  toggleServiceAction,
  type BookableService,
  type WizardAction,
  type WizardState,
} from "./types";

const FINISHES: NailFinish[] = ["wine", "french", "olive", "milk", "rose", "pearl", "cocoa", "blush"];

/**
 * Step 1: tick every service wanted, for the client and anyone they're
 * bringing. Each person is a chip; the grid shows the selected person's picks.
 */
export function ServiceStep({
  services,
  state,
  dispatch,
}: {
  services: BookableService[];
  state: WizardState;
  dispatch: (action: WizardAction) => void;
}) {
  const active = findPerson(state, state.activePersonKey);
  const isGuest = active?.name !== null && active !== null;
  const guestName = active?.name?.trim() ?? "";
  const full = state.items.length >= MAX_ITEMS;
  const group = state.people.length > 1;
  const pickedFor = (personKey: string) => state.items.filter((i) => i.personKey === personKey);

  return (
    <div>
      <StepHeading
        n={1}
        title="Choose your"
        accent="services"
        sub={
          isGuest
            ? guestName
              ? `What is ${guestName} having? Tick as many as they like.`
              : "Who's coming with you, and what are they having?"
            : "Tick as many as you like, e.g. nails and toes in one visit."
        }
      />

      {/* Who's being booked for */}
      <div className="mt-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-700">Booking for</p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {state.people.map((person) => {
            const selected = person.key === state.activePersonKey;
            const count = pickedFor(person.key).length;
            return (
              <div
                key={person.key}
                className={`flex items-center rounded-full border text-sm font-semibold transition-colors ${
                  selected ? "border-wine-900 bg-wine-900 text-cream-50" : "border-ink-950/15 bg-[#fffdf9] text-ink-950"
                }`}
              >
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => dispatch({ type: "SELECT_PERSON", personKey: person.key })}
                  className="flex items-center gap-2 py-2 pl-4 pr-3"
                >
                  {personLabel(person)}
                  {count ? (
                    <span
                      className={`flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] ${
                        selected ? "bg-blush-300 text-wine-950" : "bg-blush-100 text-wine-900"
                      }`}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
                {person.name !== null ? (
                  <button
                    type="button"
                    onClick={() => dispatch({ type: "REMOVE_PERSON", personKey: person.key })}
                    aria-label={`Remove ${personLabel(person)}`}
                    className={`mr-1.5 flex h-6 w-6 items-center justify-center rounded-full text-base leading-none ${
                      selected ? "text-cream-100/80 hover:bg-cream-50/15" : "text-ink-700 hover:bg-ink-950/5"
                    }`}
                  >
                    &times;
                  </button>
                ) : null}
              </div>
            );
          })}
          {state.people.length < MAX_PEOPLE ? (
            <button
              type="button"
              onClick={() => dispatch({ type: "ADD_PERSON" })}
              className="rounded-full border-2 border-dashed border-wine-900/35 px-4 py-1.5 text-sm font-semibold text-wine-900 transition-colors hover:border-wine-900"
            >
              + Add someone
            </button>
          ) : null}
        </div>

        <AnimatePresence initial={false}>
          {isGuest ? (
            <motion.label
              key={state.activePersonKey}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="block max-w-sm overflow-hidden"
            >
              <span className="mt-5 block text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-700">
                Their name
              </span>
              <input
                type="text"
                value={active?.name ?? ""}
                onChange={(e) =>
                  dispatch({ type: "SET_PERSON_NAME", personKey: state.activePersonKey, name: e.target.value })
                }
                placeholder="e.g. Tolu"
                maxLength={60}
                autoComplete="off"
                autoFocus={!guestName}
                className="form-field"
              />
            </motion.label>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {services.map((service, i) => {
          const cheapest = Math.min(...service.prices.map((p) => p.priceNgn));
          const selected = state.items.some(
            (item) => item.personKey === state.activePersonKey && item.serviceId === service.id,
          );
          const disabled = !selected && full;
          return (
            <button
              key={service.id}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => dispatch(toggleServiceAction(service))}
              className={`flex items-center gap-4 p-4 disabled:cursor-not-allowed disabled:opacity-45 ${optionClass(selected)}`}
            >
              <span className="flex h-16 w-12 shrink-0 items-end justify-center rounded-xl bg-blush-100 pb-1.5">
                <Nail3D finish={FINISHES[i % FINISHES.length]} className="h-11 w-auto" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-display text-lg font-semibold leading-tight text-ink-950">
                  {service.name}
                </span>
                <span className="mt-1 block text-sm text-ink-700">
                  from <span className="font-display font-semibold text-wine-900">{formatNaira(cheapest)}</span>
                </span>
              </span>
              <Tick on={selected} />
            </button>
          );
        })}
      </div>

      {full ? (
        <p className="mt-4 text-sm text-ink-700">
          That&apos;s the most we can take in one online booking. For a bigger group, message us on WhatsApp.
        </p>
      ) : null}

      {group && state.items.length > 0 ? (
        <ul className="mt-6 space-y-1 rounded-xl bg-blush-100/60 px-4 py-3 text-sm text-ink-700">
          {state.people.map((person) => {
            const names = pickedFor(person.key)
              .map((item) => services.find((s) => s.id === item.serviceId)?.name)
              .filter(Boolean);
            return (
              <li key={person.key}>
                <span className="font-semibold text-ink-950">{personLabel(person)}:</span>{" "}
                {names.length ? names.join(", ") : <span className="italic">nothing picked yet</span>}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
