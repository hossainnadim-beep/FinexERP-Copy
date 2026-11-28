import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, validation } from "@/lib/errors";
import { guardBankLocked } from "@/modules/banking/common";
import { assertCan, type Actor } from "@/lib/rbac";
import { addDays, parseISODate, toISODate } from "@/ledger/dates";
import { Decimal, sum, parseAmount } from "@/ledger/money";
import { postTransaction, type ClosingOverrideInput, type PostingLine } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { nextDocNo } from "@/ledger/sequences";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { getExchangeRate } from "@/modules/currencies/rates";
import { computeDocumentTax, taxPosting, writeTaxLines, type TaxedDocument, type TaxPosting } from "@/modules/tax/apply";
import {
  recordIncomingMovement,
  recordOutgoingMovement,
  reverseInventoryMovementsForDocument,
} from "@/modules/inventory/valuation";
import {
  assertPayFromAccount,
  buildPurchaseLines,
  closingOverrideSchema,
  DOC_LABEL,
  isoDate,
  loadDocument,
  loadVendor,
  money,
  optionalText,
  purchaseLineSchema,
  purchaseSnapshot,
  recomputeBalances,
  systemAccountId,
  writePurchaseLines,
  type BuiltPurchaseLine,
} from "./common";

/**
 * Bills, expenses, cheques and vendor credits.
 *
 * Postings (CLAUDE.md F — expenses on the bill date under the accrual basis):
 *   Bill           Dr Expense / asset (per line)   Cr Accounts Payable (vendor)
 *   Vendor credit  Dr Accounts Payable (vendor)    Cr Expense / asset (per line)
 *   Expense        Dr Expense / asset (per line)   Cr Bank or Credit Card
 *   Cheque         Dr Expense / asset (per line)   Cr Bank
 *
 * Edit = reverse the current entry + post a new one; void = post a reversal.
 * Posted entries are never changed (A7).
 */

export type PurchaseFormType = "BILL" | "EXPENSE" | "CHEQUE" | "VENDOR_CREDIT";

const purchaseDocSchema = z.object({
  /** Required for bills and vendor credits; optional payee on expenses and cheques. */
  vendorId: z.uuid("Choose a vendor").nullish(),
  date: z.string(),
  /** Our own document number; the next number is used when blank. */
  docNo: z.string().trim().max(30).optional(),
  /** Bill due date. */
  dueDate: z.string().trim().optional(),
  termsId: z.uuid().nullish(),
  /** Expense / cheque: the bank or credit card account the money was paid from. */
  paymentAccountId: z.uuid().nullish(),
  paymentMethod: optionalText(60),
  /** Bill / vendor credit: the vendor's own number. Cheque: the cheque number. */
  referenceNo: optionalText(60),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  exchangeRate: z.string().trim().optional(),
  memo: optionalText(1000),
  /** Tax pricing (only used when a line has a tax code); defaults to the company setting. */
  priceMode: z.enum(["EXCLUSIVE", "INCLUSIVE"]).nullish(),
  lines: z.array(purchaseLineSchema).min(1, "Add at least one line").max(500),
  closingOverride: closingOverrideSchema,
});
export type PurchaseDocInput = z.input<typeof purchaseDocSchema>;
type ParsedDoc = z.output<typeof purchaseDocSchema>;

export function parsePurchaseDocInput(input: PurchaseDocInput): ParsedDoc {
  return parse(input);
}

function parse(input: PurchaseDocInput): ParsedDoc {
  const parsed = purchaseDocSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  return parsed.data;
}

const hasApplications = (t: PurchaseFormType) => t === "BILL" || t === "VENDOR_CREDIT";

async function resolveHeader(tx: Tx, actor: Actor, type: PurchaseFormType, data: ParsedDoc, existingVendorId?: string | null) {
  const date = isoDate(data.date, "date");
  let vendor = null;
  if (data.vendorId) vendor = await loadVendor(tx, actor.companyId, data.vendorId, existingVendorId);
  else if (hasApplications(type)) throw validation("Choose a vendor.");

  let termsId: string | null = null;
  let dueDate: string | null = null;
  if (type === "BILL") {
    termsId = data.termsId ?? vendor?.termsId ?? null;
    const terms = termsId ? await tx.paymentTerm.findFirst({ where: { id: termsId, companyId: actor.companyId } }) : null;
    if (termsId && !terms) throw validation("Payment terms not found.");
    dueDate = data.dueDate ? isoDate(data.dueDate, "due date") : addDays(date, terms?.dueDays ?? 0);
    if (dueDate < date) throw validation("The due date cannot be before the bill date.");
  }

  let paymentAccountId: string | null = null;
  if (type === "EXPENSE" || type === "CHEQUE") {
    if (!data.paymentAccountId) throw validation("Choose the account the payment was made from.");
    await assertPayFromAccount(tx, actor.companyId, data.paymentAccountId, type === "EXPENSE");
    paymentAccountId = data.paymentAccountId;
  }
  return { date, vendor, termsId, dueDate, paymentAccountId };
}

