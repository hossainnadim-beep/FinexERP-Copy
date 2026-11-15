import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { setClosingDate } from "@/ledger/closing";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { Decimal } from "@/ledger/money";
import { createAccount } from "@/modules/accounts/service";
import { commitImport } from "@/modules/banking/import/importer";
import type { CsvMapping } from "@/modules/banking/import/types";
import { allocateSplit, conditionMatches, findRule, ruleMatches, type RuleShape, type TxnShape } from "@/modules/banking/rule-engine";
import { applyRules, createRule, deleteRule, getRule, listRules, updateRule, type RuleInput } from "@/modules/banking/rules";
import { listBankTransactions } from "@/modules/banking/transactions";
import { createVendor } from "@/modules/purchases/vendors";
import { accountIds, entryLines, expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

const txn = (over: Partial<TxnShape> = {}): TxnShape => ({ accountId: "a1", description: "BKASH CASH OUT  Dhaka", reference: "TT42", amount: new Decimal("-500"), ...over });
const rule = (over: Partial<RuleShape> = {}): RuleShape => ({
  id: "r1", name: "r", priority: 1, isActive: true, direction: "ANY", accountId: null, matchAll: true, action: "EXPENSE",
  conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "bkash" }], ...over,
});

describe("rule engine", () => {
  it("text conditions are case- and space-insensitive", () => {
    expect(conditionMatches({ field: "DESCRIPTION", op: "CONTAINS", value: "cash  out" }, txn())).toBe(true);
    expect(conditionMatches({ field: "DESCRIPTION", op: "STARTS_WITH", value: "bkash" }, txn())).toBe(true);
    expect(conditionMatches({ field: "DESCRIPTION", op: "ENDS_WITH", value: "DHAKA" }, txn())).toBe(true);
    expect(conditionMatches({ field: "DESCRIPTION", op: "EQUALS", value: "bkash" }, txn())).toBe(false);
    expect(conditionMatches({ field: "DESCRIPTION", op: "NOT_CONTAINS", value: "nagad" }, txn())).toBe(true);
    expect(conditionMatches({ field: "REFERENCE", op: "EQUALS", value: "tt42" }, txn())).toBe(true);
    expect(conditionMatches({ field: "REFERENCE", op: "CONTAINS", value: "x" }, txn({ reference: null }))).toBe(false);
  });
  it("amount conditions use the size of the amount, whichever way it moves", () => {
    expect(conditionMatches({ field: "AMOUNT", op: "EQUALS", value: "500" }, txn())).toBe(true);
    expect(conditionMatches({ field: "AMOUNT", op: "GT", value: "499.99" }, txn())).toBe(true);
    expect(conditionMatches({ field: "AMOUNT", op: "LT", value: "500" }, txn())).toBe(false);
    expect(conditionMatches({ field: "AMOUNT", op: "BETWEEN", value: "1,000", value2: "100" }, txn())).toBe(true);
    expect(conditionMatches({ field: "AMOUNT", op: "GT", value: "abc" }, txn())).toBe(false);
  });
  it("direction, account scope, all / any and inactive rules", () => {
    expect(ruleMatches(rule({ direction: "MONEY_IN" }), txn())).toBe(false);
    expect(ruleMatches(rule({ direction: "MONEY_OUT" }), txn())).toBe(true);
    expect(ruleMatches(rule({ accountId: "other" }), txn())).toBe(false);
    expect(ruleMatches(rule({ isActive: false }), txn())).toBe(false);
    expect(ruleMatches(rule({ conditions: [] }), txn())).toBe(false);
    const two = [{ field: "DESCRIPTION" as const, op: "CONTAINS" as const, value: "bkash" }, { field: "AMOUNT" as const, op: "GT" as const, value: "900" }];
    expect(ruleMatches(rule({ conditions: two, matchAll: true }), txn())).toBe(false);
    expect(ruleMatches(rule({ conditions: two, matchAll: false }), txn())).toBe(true);
  });
  it("the first rule by priority wins", () => {
    const a = rule({ id: "a", name: "a", priority: 5 });
    const b = rule({ id: "b", name: "b", priority: 2 });
    expect(findRule([a, b], txn())?.id).toBe("b");
    expect(findRule([rule({ direction: "MONEY_IN" })], txn())).toBeNull();
  });
  it("a split always adds up to the bank amount, with the remainder on the last line", () => {
    const parts = allocateSplit(new Decimal("100.00"), [new Decimal("33.3333"), new Decimal("33.3333"), new Decimal("33.3334")]);
    expect(parts.map((p) => p.toFixed(2))).toEqual(["33.33", "33.33", "33.34"]);
    expect(parts.reduce((a, p) => a.plus(p), new Decimal(0)).toFixed(2)).toBe("100.00");
    expect(allocateSplit(new Decimal("0.05"), [new Decimal(50), new Decimal(50)]).map((p) => p.toFixed(2))).toEqual(["0.03", "0.02"]);
    expect(allocateSplit(new Decimal("10"), [new Decimal(100)]).map((p) => p.toFixed(2))).toEqual(["10.00"]);
  });
});

