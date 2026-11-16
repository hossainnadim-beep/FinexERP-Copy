import { Prisma, type Tx } from "@/lib/db";
import type { ISODate } from "@/ledger/dates";
import { currencyDecimals, Decimal, roundTo, ZERO } from "@/ledger/money";
import { TAX_ROLES } from "@/ledger/tax";

/**
 * Cash basis as a calculated view (CLAUDE.md A9, H; Phase 7 plan 2.2).
 *
 * Nothing is stored and nothing is posted. The cash-basis ledger is the
 * accrual ledger PLUS the balanced adjustment lines built here:
 *
 * 1. Invoice, bill, credit note, vendor credit — on the document date, the
 *    lines of its current journal entry that hit income/expense accounts
 *    (and its VAT/SD lines — decision Q1) are removed against AR/AP.
 * 2. Each application (payment or credit applied, or credit refunded) puts
 *    back `applied ÷ document total` of each of those lines on the applied
 *    date (H4: a partial payment is spread proportionally across the lines).
 * 3. Lines coded to other Balance Sheet accounts are left alone, so a
 *    residual AR/AP balance can appear (H5, as in QBO).
 * 4. A customer payment is "Unapplied Cash Payment Income" from the payment
 *    date until it is applied (or refunded); a bill payment is "Unapplied
 *    Cash Bill Payment Expense" until it is applied.
 *
 * Every adjustment is two-sided, so the cash-basis Trial Balance and Balance
 * Sheet balance by construction (C4).
 *
 * The proportion uses the amount APPLIED to the document, never the cash
 * that moved, and the document total is its AR/AP line. A payment that is
 * split between bank and withholding accounts (VDS/TDS) therefore needs no
 * special handling.
 *
 * Proportions are rounded cumulatively to the home currency's minor unit, so
 * a fully settled document is recognised for exactly 100%.
 *
 * QBO-UNVERIFIED: decisions Q1–Q5 in docs/phase-7-plan.md were taken by best
 * practice and have not been checked against a real QBO company.
 *
 * Known limits: amounts are home currency (foreign-currency documents are
 * Phase 8); two applications of the same credit to the same invoice are
 * stored as one row dated on the later application (Phase 3 behaviour).
 */

/** Report-only accounts (decision Q11). They are never in the Chart of Accounts and never posted to. */
export const UNAPPLIED_PAYMENT_INCOME = "unapplied-cash-payment-income";
export const UNAPPLIED_BILL_PAYMENT_EXPENSE = "unapplied-cash-bill-payment-expense";
export const VIRTUAL_ACCOUNTS = [
  { id: UNAPPLIED_PAYMENT_INCOME, name: "Unapplied Cash Payment Income", typeCode: "INCOME", typeName: "Income", accountClass: "INCOME" as const, normalSide: "CREDIT" as const },
  { id: UNAPPLIED_BILL_PAYMENT_EXPENSE, name: "Unapplied Cash Bill Payment Expense", typeCode: "EXPENSE", typeName: "Expenses", accountClass: "EXPENSE" as const, normalSide: "DEBIT" as const },
];
export const isVirtualAccount = (id: string) => VIRTUAL_ACCOUNTS.some((v) => v.id === id);

export interface CashAdjustment {
  accountId: string;
  date: ISODate;
  /** Debit-positive, home currency. */
  amount: Decimal;
  documentId: string;
  documentType: string;
  docNo: string;
  description: string;
}

const OPEN_ITEM_TYPES = ["INVOICE", "CREDIT_NOTE", "BILL", "VENDOR_CREDIT"];
const SETTLEMENT_TYPES = ["PAYMENT", "BILL_PAYMENT"];
const CONTROL_TYPES = ["ACCOUNTS_RECEIVABLE", "ACCOUNTS_PAYABLE"];
const LABEL: Record<string, string> = {
  INVOICE: "Invoice", CREDIT_NOTE: "Credit note", BILL: "Bill", VENDOR_CREDIT: "Vendor credit", PAYMENT: "Payment", BILL_PAYMENT: "Bill payment",
};

interface DocLine { accountId: string; amount: Decimal; control: boolean; deferrable: boolean }
interface Doc { id: string; type: string; docNo: string; date: ISODate; lines: DocLine[] }
interface Applied { date: ISODate; amount: Decimal }

const cache = new WeakMap<object, Map<string, Promise<CashAdjustment[]>>>();

/** All cash-basis adjustment lines of a company (every date). Calculated once per transaction. */
export function cashAdjustments(tx: Tx, companyId: string): Promise<CashAdjustment[]> {
  let perTx = cache.get(tx);
  if (!perTx) cache.set(tx, (perTx = new Map()));
  let result = perTx.get(companyId);
  if (!result) perTx.set(companyId, (result = build(tx, companyId)));
  return result;
}