/** Optional VAT / SD (null = no tax applies; the document posts exactly as before Phase 6). */
async function purchaseTax(tx: Tx, actor: Actor, data: ParsedDoc, date: string, currency: string, built: { lines: BuiltPurchaseLine[]; total: Decimal }, keepCodeIds?: Set<string>) {
  const taxed = await computeDocumentTax(tx, actor.companyId, {
    side: "PURCHASES", date, currency, priceMode: data.priceMode, keepCodeIds,
    lines: built.lines.map((l) => ({ taxCodeId: l.taxCodeId, amount: l.amount, quantity: new Decimal(1), rebatable: l.rebatable })),
  });
  const posting = taxed ? await taxPosting(tx, actor.companyId, "PURCHASES", taxed) : null;
  return { taxed, posting, total: taxed ? taxed.gross : built.total };
}

const taxColumns = (t: TaxedDocument | null) => ({ taxPriceMode: t?.priceMode ?? null, taxTotal: t?.vat ?? 0, sdTotal: t?.sd ?? 0 });

async function postPurchaseEntry(
  tx: Tx,
  actor: Actor,
  type: PurchaseFormType,
  doc: { id: string; docNo: string; date: string; currency: string; exchangeRate: Decimal; vendorId: string | null; vendorName: string | null; paymentAccountId: string | null },
  lines: BuiltPurchaseLine[],
  version: number,
  closingOverride: ClosingOverrideInput | null | undefined,
  tax: { posting: TaxPosting | null; total: Decimal },
) {
  const total = tax.total;
  // With tax: each line posts its net + SD (+ non-rebatable VAT) to its own account; rebatable VAT goes to Input VAT Receivable (L2).
  const detail = [
    ...lines.map((l, i) => ({ accountId: l.accountId, amount: tax.posting ? tax.posting.lineAmounts[i] : l.amount, description: l.description })),
    ...(tax.posting && tax.posting.inputVat.greaterThan(0)
      ? [{ accountId: tax.posting.accounts.inputVat!, amount: tax.posting.inputVat, description: "Input VAT" as string | null }]
      : []),
  ];
  let posting: PostingLine[];
  if (type === "BILL") {
    const ap = await systemAccountId(tx, actor.companyId, "ACCOUNTS_PAYABLE");
    posting = [
      ...detail.map((l) => ({ accountId: l.accountId, debit: l.amount, description: l.description })),
      { accountId: ap, credit: total, vendorId: doc.vendorId },
    ];
  } else if (type === "VENDOR_CREDIT") {
    const ap = await systemAccountId(tx, actor.companyId, "ACCOUNTS_PAYABLE");
    posting = [
      { accountId: ap, debit: total, vendorId: doc.vendorId },
      ...detail.map((l) => ({ accountId: l.accountId, credit: l.amount, description: l.description })),
    ];
  } else {
    posting = [
      ...detail.map((l) => ({ accountId: l.accountId, debit: l.amount, description: l.description })),
      { accountId: doc.paymentAccountId!, credit: total, description: doc.vendorName },
    ];
  }
  return postTransaction(tx, {
    actor,
    source: { type, id: doc.id, version },
    date: doc.date,
    currency: doc.currency,
    exchangeRate: doc.exchangeRate,
    memo: `${DOC_LABEL[type]} ${doc.docNo}${doc.vendorName ? ` – ${doc.vendorName}` : ""}`,
    lines: posting,
    closingOverride,
  });
}

