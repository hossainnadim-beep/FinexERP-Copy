import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { conflict, isUniqueViolation, validation } from "@/lib/errors";
import { guardBankLocked } from "@/modules/banking/common";
import { assertCan, type Actor } from "@/lib/rbac";
import { addDays, parseISODate, toISODate } from "@/ledger/dates";
import { sum, Decimal, parseAmount } from "@/ledger/money";
import { postTransaction, type ClosingOverrideInput, type PostingLine } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { nextDocNo } from "@/ledger/sequences";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { getExchangeRate } from "@/modules/currencies/rates";
import { computeDocumentTax, taxPosting, writeTaxLines, type TaxedDocument, type TaxPosting } from "@/modules/tax/apply";
import {
  getItemStockState,
  recordIncomingMovement,
  recordOutgoingMovement,
  reverseInventoryMovementsForDocument,
} from "@/modules/inventory/valuation";
import { resolveInventoryAccounts } from "@/modules/inventory/service";
import {
  assertMoneyAccount,
  buildLines,
  closingOverrideSchema,
  DOC_LABEL,
  isoDate,
  loadDocument,
  money,
  optionalText,
  recomputeBalances,
  salesLineSchema,
  snapshot,
  systemAccountId,
  writeLines,
  type BuiltLine,
} from "./common";

/**
 * Invoices, sales receipts, credit notes and estimates.
 *
 * Postings (CLAUDE.md F — revenue on the invoice date, IFRS 15):
 *   Invoice        Dr Accounts Receivable (customer)   Cr Income (per line)
 *   Sales receipt  Dr Bank / Undeposited Funds          Cr Income (per line)
 *   Credit note    Dr Income (per line)                 Cr Accounts Receivable (customer)
 *   Estimate       no posting (status NON_POSTING)
 *
 * Edit = reverse the current entry + post a new one; void = post a reversal.
 * Posted entries are never changed (A7).
 */

export type SalesFormType = "INVOICE" | "SALES_RECEIPT" | "CREDIT_NOTE" | "ESTIMATE";
type PostingType = Exclude<SalesFormType, "ESTIMATE">;

const salesDocSchema = z.object({
  customerId: z.uuid("Choose a customer").nullish(),
  date: z.string(),
  docNo: z.string().trim().max(30).optional(),
  /** Invoice due date, or estimate expiry date. */
  dueDate: z.string().trim().optional(),
  termsId: z.uuid().nullish(),
  /** Sales receipt: the bank account or Undeposited Funds the money went into. */
  depositAccountId: z.uuid().nullish(),
  paymentMethod: optionalText(60),
  referenceNo: optionalText(60),
  billingAddress: optionalText(500),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  exchangeRate: z.string().trim().optional(),
  /** Message shown to the customer. */
  message: optionalText(1000),
  /** Internal memo. */
  memo: optionalText(1000),
  /** Tax pricing (only used when a line has a tax code); defaults to the company setting. */
  priceMode: z.enum(["EXCLUSIVE", "INCLUSIVE"]).nullish(),
  lines: z.array(salesLineSchema).min(1, "Add at least one line").max(500),
  closingOverride: closingOverrideSchema,
});
export type SalesDocInput = z.input<typeof salesDocSchema>;
type ParsedDoc = z.output<typeof salesDocSchema>;

function parse(input: SalesDocInput): ParsedDoc {
  const parsed = salesDocSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  return parsed.data;
}