const MAPPING: CsvMapping = {
  hasHeader: true, skipRows: 0, dateCol: 0, dateFormat: "DD/MM/YYYY", descriptionCols: [1], referenceCol: null,
  amountMode: "SIGNED", amountCol: 2, moneyInCol: null, moneyOutCol: null, balanceCol: null, invertSign: false,
};
const enc = (s: string) => new TextEncoder().encode(s);

interface Ctx { actor: Actor; companyId: string; acc: Record<string, string>; card: string; vendor: string }
async function setup(): Promise<Ctx> {
  const c = await makeCompany();
  const acc = await accountIds(c.company.id);
  return {
    actor: c.actor, companyId: c.company.id, acc,
    card: (await createAccount(c.actor, { code: "2050", name: "Company Visa", detailTypeCode: "CREDIT_CARD" })).id,
    vendor: (await createVendor(c.actor, { name: "Grameenphone" })).id,
  };
}
const csv = (c: Ctx, rows: string, accountId = c.acc["1100"]) =>
  commitImport(c.actor, { accountId, fileName: "f.csv", bytes: enc(`Date,Description,Amount\n${rows}`), mapping: MAPPING });

const feeRule = (c: Ctx, over: Partial<RuleInput> = {}): RuleInput => ({
  name: "Bank fees", direction: "MONEY_OUT", conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "service charge" }],
  action: "EXPENSE", lines: [{ accountId: c.acc["6240"], percent: "100" }], ...over,
});

describe("bank rule service", () => {
  let c: Ctx;
  beforeAll(async () => { c = await setup(); });

  it("validates the rule", async () => {
    await expectAppError(createRule(c.actor, feeRule(c, { lines: [{ accountId: c.acc["6240"], percent: "60" }, { accountId: c.acc["6900"], percent: "30" }] })), "VALIDATION", "add up to 90, not 100");
    await expectAppError(createRule(c.actor, feeRule(c, { lines: [] })), "VALIDATION", "category line");
    await expectAppError(createRule(c.actor, feeRule(c, { conditions: [] })), "VALIDATION", "at least one condition");
    await expectAppError(createRule(c.actor, feeRule(c, { direction: "MONEY_IN" })), "VALIDATION", "going out");
    await expectAppError(createRule(c.actor, feeRule(c, { action: "DEPOSIT" })), "VALIDATION", "coming in");
    await expectAppError(createRule(c.actor, feeRule(c, { lines: [{ accountId: c.acc["1200"], percent: "100" }] })), "VALIDATION", "Receivable or Payable");
    await expectAppError(createRule(c.actor, feeRule(c, { lines: [{ accountId: c.acc["1190"], percent: "100" }] })), "VALIDATION", "Undeposited Funds");
    await expectAppError(createRule(c.actor, feeRule(c, { conditions: [{ field: "AMOUNT", op: "CONTAINS", value: "5" }] })), "VALIDATION", "Amount conditions");
    await expectAppError(createRule(c.actor, feeRule(c, { conditions: [{ field: "DESCRIPTION", op: "GT", value: "5" }] })), "VALIDATION", "Text conditions");
    await expectAppError(createRule(c.actor, { name: "T", direction: "ANY", action: "TRANSFER", conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "x" }] }), "VALIDATION", "other account");
    await expectAppError(createRule(c.actor, { name: "T", direction: "ANY", action: "TRANSFER", accountId: c.acc["1100"], transferAccountId: c.acc["1100"], conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "x" }] }), "VALIDATION", "must differ");
    await expectAppError(createRule(c.actor, feeRule(c, { accountId: c.acc["4000"] })), "VALIDATION", "not a bank or credit card");
  });

  it("only accountants and admins write rules; names are unique; rules are listed by priority", async () => {
    const standard = await makeMember(c.actor, "STANDARD");
    await expectAppError(createRule(standard, feeRule(c)), "FORBIDDEN");
    const a = await createRule(c.actor, feeRule(c));
    await expectAppError(createRule(c.actor, feeRule(c)), "CONFLICT", "already exists");
    const b = await createRule(c.actor, feeRule(c, { name: "Phone", conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "gp topup" }], vendorId: c.vendor }));
    const list = await listRules(c.actor);
    expect(list.map((r) => [r.name, r.priority])).toEqual([["Bank fees", 1], ["Phone", 2]]);
    const full = await getRule(c.actor, b.id);
    expect(full).toMatchObject({ vendorId: c.vendor, lines: [{ accountId: c.acc["6240"], percent: "100" }] });
    await updateRule(c.actor, a.id, feeRule(c, { name: "Bank fees", autoAdd: true }));
    expect((await getRule(c.actor, a.id)).autoAdd).toBe(true);
    // unused rules can be deleted, used rules are only switched off
    expect(await deleteRule(c.actor, b.id)).toEqual({ deleted: true });
  });
});

