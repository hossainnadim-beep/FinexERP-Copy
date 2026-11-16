import type { Tx } from "@/lib/db";
import type { ISODate } from "@/ledger/dates";
import { type Decimal, ZERO } from "@/ledger/money";
import { accountMovements, isProfitOrLoss, type ReportAccount } from "../engine/ledger-lines";
import type { EquityComponent, Presentation } from "../engine/presentation";

/**
 * Where each account's balance sits in equity (CLAUDE.md G1, G4; decision Q10).
 *
 * - An equity account belongs to the component of its line item
 *   (share capital, retained earnings or other reserves).
 * - Profit or loss accounts accumulate in retained earnings.
 * - Other comprehensive income accumulates in the reserve its line item
 *   closes to (IAS 1 keeps OCI out of retained earnings); with no mapping it
 *   falls back to retained earnings.
 *
 * No closing entry exists: this is calculated from the ledger at report time.
 */
export function equityComponentOf(a: ReportAccount, presentation: Presentation): EquityComponent | null {
  const item = presentation.lineItems.get(a.lineItemCode);
  if (a.accountClass === "EQUITY") return item?.equityComponent ?? "OTHER_RESERVES";
  if (!isProfitOrLoss(a)) return null;
  if (item?.statement !== "OCI") return "RETAINED_EARNINGS";
  const target = ociReserveItem(a, presentation);
  return target ? (target.equityComponent ?? "OTHER_RESERVES") : "RETAINED_EARNINGS";
}

/** The equity line item an OCI account accumulates in; null = no reserve mapped (falls back to retained earnings). */
export function ociReserveItem(a: ReportAccount, presentation: Presentation) {
  const code = presentation.lineItems.get(a.lineItemCode)?.closesToLineItemCode;
  return (code && presentation.lineItems.get(code)) || null;
}

export const isOci = (a: ReportAccount, presentation: Presentation) =>
  isProfitOrLoss(a) && presentation.lineItems.get(a.lineItemCode)?.statement === "OCI";

/** Balance of each equity component as at a date, CREDIT-POSITIVE, including all profit and OCI to date. */
export async function equityAsAt(
  tx: Tx,
  companyId: string,
  accounts: ReportAccount[],
  presentation: Presentation,
  asOf: ISODate,
): Promise<Record<EquityComponent, Decimal>> {
  const balances = await accountMovements(tx, companyId, { from: null, to: asOf }, "ACCRUAL");
  const out: Record<EquityComponent, Decimal> = { SHARE_CAPITAL: ZERO, RETAINED_EARNINGS: ZERO, OTHER_RESERVES: ZERO };
  for (const a of accounts) {
    const component = equityComponentOf(a, presentation);
    if (component) out[component] = out[component].minus(balances.get(a.id) ?? ZERO);
  }
  return out;
}