/** Customer, due date, terms and deposit account, validated for the document type. */
async function resolveHeader(tx: Tx, actor: Actor, type: SalesFormType, data: ParsedDoc, existingCustomerId?: string | null) {
  const date = isoDate(data.date, "date");
  let customer = null;
  if (data.customerId) {
    customer = await tx.customer.findFirst({ where: { id: data.customerId, companyId: actor.companyId } });
    if (!customer) throw validation("Customer not found.");
    if (!customer.isActive && customer.id !== existingCustomerId) throw validation(`Customer ${customer.name} is inactive.`);
  } else if (type !== "SALES_RECEIPT") {
    throw validation("Choose a customer.");
  }

  let termsId: string | null = null;
  let dueDate: string | null = null;
  if (type === "INVOICE") {
    termsId = data.termsId ?? customer?.termsId ?? null;
    const terms = termsId ? await tx.paymentTerm.findFirst({ where: { id: termsId, companyId: actor.companyId } }) : null;
    if (termsId && !terms) throw validation("Payment terms not found.");
    dueDate = data.dueDate ? isoDate(data.dueDate, "due date") : addDays(date, terms?.dueDays ?? 0);
    if (dueDate < date) throw validation("The due date cannot be before the invoice date.");
  } else if (type === "ESTIMATE" && data.dueDate) {
    dueDate = isoDate(data.dueDate, "expiry date");
    if (dueDate < date) throw validation("The expiry date cannot be before the estimate date.");
  }

  let depositAccountId: string | null = null;
  if (type === "SALES_RECEIPT") {
    if (!data.depositAccountId) throw validation("Choose the account the money was deposited to.");
    await assertMoneyAccount(tx, actor.companyId, data.depositAccountId, true);
    depositAccountId = data.depositAccountId;
  }
  return { date, customer, termsId, dueDate, depositAccountId };
}

/** Optional VAT / SD for the document (null = no tax applies; the document posts exactly as before Phase 6). */
async function salesTax(tx: Tx, actor: Actor, data: ParsedDoc, date: string, currency: string, built: { lines: BuiltLine[]; total: Decimal }, keepCodeIds?: Set<string>) {
  const taxed = await computeDocumentTax(tx, actor.companyId, {
    side: "SALES", date, currency, priceMode: data.priceMode, keepCodeIds,
    lines: built.lines.map((l) => ({ taxCodeId: l.taxCodeId, amount: l.amount, quantity: l.quantity })),
  });
  const posting = taxed ? await taxPosting(tx, actor.companyId, "SALES", taxed) : null;
  return { taxed, posting, total: taxed ? taxed.gross : built.total };
}

const taxColumns = (t: TaxedDocument | null) => ({ taxPriceMode: t?.priceMode ?? null, taxTotal: t?.vat ?? 0, sdTotal: t?.sd ?? 0 });

/** Post the ledger entry for an invoice, sales receipt or credit note. */
async function postSalesEntry(
  tx: Tx,
  actor: Actor,
  type: PostingType,
  doc: { id: string; docNo: string; date: string; currency: string; exchangeRate: Decimal; customerId: string | null; customerName: string | null; depositAccountId: string | null },
  lines: BuiltLine[],
  version: number,
  closingOverride: ClosingOverrideInput | null | undefined,
  tax: { posting: TaxPosting | null; total: Decimal },
  extraLines: PostingLine[] = [],
) {
  const total = tax.total;
  // With tax, income is the NET of each line; VAT and SD go to their own liability accounts (L2).
  const income = lines
    .map((l, i) => ({ accountId: l.accountId, amount: tax.posting ? tax.posting.lineAmounts[i] : l.amount, description: l.description ?? l.itemName }))
    .filter((l) => l.amount.greaterThan(0));
  const taxCredits = tax.posting
    ? [
        ...(tax.posting.outputVat.greaterThan(0) ? [{ accountId: tax.posting.accounts.outputVat!, amount: tax.posting.outputVat, description: "Output VAT" }] : []),
        ...(tax.posting.sdPayable.greaterThan(0) ? [{ accountId: tax.posting.accounts.sdPayable!, amount: tax.posting.sdPayable, description: "Supplementary duty" }] : []),
      ]
    : [];
  const credits = [...income, ...taxCredits];
  let posting: PostingLine[];
  if (type === "INVOICE") {
    const ar = await systemAccountId(tx, actor.companyId, "ACCOUNTS_RECEIVABLE");
    posting = [
      { accountId: ar, debit: total, customerId: doc.customerId },
      ...credits.map((l) => ({ accountId: l.accountId, credit: l.amount, description: l.description })),
      ...extraLines,
    ];
  } else if (type === "SALES_RECEIPT") {
    posting = [
      { accountId: doc.depositAccountId!, debit: total },
      ...credits.map((l) => ({ accountId: l.accountId, credit: l.amount, description: l.description })),
      ...extraLines,
    ];
  } else {
    const ar = await systemAccountId(tx, actor.companyId, "ACCOUNTS_RECEIVABLE");
    posting = [
      ...credits.map((l) => ({ accountId: l.accountId, debit: l.amount, description: l.description })),
      { accountId: ar, credit: total, customerId: doc.customerId },
      ...extraLines,
    ];
  }
  return postTransaction(tx, {
    actor,
    source: { type, id: doc.id, version },
    date: doc.date,
    currency: doc.currency,
    exchangeRate: doc.exchangeRate,
    memo: `${DOC_LABEL[type]} ${doc.docNo}${doc.customerName ? ` – ${doc.customerName}` : ""}`,
    lines: posting,
    closingOverride,
  });
}

