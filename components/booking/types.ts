import type { BookableAddon, BookableService } from "@/lib/data/services";

export type { BookableAddon, BookableService };

export const STEPS = ["service", "length", "extras", "schedule", "details", "review"] as const;
export type Step = (typeof STEPS)[number];

export const STEP_LABELS: Record<Step, string> = {
  service: "Services",
  length: "Length",
  extras: "Extras",
  schedule: "Date & Time",
  details: "Your Details",
  review: "Review & Pay",
};

export type InspirationUpload = {
  path: string;
  previewUrl: string;
  fileName: string;
};

/** Slug of the service that takes the old set off. Ticked alongside another
 * service, it's done first so the new set goes straight on. */
export const REMOVAL_SLUG = "removal";

/** Most services one online booking can hold (keeps a single visit to a sane day). */
export const MAX_ITEMS = 6;
/** Most people one online booking can cover. */
export const MAX_PEOPLE = 4;

/** Someone having services done. The booker is the person with name null. */
export type Person = { key: string; name: string | null };

/** One ticked service for one person. */
export type CartItem = {
  key: string;
  personKey: string;
  serviceId: string;
  servicePriceId: string | null;
  addonIds: string[];
};

export type WizardState = {
  people: Person[];
  /** The person whose services the service step is showing. */
  activePersonKey: string;
  /** In the order they were ticked; see orderedItems() for the order they're done. */
  items: CartItem[];
  date: string | null;
  startTime: string | null;
  name: string;
  phone: string;
  email: string;
  instagram: string;
  notes: string;
  inspirationUploads: InspirationUpload[];
  policyAccepted: boolean;
};

const ME = "me";

let keyCounter = 0;
function newKey(prefix: string) {
  keyCounter += 1;
  return `${prefix}-${keyCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

export const initialWizardState: WizardState = {
  people: [{ key: ME, name: null }],
  activePersonKey: ME,
  items: [],
  date: null,
  startTime: null,
  name: "",
  phone: "",
  email: "",
  instagram: "",
  notes: "",
  inspirationUploads: [],
  policyAccepted: false,
};

export type WizardAction =
  | { type: "TOGGLE_SERVICE"; serviceId: string; defaultPriceId?: string }
  | { type: "SET_LENGTH"; itemKey: string; servicePriceId: string }
  | { type: "TOGGLE_ADDON"; itemKey: string; addonId: string }
  | { type: "ADD_PERSON" }
  | { type: "REMOVE_PERSON"; personKey: string }
  | { type: "SELECT_PERSON"; personKey: string }
  | { type: "SET_PERSON_NAME"; personKey: string; name: string }
  | { type: "SET_SCHEDULE"; date: string; startTime: string }
  | { type: "SET_FIELD"; field: "name" | "phone" | "email" | "instagram" | "notes"; value: string }
  | { type: "ADD_INSPIRATION"; upload: InspirationUpload }
  | { type: "REMOVE_INSPIRATION"; path: string }
  | { type: "SET_POLICY_ACCEPTED"; value: boolean };

/** Changes that alter how long the visit takes also clear the chosen slot. */
const unschedule = { date: null, startTime: null };

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case "TOGGLE_SERVICE": {
      const existing = state.items.find(
        (i) => i.personKey === state.activePersonKey && i.serviceId === action.serviceId,
      );
      if (existing) {
        return { ...state, ...unschedule, items: state.items.filter((i) => i.key !== existing.key) };
      }
      if (state.items.length >= MAX_ITEMS) return state;
      const item: CartItem = {
        key: newKey("item"),
        personKey: state.activePersonKey,
        serviceId: action.serviceId,
        // Single-tier services (e.g. Removal's "Soak Off") need no length choice.
        servicePriceId: action.defaultPriceId ?? null,
        addonIds: [],
      };
      return { ...state, ...unschedule, items: [...state.items, item] };
    }
    case "SET_LENGTH":
      return {
        ...state,
        ...unschedule,
        items: state.items.map((i) => (i.key === action.itemKey ? { ...i, servicePriceId: action.servicePriceId } : i)),
      };
    case "TOGGLE_ADDON":
      return {
        ...state,
        items: state.items.map((i) =>
          i.key !== action.itemKey
            ? i
            : {
                ...i,
                addonIds: i.addonIds.includes(action.addonId)
                  ? i.addonIds.filter((id) => id !== action.addonId)
                  : [...i.addonIds, action.addonId],
              },
        ),
      };
    case "ADD_PERSON": {
      if (state.people.length >= MAX_PEOPLE) return state;
      const person: Person = { key: newKey("person"), name: "" };
      return { ...state, people: [...state.people, person], activePersonKey: person.key };
    }
    case "REMOVE_PERSON": {
      if (action.personKey === ME) return state;
      return {
        ...state,
        ...unschedule,
        people: state.people.filter((p) => p.key !== action.personKey),
        items: state.items.filter((i) => i.personKey !== action.personKey),
        activePersonKey: state.activePersonKey === action.personKey ? ME : state.activePersonKey,
      };
    }
    case "SELECT_PERSON":
      return state.people.some((p) => p.key === action.personKey)
        ? { ...state, activePersonKey: action.personKey }
        : state;
    case "SET_PERSON_NAME":
      return {
        ...state,
        people: state.people.map((p) => (p.key === action.personKey && p.name !== null ? { ...p, name: action.name } : p)),
      };
    case "SET_SCHEDULE":
      return { ...state, date: action.date, startTime: action.startTime };
    case "SET_FIELD":
      return { ...state, [action.field]: action.value };
    case "ADD_INSPIRATION":
      return { ...state, inspirationUploads: [...state.inspirationUploads, action.upload] };
    case "REMOVE_INSPIRATION":
      return {
        ...state,
        inspirationUploads: state.inspirationUploads.filter((u) => u.path !== action.path),
      };
    case "SET_POLICY_ACCEPTED":
      return { ...state, policyAccepted: action.value };
    default:
      return state;
  }
}

export function formatTimeLabel(time: string) {
  const [h, m] = time.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m.toString().padStart(2, "0")} ${period}`;
}

