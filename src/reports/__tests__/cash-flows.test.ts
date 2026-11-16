import { beforeAll, describe, expect, it } from "vitest";
import { createAccount } from "@/modules/accounts/service";
import { createJournal } from "@/modules/journals/service";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { receivePayment } from "@/modules/sales/payments";
import type { StatementRow } from "@/reports/engine/presentation";
import { getCashFlows } from "@/reports/ifrs/cash-flows";
import { getFinancialPosition } from "@/reports/ifrs/financial-position";
import { accountIds, expectAppError, makeCompany, ownerDb } from "../../../tests/helpers/fixtures";

/**
 * Statement of Cash Flows — IAS 7 (CLAUDE.md G5), fiscal year 1 July – 30 June.
 *
 *   FY 2025-26  Share capital 1,000,000 and a long-term loan 500,000 received
 *               Office equipment bought for 200,000
 *               Cash sales 300,000, returns 10,000, cost of sales 100,000, rent 120,000, salaries 30,000, advertising 8,000
 *               Interest received 5,000, interest paid 2,000, dividends paid 10,000
 *               Non-cash: depreciation 20,000, income tax accrued 5,000, land revalued 50,000 through OCI
 *               → operating 30,000; investing −195,000; financing 1,490,000; closing cash 1,325,000
 *   FY 2026-27  Cash sales 50,000; last year's income tax 5,000 paid
 */