/** Create a sales document inside an existing company-scoped transaction. */
export async function createSalesDocumentTx(
  tx: Tx,
  actor: Actor,
  type: SalesFormType,
  data: ParsedDoc,
  extra: { convertedFromId?: string } = {},
) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
  const h = await resolveHeader(tx, actor, type, data);
  const home = company.homeCurrency;
  const currency = (data.currency ?? h.customer?.currency ?? home).toUpperCase();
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
  const built = await buildLines(tx, actor.companyId, currency, data.lines);
  const tax = await salesTax(tx, actor, data, h.date, currency, built);
  const docNo = data.docNo || (await nextDocNo(tx, actor.companyId, type));
  const doc = await tx.document.create({
    data: {
      companyId: actor.companyId,
      type,
      docNo,
      docDate: parseISODate(h.date),
      status: type === "ESTIMATE" ? "NON_POSTING" : "POSTED",
      currency,
      exchangeRate: rate,
      customerId: h.customer?.id ?? null,
      dueDate: h.dueDate ? parseISODate(h.dueDate) : null,
      termsId: h.termsId,
      depositAccountId: h.depositAccountId,
      paymentMethod: type === "SALES_RECEIPT" ? data.paymentMethod : null,
      referenceNo: data.referenceNo,
      billingAddress: data.billingAddress ?? h.customer?.billingAddress ?? null,
      message: data.message,
      memo: data.memo,
      total: tax.total,
      ...taxColumns(tax.taxed),
      balance: type === "INVOICE" || type === "CREDIT_NOTE" ? tax.total : 0,
      estimateStatus: type === "ESTIMATE" ? "PENDING" : null,
      convertedFromId: extra.convertedFromId ?? null,
      createdBy: actor.userId,
    },
  });
  await writeLines(tx, actor.companyId, doc.id, built.lines);

  let entryNo: number | null = null;
  if (type !== "ESTIMATE") {
    await writeTaxLines(tx, {
      companyId: actor.companyId, documentId: doc.id, date: h.date, side: "SALES", sign: type === "CREDIT_NOTE" ? -1 : 1,
      taxed: tax.taxed, lineAccountIds: built.lines.map((l) => l.accountId), accounts: tax.posting?.accounts,
    });

    const cogsLines: PostingLine[] = [];
    for (const line of built.lines) {
      if (line.itemType === "INVENTORY") {
        const { assetAccountId, cogsAccountId } = await resolveInventoryAccounts(tx, actor.companyId, {
          assetAccountId: line.assetAccountId,
          cogsAccountId: line.cogsAccountId,
        });

        if (type === "CREDIT_NOTE") {
          const state = await getItemStockState(tx, actor.companyId, line.itemId);
          const restockUnitCost = state.averageCost.gt(0) ? state.averageCost : line.unitPrice;
          const restockTotalCost = line.quantity.times(restockUnitCost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

          if (restockTotalCost.gt(0)) {
            if (rate.equals(1)) {
              cogsLines.push(
                { accountId: assetAccountId, debit: restockTotalCost, description: `Inventory restock: ${line.itemName}` },
                { accountId: cogsAccountId, credit: restockTotalCost, description: `COGS reversal: ${line.itemName}` },
              );
            } else {
              cogsLines.push(
                { accountId: assetAccountId, homeDebit: restockTotalCost, description: `Inventory restock: ${line.itemName}` },
                { accountId: cogsAccountId, homeCredit: restockTotalCost, description: `COGS reversal: ${line.itemName}` },
              );
            }
          }

          await recordIncomingMovement(tx, {
            companyId: actor.companyId,
            itemId: line.itemId,
            documentId: doc.id,
            movementDate: h.date,
            movementType: "CUSTOMER_RETURN",
            quantity: line.quantity,
            unitCost: restockUnitCost,
          });
        } else if (type === "INVOICE" || type === "SALES_RECEIPT") {
          const out = await recordOutgoingMovement(tx, {
            companyId: actor.companyId,
            itemId: line.itemId,
            documentId: doc.id,
            movementDate: h.date,
            movementType: "SALES_DISPATCH",
            quantity: line.quantity,
          });

          if (out.totalCost.gt(0)) {
            if (rate.equals(1)) {
              cogsLines.push(
                { accountId: cogsAccountId, debit: out.totalCost, description: `COGS: ${line.itemName}` },
                { accountId: assetAccountId, credit: out.totalCost, description: `Inventory reduction: ${line.itemName}` },
              );
            } else {
              cogsLines.push(
                { accountId: cogsAccountId, homeDebit: out.totalCost, description: `COGS: ${line.itemName}` },
                { accountId: assetAccountId, homeCredit: out.totalCost, description: `Inventory reduction: ${line.itemName}` },
              );
            }
          }
        }
      }
    }

    const entry = await postSalesEntry(
      tx, actor, type,
      { id: doc.id, docNo, date: h.date, currency, exchangeRate: rate, customerId: doc.customerId, customerName: h.customer?.name ?? null, depositAccountId: h.depositAccountId },
      built.lines, 1, data.closingOverride, tax, cogsLines,
    );
    await tx.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
    entryNo = entry.entryNo;
  }
  await writeAudit(tx, {
    companyId: actor.companyId,
    userId: actor.userId,
    action: `${type.toLowerCase()}.create`,
    entityType: "document",
    entityId: doc.id,
    summary: `Created ${DOC_LABEL[type].toLowerCase()} ${docNo}${h.customer ? ` for ${h.customer.name}` : ""}, total ${money(tax.total)}${entryNo ? ` (ledger entry ${entryNo})` : ""}`,
    newValue: await snapshot(tx, doc.id),
  });
  return { documentId: doc.id, docNo, entryNo, total: money(tax.total) };
}

