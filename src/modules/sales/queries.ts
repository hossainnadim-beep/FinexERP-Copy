import { z } from "zod";
import type { DocumentType } from "@/generated/prisma/client";
import { withCompany } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { toISODate } from "@/ledger/dates";
import { DOC_LABEL, entryHistory, money } from "./common";

export const SALES_TYPES: DocumentType[] = ["INVOICE", "SALES_RECEIPT", "PAYMENT", "CREDIT_NOTE", "REFUND", "ESTIMATE"];

export async function listSalesDocuments(actor: Actor, opts: { type?: DocumentType; customerId?: string } = {}) {
  assertCan(actor, "sales.view");
  return withCompany(actor.companyId, async (tx) => {
    const docs = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: opts.type ? opts.type : { in: SALES_TYPES },
        ...(opts.customerId ? { customerId: opts.customerId } : {}),
      },
      include: { customer: { select: { name: true } } },
      orderBy: [{ docDate: "desc" }, { createdAt: "desc" }],
      take: 1000,
    });
    return docs.map((d) => ({
      id: d.id,
      type: d.type,
      typeLabel: DOC_LABEL[d.type],
      docNo: d.docNo,
      date: toISODate(d.docDate),
      dueDate: d.dueDate ? toISODate(d.dueDate) : null,
      customer: d.customer?.name ?? null,
      total: money(d.total),
      balance: money(d.balance),
      currency: d.currency,
      exchangeRate: d.exchangeRate ? d.exchangeRate.toFixed(6) : "1.000000",
      status: d.status,
      estimateStatus: d.estimateStatus,
    }));
  });
}

/** One sales document with its lines, applications and every ledger entry (drill-down). */
export async function getSalesDocument(actor: Actor, id: string) {
  assertCan(actor, "sales.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Document not found.");
  return withCompany(actor.companyId, async (tx) => {
    const d = await tx.document.findFirst({
      where: { id, companyId: actor.companyId, type: { in: SALES_TYPES } },
      include: {
        customer: true,
        lines: { orderBy: { lineNo: "asc" }, include: { item: { select: { name: true } } } },
        applicationsFrom: { include: { target: true }, orderBy: { appliedDate: "asc" } },
        applicationsTo: { include: { source: true }, orderBy: { appliedDate: "asc" } },
        convertedFrom: { select: { id: true, docNo: true } },
        convertedTo: { select: { id: true, docNo: true, status: true } },
        withholdings: { where: { isCurrent: true }, include: { target: { select: { docNo: true } }, category: { select: { name: true } }, certificate: true }, orderBy: [{ kind: "asc" }] },
      },
    });
    if (!d) throw notFound("Document not found.");
    const app = (doc: { id: string; type: DocumentType; docNo: string; docDate: Date }, amount: { toFixed: (n: number) => string }, date: Date) => ({
      documentId: doc.id, type: doc.type, label: `${DOC_LABEL[doc.type]} ${doc.docNo}`,
      docDate: toISODate(doc.docDate), amount: amount.toFixed(2), appliedDate: toISODate(date),
    });
    return {
      id: d.id,
      type: d.type,
      typeLabel: DOC_LABEL[d.type],
      docNo: d.docNo,
      date: toISODate(d.docDate),
      dueDate: d.dueDate ? toISODate(d.dueDate) : null,
      status: d.status,
      estimateStatus: d.estimateStatus,
      version: d.version,
      customerId: d.customerId,
      customerName: d.customer?.name ?? null,
      termsId: d.termsId,
      depositAccountId: d.depositAccountId,
      paymentMethod: d.paymentMethod,
      referenceNo: d.referenceNo,
      billingAddress: d.billingAddress,
      currency: d.currency,
      exchangeRate: d.exchangeRate ? d.exchangeRate.toFixed(6) : "1.000000",
      message: d.message,
      memo: d.memo,
      total: money(d.total),
      balance: money(d.balance),
      withheld: {
        total: money(d.withholdingTotal), cash: money(d.total.minus(d.withholdingTotal)),
        rows: d.withholdings.map((w) => ({
          id: w.id, kind: w.kind, targetId: w.targetDocumentId, targetDocNo: w.target.docNo, categoryId: w.categoryId ?? "", category: w.category?.name ?? "",
          base: money(w.baseAmount), rate: w.rateApplied.toFixed(), amount: money(w.amount),
          certificateStatus: w.certificate?.status ?? null, certificateNo: w.certificate?.certificateNo ?? null,
        })),
      },
      /** Tax summary; priceMode is null when no tax applies to the document. */
      tax: { priceMode: d.taxPriceMode, vat: money(d.taxTotal), sd: money(d.sdTotal), net: money(d.total.minus(d.taxTotal).minus(d.sdTotal)) },
      lines: d.lines.map((l) => ({
        taxCodeId: l.taxCodeId ?? "",
        itemId: l.itemId!,
        itemName: l.item?.name ?? "",
        description: l.description ?? "",
        quantity: l.quantity.toFixed(),
        unitPrice: l.unitPrice.toFixed(),
        amount: money(l.amount),
      })),
      /** This document's credit applied to other documents. */
      appliedTo: d.applicationsFrom.map((a) => app(a.target, a.amount, a.appliedDate)),
      /** Credits applied to this document. */
      appliedFrom: d.applicationsTo.map((a) => app(a.source, a.amount, a.appliedDate)),
      convertedFrom: d.convertedFrom,
      convertedTo: d.convertedTo,
      entries: await entryHistory(tx, actor.companyId, d.id),
    };
  });
}

/** Open invoices and available credits of a customer (for payment, credit and refund forms). */
export async function getCustomerOpenDocuments(actor: Actor, customerId: string) {
  assertCan(actor, "sales.view");
  if (!z.uuid().safeParse(customerId).success) return { invoices: [], credits: [] };
  return withCompany(actor.companyId, async (tx) => {
    const docs = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        customerId,
        status: "POSTED",
        type: { in: ["INVOICE", "PAYMENT", "CREDIT_NOTE"] },
        balance: { gt: 0 },
      },
      orderBy: [{ docDate: "asc" }, { docNo: "asc" }],
    });
    const row = (d: (typeof docs)[number]) => ({
      id: d.id, type: d.type, label: `${DOC_LABEL[d.type]} ${d.docNo}`, docNo: d.docNo,
      date: toISODate(d.docDate), dueDate: d.dueDate ? toISODate(d.dueDate) : null,
      total: money(d.total), balance: money(d.balance),
      currency: d.currency, exchangeRate: d.exchangeRate ? d.exchangeRate.toFixed(6) : "1.000000",
    });
    return {
      invoices: docs.filter((d) => d.type === "INVOICE").map(row),
      credits: docs.filter((d) => d.type !== "INVOICE").map(row),
    };
  });
}
