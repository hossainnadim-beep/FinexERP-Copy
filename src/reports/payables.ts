import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, type ISODate } from "@/ledger/dates";
import { assertLedgerIntegrity } from "@/ledger/integrity";
import { vendorLedgerBalances, openPayables } from "@/ledger/payables";
import { Decimal, ZERO } from "@/ledger/money";
import { AGEING_BUCKETS } from "./receivables";

/**
 * Payables reports. AP Ageing and Vendor Balances are always open-item
 * reports (no cash/accrual toggle — CLAUDE.md H7). Every report first runs the
 * integrity check, which includes AP sub-ledger = AP control (E2).
 */

const daysBetween = (from: ISODate, to: ISODate) =>
  Math.round((parseISODate(to).getTime() - parseISODate(from).getTime()) / 86_400_000);

function bucketOf(daysPastDue: number): number {
  if (daysPastDue <= 0) return 0;
  if (daysPastDue <= 30) return 1;
  if (daysPastDue <= 60) return 2;
  if (daysPastDue <= 90) return 3;
  return 4;
}

export interface ApAgeingRow {
  vendorId: string;
  vendorName: string;
  buckets: string[]; // one per AGEING_BUCKETS
  total: string;
  items: {
    documentId: string; type: string; docNo: string; referenceNo: string | null; date: ISODate; dueDate: ISODate;
    daysPastDue: number; bucket: number; total: string; open: string;
  }[];
}

export async function getApAgeing(actor: Actor, asOf: ISODate) {
  assertCan(actor, "reports.view");
  parseISODate(asOf, "report date");
  return withCompany(actor.companyId, async (tx) => {
    const integrity = await assertLedgerIntegrity(tx, actor.companyId, asOf);
    const items = await openPayables(tx, actor.companyId, asOf);
    const rows = new Map<string, { name: string; buckets: Decimal[]; items: ApAgeingRow["items"] }>();
    const totals = AGEING_BUCKETS.map(() => ZERO);
    for (const i of items) {
      const days = daysBetween(i.dueDate, asOf);
      const b = bucketOf(days);
      const row = rows.get(i.vendorId) ?? { name: i.vendorName, buckets: AGEING_BUCKETS.map(() => ZERO), items: [] };
      row.buckets[b] = row.buckets[b].plus(i.open);
      totals[b] = totals[b].plus(i.open);
      row.items.push({
        documentId: i.documentId, type: i.type, docNo: i.docNo, referenceNo: i.referenceNo, date: i.date, dueDate: i.dueDate,
        daysPastDue: Math.max(days, 0), bucket: b, total: i.total.toFixed(2), open: i.open.toFixed(2),
      });
      rows.set(i.vendorId, row);
    }
    const out: ApAgeingRow[] = [...rows.entries()].map(([vendorId, r]) => ({
      vendorId, vendorName: r.name, buckets: r.buckets.map((b) => b.toFixed(2)),
      total: r.buckets.reduce((a, b) => a.plus(b), ZERO).toFixed(2), items: r.items,
    }));
    return {
      asOf,
      rows: out.sort((a, b) => a.vendorName.localeCompare(b.vendorName)),
      totals: totals.map((t) => t.toFixed(2)),
      total: totals.reduce((a, b) => a.plus(b), ZERO).toFixed(2),
      /** AP control account balance; equal to `total` (checked by the integrity check). */
      controlBalance: integrity.payables.control,
    };
  });
}

/** Vendor balances (open item = ledger), as at a date. */
export async function getVendorBalances(actor: Actor, asOf: ISODate) {
  assertCan(actor, "reports.view");
  parseISODate(asOf, "report date");
  return withCompany(actor.companyId, async (tx) => {
    await assertLedgerIntegrity(tx, actor.companyId, asOf);
    const balances = await vendorLedgerBalances(tx, actor.companyId, asOf);
    const vendors = await tx.vendor.findMany({ where: { companyId: actor.companyId }, orderBy: { name: "asc" } });
    const rows = vendors
      .map((v) => ({ vendorId: v.id, name: v.name, balance: balances.get(v.id) ?? ZERO }))
      .filter((r) => !r.balance.isZero());
    return {
      asOf,
      rows: rows.map((r) => ({ ...r, balance: r.balance.toFixed(2) })),
      total: rows.reduce((a, r) => a.plus(r.balance), ZERO).toFixed(2),
    };
  });
}