describe("applying rules to imported lines", () => {
  let c: Ctx;
  beforeAll(async () => { c = await setup(); });

  it("a suggest-only rule marks the line and creates nothing", async () => {
    const r = await createRule(c.actor, feeRule(c));
    const entries = await ownerDb.journalEntry.count({ where: { companyId: c.companyId } });
    await csv(c, "01/07/2026,SERVICE CHARGE JULY,-25.50\n02/07/2026,Something else,-10");
    const feed = await listBankTransactions(c.actor, c.acc["1100"], "review");
    const fee = feed.rows.find((x) => x.description === "SERVICE CHARGE JULY")!;
    expect(fee.suggestedRule).toMatchObject({ id: r.id, action: "EXPENSE", autoAdd: false, lines: [{ accountId: c.acc["6240"], amount: "25.50" }] });
    expect(feed.rows.find((x) => x.description === "Something else")!.suggestedRule).toBeNull();
    expect(await ownerDb.journalEntry.count({ where: { companyId: c.companyId } })).toBe(entries);
  });

  it("an auto-add rule creates the expense on import, split by percentage, and records the rule", async () => {
    const r = await createRule(c.actor, feeRule(c, {
      name: "Rent split", autoAdd: true, vendorId: c.vendor, conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "gp postpaid" }],
      lines: [{ accountId: c.acc["6140"], percent: "70" }, { accountId: c.acc["6900"], percent: "30", description: "personal" }],
    }));
    const res = await csv(c, "05/07/2026,GP POSTPAID 017,-1001");
    expect(res.rules).toMatchObject({ added: 1, suggested: 1, failed: [] });
    const t = await ownerDb.bankTransaction.findFirstOrThrow({ where: { companyId: c.companyId, description: "GP POSTPAID 017" } });
    expect(t).toMatchObject({ status: "ADDED", appliedRuleId: r.id });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: t.matchedDocumentId! } });
    expect(doc.type).toBe("EXPENSE");
    expect(doc.vendorId).toBe(c.vendor);
    expect(await entryLines(doc.currentJournalEntryId!)).toEqual([["6140", "700.70", "0.00"], ["6900", "300.30", "0.00"], ["1100", "0.00", "1001.00"]]);
    expect((await verifyAccountingEquation(c.companyId, "2026-12-31")).ok).toBe(true);
    // a used rule cannot be deleted, only switched off
    expect(await deleteRule(c.actor, r.id)).toEqual({ deleted: false });
    expect((await getRule(c.actor, r.id)).isActive).toBe(false);
  });

  it("auto-add for a transfer and a deposit; rules are scoped by direction and account", async () => {
    await createRule(c.actor, { name: "Visa payment", direction: "MONEY_OUT", accountId: c.acc["1100"], action: "TRANSFER", transferAccountId: c.card, autoAdd: true, conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "visa" }] });
    await createRule(c.actor, { name: "Interest", direction: "MONEY_IN", action: "DEPOSIT", autoAdd: true, conditions: [{ field: "DESCRIPTION", op: "STARTS_WITH", value: "interest" }], lines: [{ accountId: c.acc["7000"], percent: "100" }] });
    await csv(c, "10/07/2026,VISA CARD PAYMENT,-800\n11/07/2026,Interest credit,42.10\n12/07/2026,Visa refund,60");
    const done = await listBankTransactions(c.actor, c.acc["1100"], "done");
    const labels = Object.fromEntries(done.rows.map((r) => [r.description, r.document?.label.split(" ")[0]]));
    expect(labels["VISA CARD PAYMENT"]).toBe("Transfer");
    expect(labels["Interest credit"]).toBe("Bank");
    const review = await listBankTransactions(c.actor, c.acc["1100"], "review");
    expect(review.rows.map((r) => r.description)).toContain("Visa refund"); // money IN: the visa rule is MONEY_OUT only
    expect((await verifyAccountingEquation(c.companyId, "2026-12-31")).ok).toBe(true);
  });

  it("a line that cannot be auto-added stays in review with the rule suggested, and the rest of the import succeeds", async () => {
    await createRule(c.actor, feeRule(c, { name: "Closed month fee", autoAdd: true, conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "late fee" }] }));
    await setClosingDate(c.actor, { closingDate: "2026-07-31", password: "closing-pass-123" });
    const res = await csv(c, "15/07/2026,LATE FEE,-30\n16/08/2026,Normal line,-5\n17/08/2026,LATE FEE AUG,-30");
    expect(res.imported).toBe(3);
    expect(res.rules.added).toBe(1); // August is open
    expect(res.rules.failed).toHaveLength(1);
    expect(res.rules.failed[0].reason).toContain("closed");
    const review = await listBankTransactions(c.actor, c.acc["1100"], "review");
    const stuck = review.rows.find((r) => r.description === "LATE FEE")!;
    expect(stuck.suggestedRule?.name).toBe("Closed month fee");
  });

  it("applyRules re-runs on lines already in review (e.g. after a new rule)", async () => {
    await csv(c, "20/08/2026,NEW VENDOR PAYMENT,-99");
    await createRule(c.actor, feeRule(c, { name: "New vendor", autoAdd: true, conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "new vendor" }] }));
    const r = await applyRules(c.actor, c.acc["1100"]);
    expect(r.added).toBe(1);
    const viewer = await makeMember(c.actor, "VIEW_ONLY");
    await expectAppError(applyRules(viewer), "FORBIDDEN");
  });
});
