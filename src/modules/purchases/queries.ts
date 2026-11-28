import { z } from "zod";
import type { DocumentType } from "@/generated/prisma/client";
import { withCompany } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { toISODate } from "@/ledger/dates";
import { DOC_LABEL, entryHistory, money } from "./common";

export const PURCHASE_TYPES: DocumentType[] = ["BILL", "BILL_PAYMENT", "EXPENSE", "CHEQUE", "VENDOR_CREDIT"];

export async function listPurchaseDocuments(actor: Actor, opts: { type?: DocumentType; vendorId?: string } = {}) {
  assertCan(actor, "purchases.view");
  return withCompany(actor.companyId, async (tx) => {
    const docs = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: opts.type ? opts.type : { in: PURCHASE_TYPES },
        ...(opts.vendorId ? { vendorId: opts.vendorId } : {}),
      },
      include: { vendor: { select: { name: true } } },
      orderBy: [{ docDate: "desc" }, { createdAt: "desc" }],
      take: 1000,
    });
    return docs.map((d) => ({
      id: d.id, type: d.type, typeLabel: DOC_LABEL[d.type], docNo: d.docNo, referenceNo: d.referenceNo,
      date: toISODate(d.docDate), dueDate: d.dueDate ? toISODate(d.dueDate) : null,
      vendor: d.vendor?.name ?? null, total: money(d.total), balance: money(d.balance), status: d.status,
      currency: d.currency, exchangeRate: d.exchangeRate ? d.exchangeRate.toFixed(6) : "1.000000",
    }));
  });
}

/** One purchase document with its lines, applications and every ledger entry (drill-down). */
export async function getPurchaseDocument(actor: Actor, id: string) {
  assertCan(actor, "purchases.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Document not found.");
  return withCompany(actor.companyId, async (tx) => {
    const d = await tx.document.findFirst({
      where: { id, companyId: actor.companyId, type: { in: PURCHASE_TYPES } },
      include: {
        vendor: true,
        lines: { orderBy: { lineNo: "asc" }, include: { account: { select: { code: true, name: true } } } },
        applicationsFrom: { include: { target: true }, orderBy: { appliedDate: "asc" } },
        applicationsTo: { include: { source: true }, orderBy: { appliedDate: "asc" } },
        withholdings: { where: { isCurrent: true }, include: { target: { select: { docNo: true } }, category: { select: { name: true } }, certificate: true }, orderBy: [{ kind: "asc" }] },
      },
    });
    if (!d) throw notFound("Document not found.");
    const app = (doc: { id: string; type: DocumentType; docNo: string; docDate: Date }, amount: { toFixed: (n: number) => string }, date: Date) => ({
      documentId: doc.id, type: doc.type, label: `${DOC_LABEL[doc.type]} ${doc.docNo}`,
      docDate: toISODate(doc.docDate), amount: amount.toFixed(2), appliedDate: toISODate(date),
    });
    return {
      id: d.id, type: d.type, typeLabel: DOC_LABEL[d.type], docNo: d.docNo, date: toISODate(d.docDate),
      dueDate: d.dueDate ? toISODate(d.dueDate) : null, status: d.status, version: d.version,
      vendorId: d.vendorId, vendorName: d.vendor?.name ?? null, termsId: d.termsId,
      currency: d.currency, exchangeRate: d.exchangeRate ? d.exchangeRate.toFixed(6) : "1.000000",
      paymentAccountId: d.depositAccountId, paymentMethod: d.paymentMethod, referenceNo: d.referenceNo, memo: d.memo,
      total: money(d.total), balance: money(d.balance),
      withheld: {
        total: money(d.withholdingTotal), cash: money(d.total.minus(d.withholdingTotal)),
        rows: d.withholdings.map((w) => ({
          id: w.id, kind: w.kind, targetId: w.targetDocumentId, targetDocNo: w.target.docNo, categoryId: w.categoryId ?? "", category: w.category?.name ?? "",
          base: money(w.baseAmount), rate: w.rateApplied.toFixed(), amount: money(w.amount),
          certificateStatus: w.certificate?.status ?? null, certificateNo: w.certificate?.certificateNo ?? null,
        })),
      },
      tax: { priceMode: d.taxPriceMode, vat: money(d.taxTotal), sd: money(d.sdTotal), net: money(d.total.minus(d.taxTotal).minus(d.sdTotal)) },
      lines: d.lines.map((l) => ({
        taxCodeId: l.taxCodeId ?? "", rebatable: l.taxRebatable ?? true,
        accountId: l.accountId, accountLabel: `${l.account.code} ${l.account.name}`,
        description: l.description ?? "", amount: money(l.amount),
      })),
      /** This document's credit applied to other documents. */
      appliedTo: d.applicationsFrom.map((a) => app(a.target, a.amount, a.appliedDate)),
      /** Credits applied to this document. */
      appliedFrom: d.applicationsTo.map((a) => app(a.source, a.amount, a.appliedDate)),
      entries: await entryHistory(tx, actor.companyId, d.id),
    };
  });
}

/** Open bills and available credits of a vendor (for the payment and credit forms). */
export async function getVendorOpenDocuments(actor: Actor, vendorId: string) {
  assertCan(actor, "purchases.view");
  if (!z.uuid().safeParse(vendorId).success) return { bills: [], credits: [] };
  return withCompany(actor.companyId, async (tx) => {
    const docs = await tx.document.findMany({
      where: {
        companyId: actor.companyId, vendorId, status: "POSTED",
        type: { in: ["BILL", "BILL_PAYMENT", "VENDOR_CREDIT"] }, balance: { gt: 0 },
      },
      orderBy: [{ docDate: "asc" }, { docNo: "asc" }],
    });
    const row = (d: (typeof docs)[number]) => ({
      id: d.id, type: d.type, label: `${DOC_LABEL[d.type]} ${d.docNo}`, docNo: d.docNo, referenceNo: d.referenceNo,
      date: toISODate(d.docDate), dueDate: d.dueDate ? toISODate(d.dueDate) : null,
      total: money(d.total), balance: money(d.balance),
      currency: d.currency, exchangeRate: d.exchangeRate ? d.exchangeRate.toFixed(6) : "1.000000",
    });
    return {
      bills: docs.filter((d) => d.type === "BILL").map(row),
      credits: docs.filter((d) => d.type !== "BILL").map(row),
    };
  });
}
