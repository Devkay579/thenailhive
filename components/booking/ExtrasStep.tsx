"use client";

import { useState } from "react";
import { formatNaira } from "@/lib/mock-data";
import { StepHeading } from "./StepHeading";
import {
  findService,
  isRemoval,
  itemOwnerLabel,
  orderedItems,
  type BookableAddon,
  type BookableService,
  type WizardAction,
  type WizardState,
} from "./types";

export function ExtrasStep({
  services,
  addons,
  state,
  dispatch,
}: {
  services: BookableService[];
  addons: BookableAddon[];
  state: WizardState;
  dispatch: (action: WizardAction) => void;
}) {
  // Extras go on a set, so removal is left out.
  const sets = orderedItems(services, state).filter((i) => !isRemoval(services, i.serviceId));
  const [chosenKey, setChosenKey] = useState(sets[0]?.key ?? null);
  const current = sets.find((i) => i.key === chosenKey) ?? sets[0] ?? null;
  const multi = sets.length > 1;
  const owner = current ? itemOwnerLabel(state, current) : "You";

  return (
    <div>
      <StepHeading
        n={3}
        title="Add a little"
        accent="extra"
        sub={`Optional nail art, charged on top of ${owner === "You" ? "your" : `${owner}'s`} set. Skip if you're keeping it clean.`}
      />

      {multi ? (
        <div className="mt-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-700">Extras for</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {sets.map((item) => {
              const selected = item.key === current?.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setChosenKey(item.key)}
                  className={`flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
                    selected ? "border-wine-900 bg-wine-900 text-cream-50" : "border-ink-950/15 bg-[#fffdf9] text-ink-950"
                  }`}
                >
                  {state.people.length > 1 ? `${itemOwnerLabel(state, item)} · ` : ""}
                  {findService(services, item.serviceId)?.name}
                  {item.addonIds.length ? (
                    <span
                      className={`flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] ${
                        selected ? "bg-blush-300 text-wine-950" : "bg-blush-100 text-wine-900"
                      }`}
                    >
                      +{item.addonIds.length}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {current ? (
      <ul className="paper-stack mr-3 mt-8 rounded-sm px-5 py-3 sm:px-7">
        {addons.map((addon) => {
          const checked = (current?.addonIds ?? []).includes(addon.id);
          return (
            <li key={addon.id} className="border-b border-dashed border-ink-950/10 last:border-0">
              <label className="flex cursor-pointer items-center gap-4 py-4 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => current && dispatch({ type: "TOGGLE_ADDON", itemKey: current.key, addonId: addon.id })}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border border-ink-950/30 text-transparent transition-colors peer-checked:border-wine-900 peer-checked:bg-wine-900 peer-checked:text-cream-50 peer-focus-visible:ring-2 peer-focus-visible:ring-blush-300"
                >
                  <svg viewBox="0 0 12 12" className="h-3 w-3">
                    <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <span className="flex min-w-0 flex-1 items-end">
                  <span className={checked ? "font-medium text-wine-900" : "text-ink-950"}>{addon.name}</span>
                  <span className="leader" aria-hidden="true" />
                  <span className="shrink-0 font-display text-base font-semibold text-wine-900">
                    +{formatNaira(addon.priceNgn)}
                    {addon.suffix ? (
                      <span className="ml-1 font-sans text-xs font-normal text-ink-700">{addon.suffix}</span>
                    ) : null}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      ) : (
        <p className="mt-8 text-sm text-ink-700">Nothing to add extras to. Removal has no extras, so just continue.</p>
      )}
    </div>
  );
}