async function build(tx: Tx, companyId: string): Promise<CashAdjustment[]> {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { homeCurrency: true } });
  const dp = currencyDecimals(company.homeCurrency);

  const rows = await tx.$queryRaw<
    { id: string; type: string; doc_no: string; entry_date: string; account_id: string; class: string; type_code: string; role: string | null; amount: string }[]
  >(Prisma.sql`
    SELECT d.id, d.type::text AS type, d.doc_no, l.entry_date::text AS entry_date, l.account_id,
           t.class::text AS class, a.account_type_code AS type_code, a.system_role AS role,
           (l.home_debit - l.home_credit)::text AS amount
      FROM documents d
      JOIN journal_lines l ON l.journal_entry_id = d.current_journal_entry_id AND l.company_id = d.company_id
      JOIN accounts a ON a.id = l.account_id
      JOIN account_types t ON t.code = a.account_type_code
     WHERE d.company_id = ${companyId}::uuid
       AND d.status::text = 'POSTED'
       AND d.type::text = ANY(${[...OPEN_ITEM_TYPES, ...SETTLEMENT_TYPES]}::text[])
     ORDER BY d.doc_date, d.id, l.line_no`);
  const docs = new Map<string, Doc>();
  for (const r of rows) {
    let doc = docs.get(r.id);
    if (!doc) docs.set(r.id, (doc = { id: r.id, type: r.type, docNo: r.doc_no, date: r.entry_date, lines: [] }));
    const control = CONTROL_TYPES.includes(r.type_code);
    doc.lines.push({
      accountId: r.account_id,
      amount: new Decimal(r.amount),
      control,
      // Income, expense and the document's own VAT/SD lines follow the settlement; other Balance Sheet lines stay (H5).
      deferrable: !control && (r.class === "INCOME" || r.class === "EXPENSE" || (r.role !== null && TAX_ROLES.includes(r.role))),
    });
  }

  const apps = await tx.$queryRaw<{ source_id: string; target_id: string; amount: string; applied_date: string }[]>(Prisma.sql`
    SELECT source_document_id AS source_id, target_document_id AS target_id, amount::text AS amount, applied_date::text AS applied_date
      FROM applications
     WHERE company_id = ${companyId}::uuid
     ORDER BY applied_date, created_at, id`);
  const bySource = new Map<string, Applied[]>();
  const byTarget = new Map<string, Applied[]>();
  const add = (m: Map<string, Applied[]>, key: string, a: Applied) => m.set(key, [...(m.get(key) ?? []), a]);
  for (const a of apps) {
    const applied = { date: a.applied_date, amount: new Decimal(a.amount) };
    add(bySource, a.source_id, applied);
    add(byTarget, a.target_id, applied);
  }

  const out: CashAdjustment[] = [];
  for (const doc of docs.values()) {
    const controlLines = doc.lines.filter((l) => l.control);
    if (controlLines.length === 0) continue;
    const controlAccount = controlLines[0].accountId;
    const controlNet = controlLines.reduce((s, l) => s.plus(l.amount), ZERO); // debit-positive
    const total = controlNet.abs();
    if (total.isZero()) continue;
    const label = `${LABEL[doc.type]} ${doc.docNo}`;
    const push = (accountId: string, date: ISODate, amount: Decimal, description: string) => {
      if (!amount.isZero()) out.push({ accountId, date, amount, documentId: doc.id, documentType: doc.type, docNo: doc.docNo, description });
    };

    if (OPEN_ITEM_TYPES.includes(doc.type)) {
      // Settled by: applications TO an invoice or bill; applications FROM a credit note or vendor credit.
      const settled = (doc.type === "INVOICE" || doc.type === "BILL" ? byTarget : bySource).get(doc.id) ?? [];
      for (const line of doc.lines) {
        if (!line.deferrable || line.amount.isZero()) continue;
        push(line.accountId, doc.date, line.amount.negated(), `Cash basis: ${label} not yet settled`);
        push(controlAccount, doc.date, line.amount, `Cash basis: ${label} not yet settled`);
        let cumulative = ZERO;
        let recognised = ZERO;
        for (const s of settled) {
          cumulative = Decimal.min(cumulative.plus(s.amount), total);
          const upTo = roundTo(line.amount.times(cumulative).dividedBy(total), dp);
          const step = upTo.minus(recognised);
          recognised = upTo;
          push(line.accountId, s.date, step, `Cash basis: ${label} settled`);
          push(controlAccount, s.date, step.negated(), `Cash basis: ${label} settled`);
        }
      }
    } else {
      // A payment is unapplied income / expense from its date until it is applied or refunded.
      const virtual = doc.type === "PAYMENT" ? UNAPPLIED_PAYMENT_INCOME : UNAPPLIED_BILL_PAYMENT_EXPENSE;
      push(controlAccount, doc.date, controlNet.negated(), `Cash basis: ${label} not yet applied`);
      push(virtual, doc.date, controlNet, `Cash basis: ${label} not yet applied`);
      const sign = controlNet.isNegative() ? -1 : 1;
      let cumulative = ZERO;
      for (const s of bySource.get(doc.id) ?? []) {
        const next = Decimal.min(cumulative.plus(s.amount), total);
        const step = next.minus(cumulative).times(sign);
        cumulative = next;
        push(controlAccount, s.date, step, `Cash basis: ${label} applied`);
        push(virtual, s.date, step.negated(), `Cash basis: ${label} applied`);
      }
    }
  }
  return out;
}