async function withDocNoConflict<T>(docNo: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`Number ${docNo} is already in use.`);
    throw e;
  }
}

export async function createSalesDocument(actor: Actor, type: SalesFormType, input: SalesDocInput) {
  assertCan(actor, "sales.manage");
  const data = parse(input);
  return withDocNoConflict(data.docNo, () => withCompany(actor.companyId, (tx) => createSalesDocumentTx(tx, actor, type, data)));
}

export async function updateSalesDocument(actor: Actor, type: SalesFormType, id: string, input: SalesDocInput) {
  assertCan(actor, "sales.manage");
  const data = parse(input);
  return withDocNoConflict(data.docNo, () =>
    withCompany(actor.companyId, async (tx) => {
      const doc = await loadDocument(tx, actor, id, [type]);
      await guardBankLocked(tx, actor.companyId, doc, "edit");
      if (doc.status === "VOID") throw validation(`This ${DOC_LABEL[type].toLowerCase()} has been voided and can no longer be changed.`);
      if (type === "ESTIMATE" && doc.estimateStatus === "CLOSED") {
        throw validation("This estimate has been converted to an invoice and can no longer be changed.");
      }
      const apps = await tx.application.findMany({
        where: { companyId: actor.companyId, OR: [{ sourceDocumentId: id }, { targetDocumentId: id }] },
      });
      const applied = sum(apps.map((a) => a.amount));
      const h = await resolveHeader(tx, actor, type, data, doc.customerId);
      if (apps.length > 0 && h.customer?.id !== doc.customerId) {
        throw validation(`Payments or credits are applied to this ${DOC_LABEL[type].toLowerCase()}, so its customer cannot be changed.`);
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
      const oldLines = await tx.documentLine.findMany({ where: { documentId: id }, select: { itemId: true, taxCodeId: true } });
      const built = await buildLines(tx, actor.companyId, newCurrency, data.lines, new Set(oldLines.map((l) => l.itemId!).filter(Boolean)));
      const tax = await salesTax(tx, actor, data, h.date, newCurrency, built, new Set(oldLines.map((l) => l.taxCodeId!).filter(Boolean)));
      if (tax.total.lessThan(applied)) {
        throw validation(
          type === "INVOICE"
            ? `${money(applied)} has already been received against this invoice, so its total cannot be less than that.`
            : `${money(applied)} of this credit note has already been applied, so its total cannot be less than that.`,
        );
      }
      const before = await snapshot(tx, id);
      const posting = type !== "ESTIMATE";
      const reversal = posting
        ? await reverseEntry(tx, {
            actor,
            entryId: doc.currentJournalEntryId!,
            closingOverride: data.closingOverride,
            memo: `Reversal: ${DOC_LABEL[type].toLowerCase()} ${doc.docNo} edited`,
          })
        : null;
      const version = doc.version + 1;
      const docNo = data.docNo || doc.docNo;
      await tx.document.update({
        where: { id },
        data: {
          docNo,
          docDate: parseISODate(h.date),
          currency: newCurrency,
          exchangeRate: rate,
          customerId: h.customer?.id ?? null,
          dueDate: h.dueDate ? parseISODate(h.dueDate) : null,
          termsId: h.termsId,
          depositAccountId: h.depositAccountId,
          paymentMethod: type === "SALES_RECEIPT" ? data.paymentMethod : null,
          referenceNo: data.referenceNo,
          billingAddress: data.billingAddress,
          message: data.message,
          memo: data.memo,
          total: tax.total,
          ...taxColumns(tax.taxed),
          // Set together with the total, so balance <= total holds at every step.
          balance: type === "INVOICE" || type === "CREDIT_NOTE" ? tax.total.minus(applied) : 0,
          version,
        },
      });
      await writeLines(tx, actor.companyId, id, built.lines);
      let entryNo: number | null = null;
      if (posting) {
        await writeTaxLines(tx, {
          companyId: actor.companyId, documentId: id, date: h.date, side: "SALES", sign: type === "CREDIT_NOTE" ? -1 : 1,
          taxed: tax.taxed, lineAccountIds: built.lines.map((l) => l.accountId), accounts: tax.posting?.accounts,
        });

        await reverseInventoryMovementsForDocument(tx, actor.companyId, id, h.date);
        const cogsLines: PostingLine[] = [];
        for (const line of built.lines) {
          if (line.itemType === "INVENTORY") {
            const { assetAccountId, cogsAccountId } = await resolveInventoryAccounts(tx, actor.companyId, {
              assetAccountId: line.assetAccountId,
              cogsAccountId: line.cogsAccountId,
            });

            if (type === "CREDIT_NOTE") {
              const state = await getItemStockState(tx, actor.companyId, line.itemId);
              const restockUnitCost = state.averageCost.gt(0) ? state.averageCost : line.unitPrice;
              const restockTotalCost = line.quantity.times(restockUnitCost).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

              if (restockTotalCost.gt(0)) {
                if (rate.equals(1)) {
                  cogsLines.push(
                    { accountId: assetAccountId, debit: restockTotalCost, description: `Inventory restock: ${line.itemName}` },
                    { accountId: cogsAccountId, credit: restockTotalCost, description: `COGS reversal: ${line.itemName}` },
                  );
                } else {
                  cogsLines.push(
                    { accountId: assetAccountId, homeDebit: restockTotalCost, description: `Inventory restock: ${line.itemName}` },
                    { accountId: cogsAccountId, homeCredit: restockTotalCost, description: `COGS reversal: ${line.itemName}` },
                  );
                }
              }

              await recordIncomingMovement(tx, {
                companyId: actor.companyId,
                itemId: line.itemId,
                documentId: id,
                movementDate: h.date,
                movementType: "CUSTOMER_RETURN",
                quantity: line.quantity,
                unitCost: restockUnitCost,
              });
            } else if (type === "INVOICE" || type === "SALES_RECEIPT") {
              const out = await recordOutgoingMovement(tx, {
                companyId: actor.companyId,
                itemId: line.itemId,
                documentId: id,
                movementDate: h.date,
                movementType: "SALES_DISPATCH",
                quantity: line.quantity,
              });

              if (out.totalCost.gt(0)) {
                if (rate.equals(1)) {
                  cogsLines.push(
                    { accountId: cogsAccountId, debit: out.totalCost, description: `COGS: ${line.itemName}` },
                    { accountId: assetAccountId, credit: out.totalCost, description: `Inventory reduction: ${line.itemName}` },
                  );
                } else {
                  cogsLines.push(
                    { accountId: cogsAccountId, homeDebit: out.totalCost, description: `COGS: ${line.itemName}` },
                    { accountId: assetAccountId, homeCredit: out.totalCost, description: `Inventory reduction: ${line.itemName}` },
                  );
                }
              }
            }
          }
        }

        const entry = await postSalesEntry(
          tx, actor, type,
          { id, docNo, date: h.date, currency: newCurrency, exchangeRate: rate, customerId: h.customer?.id ?? null, customerName: h.customer?.name ?? null, depositAccountId: h.depositAccountId },
          built.lines, version, data.closingOverride, tax, cogsLines,
        );
        await tx.document.update({ where: { id }, data: { currentJournalEntryId: entry.id } });
        entryNo = entry.entryNo;
      }
      if (apps.length > 0) {
        // An application can never be dated before either of its documents.
        await tx.$executeRaw`
          UPDATE applications SET applied_date = GREATEST(applied_date, ${h.date}::date)
           WHERE company_id = ${actor.companyId}::uuid AND (source_document_id = ${id}::uuid OR target_document_id = ${id}::uuid)`;
      }
      await recomputeBalances(tx, actor.companyId, [id]);
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: `${type.toLowerCase()}.update`,
        entityType: "document",
        entityId: id,
        summary: `Edited ${DOC_LABEL[type].toLowerCase()} ${docNo}${reversal ? `: reversed by entry ${reversal.entryNo}, new entry ${entryNo}` : ""}`,
        oldValue: before,
        newValue: await snapshot(tx, id),
      });
      return { documentId: id, docNo, entryNo, version };
    }),
  );
}

