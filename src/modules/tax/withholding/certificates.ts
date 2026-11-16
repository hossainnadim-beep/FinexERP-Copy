import { z } from "zod";
import { withCompany } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";

/**
 * Mushak-6.6 (VDS) and TDS/AIT certificates (CLAUDE.md L3, L4).
 * Each deduction starts with an OUTSTANDING certificate. Recording the certificate
 * number makes it COMPLETE; withdrawing a COMPLETE certificate puts it back to
 * OUTSTANDING (this is what lets the payment be edited or voided).
 */

const recordSchema = z.object({
  certificateNo: z.string().trim().min(1, "Enter the certificate number").max(60),
  issueDate: z.string(),
  challanNo: z.string().trim().max(60).nullish().transform((v) => (v ? v : null)),
  challanDate: z.string().trim().optional(),
});
export type RecordCertificateInput = z.input<typeof recordSchema>;

export interface CertificateFilter {
  status?: "OUTSTANDING" | "COMPLETE" | "VOID";
  kind?: "VDS" | "TDS";
  direction?: "DEDUCTED_BY_US" | "DEDUCTED_FROM_US";
}

export async function listCertificates(actor: Actor, f: CertificateFilter = {}) {
  assertCan(actor, "tax.view");
  const rows = await withCompany(actor.companyId, (tx) =>
    tx.taxCertificate.findMany({
      where: {
        companyId: actor.companyId,
        ...(f.status ? { status: f.status } : {}),
        withholding: { ...(f.kind ? { kind: f.kind } : {}), ...(f.direction ? { direction: f.direction } : {}) },
      },
      include: {
        withholding: {
          include: {
            vendor: { select: { name: true } }, customer: { select: { name: true } }, category: { select: { name: true } },
            payment: { select: { id: true, docNo: true, type: true } }, target: { select: { id: true, docNo: true, type: true } },
          },
        },
      },
      orderBy: [{ withholding: { taxDate: "desc" } }, { createdAt: "desc" }],
    }),
  );
  return rows.map((c) => ({
    id: c.id,
    status: c.status,
    certificateNo: c.certificateNo,
    issueDate: c.issueDate ? toISODate(c.issueDate) : null,
    challanNo: c.challanNo,
    challanDate: c.challanDate ? toISODate(c.challanDate) : null,
    kind: c.withholding.kind,
    direction: c.withholding.direction,
    party: c.withholding.vendor?.name ?? c.withholding.customer?.name ?? "",
    category: c.withholding.category?.name ?? null,
    amount: c.withholding.amount.toFixed(2),
    base: c.withholding.baseAmount.toFixed(2),
    rate: c.withholding.rateApplied.toFixed(),
    date: toISODate(c.withholding.taxDate),
    isCurrent: c.withholding.isCurrent,
    payment: c.withholding.payment,
    target: c.withholding.target,
  }));
}

export async function recordCertificate(actor: Actor, id: string, input: RecordCertificateInput) {
  assertCan(actor, "tax.manage");
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const issueDate = parseISODate(parsed.data.issueDate, "certificate date");
  const challanDate = parsed.data.challanDate ? parseISODate(parsed.data.challanDate, "challan date") : null;
  return withCompany(actor.companyId, async (tx) => {
    const c = await tx.taxCertificate.findFirst({ where: { id, companyId: actor.companyId }, include: { withholding: true } });
    if (!c) throw notFound("Certificate not found.");
    if (c.status === "VOID" || !c.withholding.isCurrent) throw validation("This certificate belongs to a payment that was edited or voided.");
    const after = await tx.taxCertificate.update({
      where: { id },
      data: { status: "COMPLETE", certificateNo: parsed.data.certificateNo, issueDate, challanNo: parsed.data.challanNo, challanDate },
    });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "tax_certificate.record", entityType: "tax_certificate", entityId: id,
      summary: `Recorded ${c.withholding.kind} certificate ${parsed.data.certificateNo} for ${c.withholding.amount.toFixed(2)}`,
      oldValue: { status: c.status, certificateNo: c.certificateNo }, newValue: { status: "COMPLETE", certificateNo: parsed.data.certificateNo, issueDate: parsed.data.issueDate },
    });
    return after;
  });
}

/** Take a recorded certificate back to OUTSTANDING (e.g. issued in error, or the payment must be changed). */
export async function withdrawCertificate(actor: Actor, id: string) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    const c = await tx.taxCertificate.findFirst({ where: { id, companyId: actor.companyId }, include: { withholding: true } });
    if (!c) throw notFound("Certificate not found.");
    if (c.status !== "COMPLETE") throw validation("Only a recorded certificate can be withdrawn.");
    const after = await tx.taxCertificate.update({ where: { id }, data: { status: "OUTSTANDING", certificateNo: null, issueDate: null, challanNo: null, challanDate: null } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "tax_certificate.withdraw", entityType: "tax_certificate", entityId: id,
      summary: `Withdrew ${c.withholding.kind} certificate ${c.certificateNo}`,
      oldValue: { status: "COMPLETE", certificateNo: c.certificateNo }, newValue: { status: "OUTSTANDING" },
    });
    return after;
  });
}