async function withDocNoConflict<T>(docNo: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Number ${docNo} is already in use.`);
    throw e;
  }
}

/** Create and post a purchase document inside an open company transaction (used by the bank feed too). */
export async function createPurchaseDocumentTx(tx: Tx, actor: Actor, type: PurchaseFormType, data: ParsedDoc) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
  const h = await resolveHeader(tx, actor, type, data);
  const home = company.homeCurrency;
  const currency = (data.currency ?? h.vendor?.currency ?? home).toUpperCase();
  let rate = new Decimal(1);
  if (currency !== home) {
    if (data.exchangeRate) {
      rate = parseAmount(data.exchangeRate, { maxDecimals: 8, label: "Exchange rate" });
      if (rate.lte(0)) throw validation("Exchange rate must be greater than zero.");
    } else {
      const foundRate = await getExchangeRate(tx, actor.companyId, currency, home, h.date);
      if (!foundRate) throw validation(`No exchange rate found for ${currency} to ${home} on ${h.date}. Please enter an exchange rate.`);
      rate = foundRate;
    }
  }
  const built = await buildPurchaseLines(tx, actor.companyId, currency, data.lines);
  const tax = await purchaseTax(tx, actor, data, h.date, currency, built);
  const docNo = data.docNo || (await nextDocNo(tx, actor.companyId, type));
  const doc = await tx.document.create({
    data: {
      companyId: actor.companyId, type, docNo, docDate: parseISODate(h.date), status: "POSTED",
      currency, exchangeRate: rate, vendorId: h.vendor?.id ?? null,
      dueDate: h.dueDate ? parseISODate(h.dueDate) : null, termsId: h.termsId,
      depositAccountId: h.paymentAccountId,
      paymentMethod: type === "EXPENSE" || type === "CHEQUE" ? data.paymentMethod : null,
      referenceNo: data.referenceNo, memo: data.memo,
      total: tax.total, ...taxColumns(tax.taxed), balance: hasApplications(type) ? tax.total : 0, createdBy: actor.userId,
    },
  });
  await writePurchaseLines(tx, actor.companyId, doc.id, built.lines);
  await writeTaxLines(tx, {
    companyId: actor.companyId, documentId: doc.id, date: h.date, side: "PURCHASES", sign: type === "VENDOR_CREDIT" ? -1 : 1,
    taxed: tax.taxed, lineAccountIds: built.lines.map((l) => l.accountId), accounts: tax.posting?.accounts,
  });
  const entry = await postPurchaseEntry(
    tx, actor, type,
    { id: doc.id, docNo, date: h.date, currency, exchangeRate: rate, vendorId: doc.vendorId, vendorName: h.vendor?.name ?? null, paymentAccountId: h.paymentAccountId },
    built.lines, 1, data.closingOverride, tax,
  );
  await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });

  // Record perpetual inventory movements
  for (const line of built.lines) {
    if (line.itemId && line.itemType === "INVENTORY") {
      if (type === "VENDOR_CREDIT") {
        await recordOutgoingMovement(tx, {
          companyId: actor.companyId,
          itemId: line.itemId,
          documentId: doc.id,
          movementDate: h.date,
          movementType: "VENDOR_RETURN",
          quantity: line.quantity,
        });
      } else {
        const homeUnitCost = line.unitPrice.times(rate).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
        await recordIncomingMovement(tx, {
          companyId: actor.companyId,
          itemId: line.itemId,
          documentId: doc.id,
          movementDate: h.date,
          movementType: "PURCHASE_RECEIPT",
          quantity: line.quantity,
          unitCost: homeUnitCost,
        });
      }
    }
  }

  await writeAudit(tx, {
    companyId: actor.companyId, userId: actor.userId, action: `${type.toLowerCase()}.create`,
    entityType: "document", entityId: doc.id,
    summary: `Created ${DOC_LABEL[type].toLowerCase()} ${docNo}${h.vendor ? ` for ${h.vendor.name}` : ""}, total ${money(tax.total)} (ledger entry ${entry.entryNo})`,
    newValue: await purchaseSnapshot(tx, doc.id),
  });
  return { documentId: doc.id, docNo, entryNo: entry.entryNo, total: money(tax.total) };
}

export async function createPurchaseDocument(actor: Actor, type: PurchaseFormType, input: PurchaseDocInput) {
  assertCan(actor, "purchases.manage");
  const data = parse(input);
  return withDocNoConflict(data.docNo, () => withCompany(actor.companyId, (tx) => createPurchaseDocumentTx(tx, actor, type, data)));
}

export async function updatePurchaseDocument(actor: Actor, type: PurchaseFormType, id: string, input: PurchaseDocInput) {
  assertCan(actor, "purchases.manage");
  const data = parse(input);
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const doc = await loadDocument(tx, actor, id, [type]);
      await guardBankLocked(tx, actor.companyId, doc, "edit");
      if (doc.status === "VOID") throw validation(`This ${DOC_LABEL[type].toLowerCase()} has been voided and can no longer be changed.`);
      const apps = await tx.application.findMany({
        where: { companyId: actor.companyId, OR: [{ sourceDocumentId: id }, { targetDocumentId: id }] },
      });
      const applied = sum(apps.map((a) => a.amount));
      const h = await resolveHeader(tx, actor, type, data, doc.vendorId);
      if (apps.length > 0 && h.vendor?.id !== doc.vendorId) {
        throw validation(`Payments or credits are applied to this ${DOC_LABEL[type].toLowerCase()}, so its vendor cannot be changed.`);
      }
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
      const home = company.homeCurrency;
      const newCurrency = (data.currency ?? doc.currency).toUpperCase();
      if (apps.length > 0 && newCurrency !== doc.currency) {
        throw validation("Payments or credits are applied to this document, so its currency cannot be changed.");
      }
      let rate = doc.exchangeRate;
      if (data.exchangeRate) {
        rate = parseAmount(data.exchangeRate, { maxDecimals: 8, label: "Exchange rate" });
        if (rate.lte(0)) throw validation("Exchange rate must be greater than zero.");
      } else if (newCurrency !== doc.currency) {
        if (newCurrency === home) {
          rate = new Decimal(1);
        } else {
          const foundRate = await getExchangeRate(tx, actor.companyId, newCurrency, home, h.date);
          if (!foundRate) throw validation(`No exchange rate found for ${newCurrency} to ${home} on ${h.date}. Please enter an exchange rate.`);
          rate = foundRate;
        }
      }
      const oldLines = await tx.documentLine.findMany({ where: { documentId: id }, select: { accountId: true, taxCodeId: true } });
      const built = await buildPurchaseLines(tx, actor.companyId, newCurrency, data.lines, new Set(oldLines.map((l) => l.accountId)));
      const tax = await purchaseTax(tx, actor, data, h.date, newCurrency, built, new Set(oldLines.map((l) => l.taxCodeId!).filter(Boolean)));
      if (tax.total.lessThan(applied)) {
        throw validation(
          type === "BILL"
            ? `${money(applied)} has already been paid or credited against this bill, so its total cannot be less than that.`
            : `${money(applied)} of this vendor credit has already been applied, so its total cannot be less than that.`,
        );
      }
      const before = await purchaseSnapshot(tx, id);
      const reversal = await reverseEntry(tx, {
        actor, entryId: doc.currentJournalEntryId!, closingOverride: data.closingOverride,
        memo: `Reversal: ${DOC_LABEL[type].toLowerCase()} ${doc.docNo} edited`,
      });
      const version = doc.version + 1;
      const docNo = data.docNo || doc.docNo;
      await tx.document.update({
        where: { id },
        data: {
          docNo, docDate: parseISODate(h.date), currency: newCurrency, exchangeRate: rate, vendorId: h.vendor?.id ?? null,
          dueDate: h.dueDate ? parseISODate(h.dueDate) : null, termsId: h.termsId,
          depositAccountId: h.paymentAccountId,
          paymentMethod: type === "EXPENSE" || type === "CHEQUE" ? data.paymentMethod : null,
          referenceNo: data.referenceNo, memo: data.memo,
          total: tax.total,
          ...taxColumns(tax.taxed),
          // Set together with the total, so balance <= total holds at every step.
          balance: hasApplications(type) ? tax.total.minus(applied) : 0,
          version,
        },
      });
      await writePurchaseLines(tx, actor.companyId, id, built.lines);
      await writeTaxLines(tx, {
        companyId: actor.companyId, documentId: id, date: h.date, side: "PURCHASES", sign: type === "VENDOR_CREDIT" ? -1 : 1,
        taxed: tax.taxed, lineAccountIds: built.lines.map((l) => l.accountId), accounts: tax.posting?.accounts,
      });
      const entry = await postPurchaseEntry(
        tx, actor, type,
        { id, docNo, date: h.date, currency: newCurrency, exchangeRate: rate, vendorId: h.vendor?.id ?? null, vendorName: h.vendor?.name ?? null, paymentAccountId: h.paymentAccountId },
        built.lines, version, data.closingOverride, tax,
      );
      await tx.document.update({ where: { id }, data: { currentJournalEntryId: entry.id } });

      // Re-record inventory movements
      await reverseInventoryMovementsForDocument(tx, actor.companyId, id, h.date);
      for (const line of built.lines) {
        if (line.itemId && line.itemType === "INVENTORY") {
          if (type === "VENDOR_CREDIT") {
            await recordOutgoingMovement(tx, {
              companyId: actor.companyId,
              itemId: line.itemId,
              documentId: id,
              movementDate: h.date,
              movementType: "VENDOR_RETURN",
              quantity: line.quantity,
            });
          } else {
            const homeUnitCost = line.unitPrice.times(rate).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
            await recordIncomingMovement(tx, {
              companyId: actor.companyId,
              itemId: line.itemId,
              documentId: id,
              movementDate: h.date,
              movementType: "PURCHASE_RECEIPT",
              quantity: line.quantity,
              unitCost: homeUnitCost,
            });
          }
        }
      }

      if (apps.length > 0) {
        // An application can never be dated before either of its documents.
        await tx.$executeRaw`
          UPDATE applications SET applied_date = GREATEST(applied_date, ${h.date}::date)
           WHERE company_id = ${actor.companyId}::uuid AND (source_document_id = ${id}::uuid OR target_document_id = ${id}::uuid)`;
      }
      await recomputeBalances(tx, actor.companyId, [id]);
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: `${type.toLowerCase()}.update`,
        entityType: "document", entityId: id,
        summary: `Edited ${DOC_LABEL[type].toLowerCase()} ${docNo}: reversed by entry ${reversal.entryNo}, new entry ${entry.entryNo}`,
        oldValue: before, newValue: await purchaseSnapshot(tx, id),
      });
      return { documentId: id, docNo, entryNo: entry.entryNo, version };
    }),
  );
}

/**
 * Void a bill, expense, cheque or vendor credit: post a reversing entry and
 * mark the document VOID. Payments or credits applied to a voided bill become
 * unapplied credits again (as in QBO).
 */
export async function voidPurchaseDocument(actor: Actor, type: PurchaseFormType, id: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "purchases.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, [type]);
    await guardBankLocked(tx, actor.companyId, doc, "void");
    if (doc.status === "VOID") throw validation(`This ${DOC_LABEL[type].toLowerCase()} has already been voided.`);
    const apps = await tx.application.findMany({
      where: { companyId: actor.companyId, OR: [{ sourceDocumentId: id }, { targetDocumentId: id }] },
      include: { source: { select: { type: true, docNo: true } }, target: { select: { type: true, docNo: true } } },
    });
    const counterparts = apps.map((a) => (a.sourceDocumentId === id ? a.targetDocumentId : a.sourceDocumentId));
    await tx.application.deleteMany({ where: { id: { in: apps.map((a) => a.id) } } });
    const reversal = await reverseEntry(tx, {
      actor, entryId: doc.currentJournalEntryId!, closingOverride,
      memo: `Reversal: ${DOC_LABEL[type].toLowerCase()} ${doc.docNo} voided`,
    });
    await reverseInventoryMovementsForDocument(tx, actor.companyId, id, toISODate(doc.docDate));
    await tx.document.update({ where: { id }, data: { status: "VOID", balance: 0, voidedAt: new Date(), voidedBy: actor.userId } });
    await recomputeBalances(tx, actor.companyId, counterparts);
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: `${type.toLowerCase()}.void`,
      entityType: "document", entityId: id,
      summary: `Voided ${DOC_LABEL[type].toLowerCase()} ${doc.docNo} (reversing entry ${reversal.entryNo})${apps.length ? `; ${apps.length} applied payment(s)/credit(s) released` : ""}`,
      oldValue: {
        status: "POSTED",
        applications: apps.map((a) => ({ from: `${DOC_LABEL[a.source.type]} ${a.source.docNo}`, to: `${DOC_LABEL[a.target.type]} ${a.target.docNo}`, amount: money(a.amount) })),
      },
      newValue: { status: "VOID" },
    });
    return { documentId: id, reversalEntryNo: reversal.entryNo };
  });
}

export { toISODate };
