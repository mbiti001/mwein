/**
 * The database refuses a second charge for the same service in one visit (see migration
 * 20261206130000_single_charge_per_service). The application already avoids duplicates; when
 * two requests race, translate the database refusal into a plain 409 instead of a server error.
 */
const markers: [RegExp, string][] = [
  [/InvoiceItem_single_order_charge_key|single_order_charge/, "This service is already charged on this visit's invoice."],
  [/InvoiceItem_single_consultation_fee_key|single_consultation_fee/, "This visit already has its consultation fee."],
  [/this test is already requested for this visit/, "This test is already requested for this visit and awaits its result."],
  [/already on an active claim|already on another active claim/, "This charge is already on an active claim."],
];

export function duplicateChargeMessage(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const record = error as { message?: unknown; meta?: unknown };
  const text = `${typeof record.message === "string" ? record.message : ""} ${record.meta ? JSON.stringify(record.meta) : ""}`;
  return markers.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}