describe("Statement of Cash Flows", () => {
  let c: Awaited<ReturnType<typeof makeCompany>>;
  const byKey = (rows: StatementRow[]) => Object.fromEntries(rows.filter((r) => r.kind !== "heading").map((r) => [r.key, r.amounts]));
  const FY1 = { from: "2025-07-01", to: "2026-06-30" };
  const FY2 = { from: "2026-07-01", to: "2027-06-30" };

  beforeAll(async () => {
    c = await makeCompany();
    await createAccount(c.actor, { code: "7900", name: "Revaluation Surplus (OCI)", detailTypeCode: "OCI_NOT_RECLASSIFIABLE" });
    const acc = await accountIds(c.company.id);
    const post = (date: string, dr: string, cr: string, amount: string) =>
      createJournal(c.actor, { date, memo: "Test", lines: [{ accountId: acc[dr], debit: amount }, { accountId: acc[cr], credit: amount }] });
    await post("2025-07-01", "1100", "3000", "1000000");
    await post("2025-07-15", "1100", "2600", "500000");
    await post("2025-08-01", "1540", "1100", "200000");
    await post("2025-12-10", "1100", "4000", "300000");
    await post("2025-12-12", "4900", "1100", "10000");
    await post("2025-12-15", "5000", "1100", "100000");
    await post("2026-01-05", "6100", "1100", "120000");
    await post("2026-02-01", "6000", "1100", "30000");
    await post("2026-03-01", "6400", "1100", "8000");
    await post("2026-03-31", "1100", "7000", "5000");
    await post("2026-06-30", "8000", "1100", "2000");
    await post("2026-06-30", "6300", "1590", "20000");
    await post("2026-06-30", "8900", "2300", "5000");
    await post("2026-06-30", "1500", "7900", "50000");
    await post("2026-06-30", "3300", "1100", "10000");
    await post("2026-08-01", "1100", "4000", "50000");
    await post("2026-09-15", "2300", "1100", "5000");
    // Moving money between cash accounts is not a cash flow.
    await post("2026-10-01", "1000", "1100", "7000");
  });

  it("indirect method: profit before tax reconciled to operating cash; three classes add up to the change in cash", async () => {
    const cf = await getCashFlows(c.actor, { ...FY1, compare: "NONE" });
    expect(cf).toMatchObject({ basis: "ACCRUAL", method: "INDIRECT", columns: [FY1] });
    const r = byKey(cf.rows);
    expect(r.profitBeforeTax).toEqual(["15000.00"]);
    expect(r["adj:depreciation"]).toEqual(["20000.00"]);
    expect(r["adj:INTEREST_RECEIVED"]).toEqual(["-5000.00"]); // shown under investing (policy default)
    expect(r["adj:INTEREST_PAID"]).toEqual(["2000.00"]); // shown on its own line below
    // The revaluation is non-cash: the asset movement and the OCI item cancel.
    expect(r["adj:noncash:PPE"]).toEqual(["-50000.00"]);
    expect(r["adj:oci"]).toEqual(["50000.00"]);
    expect(r.cashGeneratedFromOperations).toEqual(["32000.00"]);
    expect(r["op:INTEREST_PAID"]).toEqual(["-2000.00"]);
    expect(r["op:INCOME_TAX"]).toBeUndefined(); // accrued, not paid
    expect(r.netOperating).toEqual(["30000.00"]);

    expect(r["INVESTING:PPE:out"]).toEqual(["-200000.00"]);
    expect(r["INVESTING:INTEREST_RECEIVED"]).toEqual(["5000.00"]);
    expect(r.netInvesting).toEqual(["-195000.00"]);
    expect(r["FINANCING:SHARE_CAPITAL:in"]).toEqual(["1000000.00"]);
    expect(r["FINANCING:BORROWINGS:in"]).toEqual(["500000.00"]);
    expect(r["FINANCING:DIVIDENDS_PAID"]).toEqual(["-10000.00"]);
    expect(r.netFinancing).toEqual(["1490000.00"]);

    expect(r.netChange).toEqual(["1325000.00"]);
    expect(r.openingCash).toEqual(["0.00"]);
    expect(r.closingCash).toEqual(["1325000.00"]);
    expect(cf.rows.find((x) => x.key === "INVESTING:PPE:out")!.label).toBe("Purchase of property, plant and equipment");
    expect(cf.rows.find((x) => x.key === "FINANCING:BORROWINGS:in")!.label).toBe("Proceeds from borrowings");
  });

  it("closing cash = cash in the Statement of Financial Position; opening cash = last period's closing cash (G)", async () => {
    const cf = await getCashFlows(c.actor, FY2);
    expect(cf.columns).toEqual([FY2, FY1]);
    expect(cf.openingCash).toEqual(["1325000.00", "0.00"]);
    expect(cf.closingCash).toEqual(["1370000.00", "1325000.00"]);
    const r = byKey(cf.rows);
    expect(r["op:INCOME_TAX"]).toEqual(["-5000.00", "0.00"]); // last year's tax, paid this year
    expect(r.netOperating).toEqual(["45000.00", "30000.00"]);
    expect(r.netInvesting).toEqual(["0.00", "-195000.00"]);
    const sfp = await getFinancialPosition(c.actor, { asOf: "2027-06-30" });
    const cash = sfp.rows.find((x) => x.key === "ca:CASH_AND_CASH_EQUIVALENTS")!;
    expect(cash.amounts).toEqual(cf.closingCash);
  });

  it("direct method gives the same three totals", async () => {
    const direct = await getCashFlows(c.actor, { ...FY1, compare: "NONE", method: "DIRECT" });
    const r = byKey(direct.rows);
    expect(r.receiptsFromCustomers).toEqual(["290000.00"]); // sales less returns
    expect(r.paymentsToSuppliersAndEmployees).toEqual(["-258000.00"]);
    expect(r.cashGeneratedFromOperations).toEqual(["32000.00"]);
    expect(r["op:INTEREST_PAID"]).toEqual(["-2000.00"]);
    expect(r.profitBeforeTax).toBeUndefined();
    const indirect = await getCashFlows(c.actor, { ...FY1, compare: "NONE" });
    for (const k of ["netOperating", "netInvesting", "netFinancing", "netChange", "closingCash"] as const) expect(direct[k]).toEqual(indirect[k]);
  });

  it("interest and dividend classification follows the company policy (G5)", async () => {
    await ownerDb.company.update({ where: { id: c.company.id }, data: { interestPaidClass: "FINANCING", interestReceivedClass: "OPERATING", dividendsPaidClass: "OPERATING" } });
    try {
      const r = byKey((await getCashFlows(c.actor, { ...FY1, compare: "NONE" })).rows);
      expect(r["FINANCING:INTEREST_PAID"]).toEqual(["-2000.00"]);
      expect(r["op:INTEREST_RECEIVED"]).toEqual(["5000.00"]);
      expect(r["op:DIVIDENDS_PAID"]).toEqual(["-10000.00"]);
      expect(r.netOperating).toEqual(["27000.00"]); // 30,000 + 2,000 + 5,000 − 10,000
      expect(r.netInvesting).toEqual(["-200000.00"]);
      expect(r.netFinancing).toEqual(["1498000.00"]);
      expect(r.netChange).toEqual(["1325000.00"]); // the total never changes
    } finally {
      await ownerDb.company.update({ where: { id: c.company.id }, data: { interestPaidClass: "OPERATING", interestReceivedClass: "INVESTING", dividendsPaidClass: "FINANCING" } });
    }
  });

  it("credit sales: profit is not cash until the customer pays (working capital)", async () => {
    const s = await makeCompany();
    const acc = await accountIds(s.company.id);
    const customer = (await createCustomer(s.actor, { name: "Karim Stores" })).id;
    const item = (await createItem(s.actor, { type: "SERVICE", name: "Consulting", salesPrice: "5000", incomeAccountId: acc["4100"] })).id;
    const inv = await createSalesDocument(s.actor, "INVOICE", { customerId: customer, date: "2026-07-10", lines: [{ itemId: item, quantity: "2", unitPrice: "5000" }] });
    const july = { from: "2026-07-01", to: "2026-07-31" };
    let r = byKey((await getCashFlows(s.actor, { ...july, compare: "NONE" })).rows);
    expect(r.profitBeforeTax).toEqual(["10000.00"]);
    expect(r["wc:TRADE_AND_OTHER_RECEIVABLES"]).toEqual(["-10000.00"]);
    expect(r.netOperating).toEqual(["0.00"]);
    expect(r.closingCash).toEqual(["0.00"]);

    await receivePayment(s.actor, { customerId: customer, date: "2026-08-05", amount: "4000", depositAccountId: acc["1100"], applications: [{ invoiceId: inv.documentId, amount: "4000" }] });
    const august = { from: "2026-08-01", to: "2026-08-31" };
    r = byKey((await getCashFlows(s.actor, { ...august, compare: "NONE" })).rows);
    expect(r.profitBeforeTax).toEqual(["0.00"]);
    expect(r["wc:TRADE_AND_OTHER_RECEIVABLES"]).toEqual(["4000.00"]);
    expect(r.netOperating).toEqual(["4000.00"]);
    const direct = byKey((await getCashFlows(s.actor, { ...august, compare: "NONE", method: "DIRECT" })).rows);
    expect(direct.receiptsFromCustomers).toEqual(["4000.00"]);
    expect(direct.closingCash).toEqual(["4000.00"]);
  });

  it("validates dates and keeps companies apart (J2)", async () => {
    await expectAppError(getCashFlows(c.actor, { from: "2026-07-01", to: "2026-06-30" }), "VALIDATION");
    const other = await makeCompany();
    expect((await getCashFlows(other.actor, FY1)).closingCash).toEqual(["0.00", "0.00"]);
  });
});