export function formatDateLabel(isoDate: string) {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("en-NG", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export function formatDuration(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr${h > 1 ? "s" : ""}`;
}

export function findService(services: BookableService[], id: string | null) {
  return services.find((s) => s.id === id) ?? null;
}

export function findServicePrice(services: BookableService[], id: string | null) {
  for (const service of services) {
    const price = service.prices.find((p) => p.id === id);
    if (price) return { service, price };
  }
  return null;
}

/** Ticking a service; single-tier services get their only tier selected too. */
export function toggleServiceAction(service: BookableService): WizardAction {
  return {
    type: "TOGGLE_SERVICE",
    serviceId: service.id,
    defaultPriceId: service.prices.length === 1 ? service.prices[0].id : undefined,
  };
}

/** Wizard state for arriving from a "Book" link that names a service
 * (/book?service=<slug>): that service starts ticked for the booker. */
export function initialStateForService(services: BookableService[], slug: string | null): WizardState {
  const service = services.find((s) => s.slug === slug);
  return service ? wizardReducer(initialWizardState, toggleServiceAction(service)) : initialWizardState;
}

export function isRemoval(services: BookableService[], serviceId: string | null) {
  return findService(services, serviceId)?.slug === REMOVAL_SLUG;
}

export function findPerson(state: WizardState, key: string) {
  return state.people.find((p) => p.key === key) ?? null;
}

/** Who a person is, as shown to the client. */
export function personLabel(person: Person | null) {
  if (!person || person.name === null) return "You";
  return person.name.trim() || "Guest";
}

export function itemOwnerLabel(state: WizardState, item: CartItem) {
  return personLabel(findPerson(state, item.personKey));
}

/** The guest's name for an item, or null when it's the booker's own. */
export function itemGuestName(state: WizardState, item: CartItem) {
  const person = findPerson(state, item.personKey);
  return person?.name?.trim() || null;
}

/** Services in the order they're done: person by person, and for each
 * person any removal first so the new set goes straight on. */
export function orderedItems(services: BookableService[], state: WizardState): CartItem[] {
  return state.people.flatMap((person) => {
    const theirs = state.items.filter((i) => i.personKey === person.key);
    return [...theirs.filter((i) => isRemoval(services, i.serviceId)), ...theirs.filter((i) => !isRemoval(services, i.serviceId))];
  });
}

/** Every price tier in the visit, in order -- what availability is checked for. */
export function visitPriceIds(services: BookableService[], state: WizardState): string[] {
  return orderedItems(services, state).flatMap((i) => (i.servicePriceId ? [i.servicePriceId] : []));
}

export function itemDurationMinutes(services: BookableService[], item: CartItem) {
  return findServicePrice(services, item.servicePriceId)?.price.durationMinutes ?? 0;
}

export function visitDurationMinutes(services: BookableService[], state: WizardState) {
  return state.items.reduce((sum, item) => sum + itemDurationMinutes(services, item), 0);
}

/** Items whose service has several lengths to choose between. */
export function itemsNeedingLength(services: BookableService[], state: WizardState) {
  return orderedItems(services, state).filter((i) => (findService(services, i.serviceId)?.prices.length ?? 0) > 1);
}

/** Why the service step can't continue yet, or null when it can. */
export function serviceStepProblem(state: WizardState): string | null {
  if (state.items.length === 0) return "Pick at least one service.";
  for (const person of state.people) {
    if (person.name === null) continue;
    const name = person.name.trim();
    if (name.length < 2) return "Add a name for each person you're booking for.";
    if (!state.items.some((i) => i.personKey === person.key)) return `Pick a service for ${name}, or remove them.`;
  }
  return null;
}

export function isItemComplete(item: CartItem) {
  return Boolean(item.servicePriceId);
}

/** Steps with nothing to ask are skipped (e.g. Length when every ticked
 * service has a single tier). */
export function isStepNeeded(step: Step, state: WizardState, services: BookableService[]) {
  if (step === "length") return itemsNeedingLength(services, state).length > 0;
  // Extras go on a set; a removal-only visit has nothing to add them to.
  if (step === "extras") return state.items.some((i) => !isRemoval(services, i.serviceId));
  return true;
}

export type DetailsField = "name" | "phone" | "email";

/** Why each required contact field is invalid (null when it's fine). Shared by
 * the inline messages on the details step and the Continue-button gate. */
export function detailsErrors(state: WizardState): Record<DetailsField, string | null> {
  const name = state.name.trim();
  const phone = state.phone.trim();
  const phoneDigits = phone.replace(/[\s\-().]/g, "");
  const email = state.email.trim();

  return {
    name: name.length === 0 ? "Please enter your name." : name.length < 2 ? "Name looks too short." : null,
    phone:
      phone.length === 0
        ? "Please enter your phone number."
        : !/^\+?\d+$/.test(phoneDigits)
          ? "Use digits only, e.g. 08123456789."
          : phoneDigits.replace("+", "").length < 7 || phoneDigits.replace("+", "").length > 15
            ? "That number doesn't look complete. Use e.g. 08123456789."
            : null,
    email:
      email.length === 0
        ? "Please enter your email."
        : !/^\S+@\S+\.\S+$/.test(email)
          ? "Enter a valid email, e.g. name@example.com."
          : null,
  };
}

export function canAdvance(step: Step, state: WizardState, services: BookableService[]): boolean {
  switch (step) {
    case "service":
      return serviceStepProblem(state) === null;
    case "length":
      return itemsNeedingLength(services, state).every(isItemComplete);
    case "extras":
      return true;
    case "schedule":
      return Boolean(state.date && state.startTime);
    case "details":
      return Object.values(detailsErrors(state)).every((e) => e === null) && state.policyAccepted;
    case "review":
      return state.items.length > 0 && state.items.every(isItemComplete);
    default:
      return false;
  }
}
