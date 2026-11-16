import { z } from "zod";
import { withCompany } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { Decimal, parseAmount } from "@/ledger/money";
import { planPurchaseDeductions } from "./deductions";

/** Suggested VDS / TDS for a bill payment form, from the same code that posts. Never writes. */
const schema = z.object({
  vendorId: z.uuid(),
  date: z.string(),
  applications: z.array(z.object({ billId: z.uuid(), amount: z.string().trim() })).max(1000),
  vdsCategoryId: z.uuid().nullish(),
  tdsCategoryId: z.uuid().nullish(),
});
export type PreviewDeductionsInput = z.input<typeof schema>;

export interface SuggestedDeduction {
  billId: string;
  kind: "VDS" | "TDS";
  amount: string;
  belowThreshold: boolean;
}

export async function previewBillDeductions(actor: Actor, input: PreviewDeductionsInput): Promise<{ rows: SuggestedDeduction[]; error?: string }> {
  assertCan(actor, "purchases.view");
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { rows: [], error: "Choose a vendor, a date and the bills to pay first." };
  const data = parsed.data;
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const vendor = await tx.vendor.findFirst({ where: { id: data.vendorId, companyId: actor.companyId } });
      if (!vendor) throw validation("Vendor not found.");
      const wanted = new Map<string, Decimal>();
      for (const a of data.applications) {
        const amt = parseAmount(a.amount, { maxDecimals: 2, label: "Payment amount" });
        if (!amt.isZero()) wanted.set(a.billId, amt);
      }
      const bills = wanted.size ? await tx.document.findMany({ where: { companyId: actor.companyId, id: { in: [...wanted.keys()] }, type: "BILL" } }) : [];
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const inputs = bills.flatMap((b) => [
        ...(data.vdsCategoryId ? [{ documentId: b.id, kind: "VDS" as const, categoryId: data.vdsCategoryId }] : []),
        ...(data.tdsCategoryId ? [{ documentId: b.id, kind: "TDS" as const, categoryId: data.tdsCategoryId }] : []),
      ]);
      const planned = await planPurchaseDeductions(tx, actor, {
        date: data.date, currency: company.homeCurrency, hasReturnProof: vendor.hasReturnProof, wanted, inputs,
        bills: bills.map((b) => ({ id: b.id, docNo: b.docNo, total: b.total, taxTotal: b.taxTotal })),
      });
      return { rows: planned.map((p) => ({ billId: p.targetId, kind: p.kind, amount: p.amount.toFixed(2), belowThreshold: p.amount.isZero() })) };
    });
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : "Deductions could not be calculated." };
  }
}
