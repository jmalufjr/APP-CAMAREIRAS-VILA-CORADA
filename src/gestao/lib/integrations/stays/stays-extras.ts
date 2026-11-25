export type StaysExtraItem = {
  externalId: string | null;
  kind: "fee" | "service" | "discount";
  name: string;
  amountCents: number | null;
  quantity: number | null;
};

export type StaysExtrasBreakdown = {
  items: readonly StaysExtraItem[];
  state: "available" | "partial" | "unavailable";
  servicesAvailable: boolean;
  totalCents: number | null;
  itemsTotalCents: number | null;
  differenceCents: number | null;
};

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
function money(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const cents = Math.round((value + Number.EPSILON) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Source totals are authoritative. Itemization must never be added to them again. */
export function parseStaysExtras(value: unknown, servicesOverride?: unknown): StaysExtrasBreakdown {
  const source = record(value) ? value : {};
  const items: StaysExtraItem[] = [];
  let complete = true;
  let availableGroups = 0;
  const services = servicesOverride === undefined ? source.extraServices : servicesOverride;
  for (const [kind, group] of [["fee", source.fees], ["service", services], ["discount", source.discounts]] as const) {
    if (!Array.isArray(group)) { complete = false; continue; }
    availableGroups += 1;
    // A service definition (_idextra) can occur repeatedly; only line _id is unique.
    const seen = new Map<string, StaysExtraItem>();
    for (const raw of group) {
      if (!record(raw)) { complete = false; continue; }
      const localized = record(raw._msname) ? raw._msname : {};
      const amount = money(raw._f_val);
      const item: StaysExtraItem = {
        externalId: text(raw._id), kind,
        name: text(raw.name) ?? text(localized.pt_BR) ?? text(localized.en_US) ?? (kind === "discount" ? "Desconto" : kind === "fee" ? "Taxa" : "Serviço extra"),
        amountCents: amount === null ? null : kind === "discount" ? -Math.abs(amount) : amount,
        quantity: typeof raw._i_unitCount === "number" && Number.isFinite(raw._i_unitCount) && raw._i_unitCount >= 0 ? raw._i_unitCount : null,
      };
      if (item.amountCents === null) complete = false;
      if (item.externalId) {
        const previous = seen.get(item.externalId);
        if (previous) {
          if (JSON.stringify(previous) !== JSON.stringify(item)) complete = false;
          continue;
        }
        seen.set(item.externalId, item);
      }
      items.push(item);
    }
  }
  const totalCents = money(source._f_total);
  const sum = items.reduce((total, item) => total + (item.amountCents ?? 0), 0);
  const itemsTotalCents = complete && Number.isSafeInteger(sum) ? sum : null;
  const differenceCents = totalCents !== null && itemsTotalCents !== null ? totalCents - itemsTotalCents : null;
  return { items, totalCents, itemsTotalCents, differenceCents,
    servicesAvailable: Array.isArray(services),
    state: !availableGroups ? "unavailable" : complete && itemsTotalCents !== null ? "available" : "partial" };
}