/**
 * Void an invoice, sales receipt or credit note: post a reversing entry and
 * mark the document VOID. Payments or credits applied to a voided invoice
 * become unapplied credits again (as in QBO).
 */
export async function voidSalesDocument(actor: Actor, type: PostingType, id: string, closingOverride?: ClosingOverrideInput | null) {
  assertCan(actor, "sales.manage");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, [type]);
    await guardBankLocked(tx, actor.companyId, doc, "void");
    if (doc.status === "VOID") throw validation(`This ${DOC_LABEL[type].toLowerCase()} has already been voided.`);
    const apps = await tx.application.findMany({
      where: { companyId: actor.companyId, OR: [{ sourceDocumentId: id }, { targetDocumentId: id }] },
      include: { source: { select: { type: true, docNo: true } }, target: { select: { type: true, docNo: true } } },
    });
    if (apps.some((a) => a.target.type === "REFUND")) {
      throw validation("Part of this credit note has been refunded. Void the refund first.");
    }
    const counterparts = apps.map((a) => (a.sourceDocumentId === id ? a.targetDocumentId : a.sourceDocumentId));
    await tx.application.deleteMany({ where: { id: { in: apps.map((a) => a.id) } } });
    const reversal = await reverseEntry(tx, {
      actor,
      entryId: doc.currentJournalEntryId!,
      closingOverride,
      memo: `Reversal: ${DOC_LABEL[type].toLowerCase()} ${doc.docNo} voided`,
    });
    await reverseInventoryMovementsForDocument(tx, actor.companyId, id, toISODate(doc.docDate));
    await tx.document.update({ where: { id }, data: { status: "VOID", balance: 0, voidedAt: new Date(), voidedBy: actor.userId } });
    await recomputeBalances(tx, actor.companyId, counterparts);
    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: `${type.toLowerCase()}.void`,
      entityType: "document",
      entityId: id,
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

// ───────────────────────── Estimates ─────────────────────────

export async function setEstimateStatus(actor: Actor, id: string, status: "PENDING" | "ACCEPTED" | "REJECTED") {
  assertCan(actor, "sales.manage");
  if (!["PENDING", "ACCEPTED", "REJECTED"].includes(status)) throw validation("Unknown estimate status.");
  return withCompany(actor.companyId, async (tx) => {
    const doc = await loadDocument(tx, actor, id, ["ESTIMATE"]);
    if (doc.estimateStatus === "CLOSED") throw validation("This estimate has already been converted to an invoice.");
    if (doc.estimateStatus === status) return;
    await tx.document.update({ where: { id }, data: { estimateStatus: status } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "estimate.status", entityType: "document", entityId: id,
      summary: `Estimate ${doc.docNo} marked ${status.toLowerCase()}`,
      oldValue: { status: doc.estimateStatus }, newValue: { status },
    });
  });
}

/** Create an invoice from an estimate (same customer and lines) and close the estimate. */
export async function convertEstimateToInvoice(actor: Actor, estimateId: string, opts: { date: string }) {
  assertCan(actor, "sales.manage");
  return withCompany(actor.companyId, async (tx) => {
    const est = await loadDocument(tx, actor, estimateId, ["ESTIMATE"]);
    if (est.estimateStatus === "CLOSED") throw validation("This estimate has already been converted to an invoice.");
    if (est.estimateStatus === "REJECTED") throw validation("A rejected estimate cannot be converted. Mark it pending or accepted first.");
    const lines = await tx.documentLine.findMany({ where: { documentId: est.id }, orderBy: { lineNo: "asc" } });
    const invoice = await createSalesDocumentTx(
      tx,
      actor,
      "INVOICE",
      parse({
        customerId: est.customerId,
        date: opts.date,
        billingAddress: est.billingAddress,
        message: est.message,
        memo: est.memo ?? `From estimate ${est.docNo}`,
        priceMode: est.taxPriceMode,
        lines: lines.map((l) => ({
          itemId: l.itemId!,
          description: l.description ?? undefined,
          quantity: l.quantity.toFixed(),
          unitPrice: l.unitPrice.toFixed(),
          taxCodeId: l.taxCodeId,
        })),
      }),
      { convertedFromId: est.id },
    );
    await tx.document.update({ where: { id: est.id }, data: { estimateStatus: "CLOSED" } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "estimate.convert", entityType: "document", entityId: est.id,
      summary: `Converted estimate ${est.docNo} to invoice ${invoice.docNo}`,
      oldValue: { status: est.estimateStatus }, newValue: { status: "CLOSED", invoice: invoice.docNo },
    });
    return invoice;
  });
}

export { toISODate };
