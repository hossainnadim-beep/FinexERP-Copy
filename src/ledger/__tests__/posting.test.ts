import { beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@/lib/db";
import type { Actor } from "@/lib/rbac";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { postTransaction } from "@/ledger/postTransaction";
import { reverseEntry } from "@/ledger/reverseEntry";
import { setAccountActive, updateAccount } from "@/modules/accounts/service";
import { listAuditLog } from "@/modules/audit/service";
import { createJournal, getJournal, listJournals, updateJournal, voidJournal } from "@/modules/journals/service";
import { getTrialBalance } from "@/reports/trial-balance";
import { accountIds, entryLines, expectAppError, makeCompany, makeMember, ownerDb } from "../../../tests/helpers/fixtures";

/**
 * Posting tests for the manual journal (CLAUDE.md section K): exact accounts
 * debited and credited, the entry balances, the accounting equation holds,
 * and edit / void / closed-period / multi-currency cases.
 * Codes: 1100 Bank, 3000 Share Capital, 4000 Sales, 6100 Rent, 6110 Utilities,
 * 1200 Accounts Receivable, 2000 Accounts Payable, 8200 Rounding Differences.
 */

type Ctx = Awaited<ReturnType<typeof makeCompany>>;
const TODAY = "2026-11-15";

async function expectBooksInBalance(actor: Actor) {
  const check = await verifyAccountingEquation(actor.companyId, "9999-12-31");
  expect(check.ok, JSON.stringify(check)).toBe(true);
  expect(check.equationDifference).toBe("0.00");
  expect(check.trialBalanceDifference).toBe("0.00");
  const tb = await getTrialBalance(actor, "9999-12-31");
  expect(tb.totalDebit).toBe(tb.totalCredit);
  return { check, tb };
}

describe("manual journal posting", () => {
  let c: Ctx;
  let acc: Record<string, string>;
  beforeAll(async () => {
    c = await makeCompany();
    acc = await accountIds(c.company.id);
  });

  it("posts exactly the accounts entered: Dr Bank, Cr Share Capital — and nothing else", async () => {
    const j = await createJournal(c.actor, {
      date: "2026-07-01",
      memo: "Capital introduced",
      lines: [
        { accountId: acc["1100"], debit: "500000.00" },
        { accountId: acc["3000"], credit: "500000.00" },
      ],
    });
    expect(await entryLines(j.entryId)).toEqual([
      ["1100", "500000.00", "0.00"],
      ["3000", "0.00", "500000.00"],
    ]);
    const { check, tb } = await expectBooksInBalance(c.actor);
    expect(check).toMatchObject({ assets: "500000.00", liabilities: "0.00", equity: "500000.00", netIncome: "0.00" });
    expect(tb.rows.map((r) => [r.code, r.debit, r.credit])).toEqual([
      ["1100", "500000.00", ""],
      ["3000", "", "500000.00"],
    ]);
  });

  it("posts a compound entry and keeps Assets = Liabilities + Equity", async () => {
    const j = await createJournal(c.actor, {
      date: "2026-07-05",
      lines: [
        { accountId: acc["6100"], debit: "30,000.00", description: "July rent" },
        { accountId: acc["6110"], debit: "4500.50" },
        { accountId: acc["1100"], credit: "34500.50" },
      ],
    });
    expect(await entryLines(j.entryId)).toEqual([
      ["6100", "30000.00", "0.00"],
      ["6110", "4500.50", "0.00"],
      ["1100", "0.00", "34500.50"],
    ]);
    const { check } = await expectBooksInBalance(c.actor);
    // Assets 465,499.50 = Equity 500,000.00 + Net income (34,500.50)
    expect(check).toMatchObject({ assets: "465499.50", equity: "500000.00", expenses: "34500.50", netIncome: "-34500.50" });
  });

  it("links document and entry both ways and numbers entries without gaps (A6)", async () => {
    const j = await createJournal(c.actor, {
      date: "2026-07-06",
      lines: [{ accountId: acc["1100"], debit: "10" }, { accountId: acc["4000"], credit: "10" }],
    });
    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: j.documentId } });
    const entry = await ownerDb.journalEntry.findUniqueOrThrow({ where: { id: j.entryId } });
    expect(doc).toMatchObject({ type: "JOURNAL", status: "POSTED", version: 1, currentJournalEntryId: entry.id, currency: "BDT" });
    expect(entry).toMatchObject({ sourceType: "JOURNAL", sourceId: doc.id, sourceVersion: 1, isReversal: false, postedBy: c.userId, currency: "BDT" });
    const numbers = (await ownerDb.journalEntry.findMany({ where: { companyId: c.company.id }, orderBy: { entryNo: "asc" } })).map((e) => e.entryNo);
    expect(numbers).toEqual([1, 2, 3]);
    expect((await listJournals(c.actor)).map((x) => x.docNo)).toEqual(["3", "2", "1"]);
  });

  it("rejects entries that do not balance, with the difference", async () => {
    await expectAppError(
      createJournal(c.actor, { date: TODAY, lines: [{ accountId: acc["1100"], debit: "100.00" }, { accountId: acc["4000"], credit: "99.99" }] }),
      "VALIDATION",
      "not balanced: debits 100, credits 99.99, difference 0.01",
    );
  });

  it("rejects malformed lines", async () => {
    const bad = (lines: Parameters<typeof createJournal>[1]["lines"], msg: string) =>
      expectAppError(createJournal(c.actor, { date: TODAY, lines }), "VALIDATION", msg);
    await bad([{ accountId: acc["1100"], debit: "100" }], "at least two lines");
    await bad([{ accountId: acc["1100"], debit: "100", credit: "100" }, { accountId: acc["4000"], credit: "100" }], "not both");
    await bad([{ accountId: acc["1100"], debit: "-100" }, { accountId: acc["4000"], credit: "-100" }], "positive number");
    await bad([{ accountId: acc["1100"] }, { accountId: acc["4000"], credit: "100" }], "enter a debit or a credit");
    await bad([{ accountId: acc["1100"], debit: "0" }, { accountId: acc["4000"], credit: "0" }], "enter a debit or a credit");
    await bad([{ accountId: acc["1100"], debit: "1.005" }, { accountId: acc["4000"], credit: "1.005" }], "at most 2 decimal places");
    await bad([{ accountId: acc["1100"], debit: "1e3" }, { accountId: acc["4000"], credit: "1000" }], "positive number");
    await expectAppError(
      createJournal(c.actor, { date: "2026-02-30", lines: [{ accountId: acc["1100"], debit: "1" }, { accountId: acc["4000"], credit: "1" }] }),
      "VALIDATION",
      "valid journal date",
    );
  });

  it("rejects inactive accounts and accounts of another company", async () => {
    const other = await makeCompany();
    const otherAcc = await accountIds(other.company.id);
    await expectAppError(
      createJournal(c.actor, { date: TODAY, lines: [{ accountId: otherAcc["1100"], debit: "5" }, { accountId: acc["4000"], credit: "5" }] }),
      "VALIDATION",
      "account not found in this company",
    );
    await setAccountActive(c.actor, acc["6160"], false);
    await expectAppError(
      createJournal(c.actor, { date: TODAY, lines: [{ accountId: acc["6160"], debit: "5" }, { accountId: acc["1100"], credit: "5" }] }),
      "VALIDATION",
      "inactive",
    );
    expect(await ownerDb.journalEntry.count({ where: { companyId: other.company.id } })).toBe(0);
  });

  it("control accounts: an AR line must name a customer and an AP line a vendor (E1)", async () => {
    await expectAppError(
      createJournal(c.actor, { date: TODAY, lines: [{ accountId: acc["1200"], debit: "700" }, { accountId: acc["4000"], credit: "700" }] }),
      "VALIDATION",
      "Accounts Receivable must name a customer",
    );
    await expectAppError(
      createJournal(c.actor, { date: TODAY, lines: [{ accountId: acc["6100"], debit: "700" }, { accountId: acc["2000"], credit: "700" }] }),
      "VALIDATION",
      "Accounts Payable must name a vendor",
    );
    const customer = await ownerDb.customer.create({ data: { companyId: c.company.id, name: "Karim Stores" } });
    const vendor = await ownerDb.vendor.create({ data: { companyId: c.company.id, name: "Landlord" } });
    const j = await createJournal(c.actor, {
      date: TODAY,
      lines: [
        { accountId: acc["1200"], debit: "700", customerId: customer.id },
        { accountId: acc["4000"], credit: "700" },
      ],
    });
    const arLine = await ownerDb.journalLine.findFirstOrThrow({ where: { journalEntryId: j.entryId, accountId: acc["1200"] } });
    expect(arLine.customerId).toBe(customer.id);
    await createJournal(c.actor, {
      date: TODAY,
      lines: [{ accountId: acc["6100"], debit: "900" }, { accountId: acc["2000"], credit: "900", vendorId: vendor.id }],
    });
    // A party from another company is refused.
    const other = await makeCompany();
    const foreign = await ownerDb.customer.create({ data: { companyId: other.company.id, name: "Not ours" } });
    await expectAppError(
      createJournal(c.actor, { date: TODAY, lines: [{ accountId: acc["1200"], debit: "1", customerId: foreign.id }, { accountId: acc["4000"], credit: "1" }] }),
      "VALIDATION",
      "customer not found",
    );
    await expectBooksInBalance(c.actor);
  });

  it("only Admin and Accountant can post; everyone can view", async () => {
    const lines = [{ accountId: acc["1100"], debit: "1" }, { accountId: acc["4000"], credit: "1" }];
    const accountant = await makeMember(c.actor, "ACCOUNTANT");
    const j = await createJournal(accountant, { date: TODAY, lines });
    for (const role of ["STANDARD", "VIEW_ONLY"] as const) {
      const actor = await makeMember(c.actor, role);
      await expectAppError(createJournal(actor, { date: TODAY, lines }), "FORBIDDEN");
      await expectAppError(updateJournal(actor, j.documentId, { date: TODAY, lines }), "FORBIDDEN");
      await expectAppError(voidJournal(actor, j.documentId), "FORBIDDEN");
      expect((await getJournal(actor, j.documentId)).docNo).toBe(j.docNo);
    }
  });

  it("journal numbers: next number by default, a custom number is allowed, duplicates are refused", async () => {
    const lines = [{ accountId: acc["1100"], debit: "1" }, { accountId: acc["4000"], credit: "1" }];
    const custom = await createJournal(c.actor, { date: TODAY, docNo: "ADJ-01", lines });
    expect(custom.docNo).toBe("ADJ-01");
    await expectAppError(createJournal(c.actor, { date: TODAY, docNo: "ADJ-01", lines }), "CONFLICT", "already in use");
    const failedLeavesNoTrace = await ownerDb.document.count({ where: { companyId: c.company.id, docNo: "ADJ-01" } });
    expect(failedLeavesNoTrace).toBe(1);
  });

  it("an account with transactions cannot change type, and the database refuses to delete it (D4)", async () => {
    await expectAppError(
      updateAccount(c.actor, acc["6100"], { code: "6100", name: "Rent", detailTypeCode: "PREPAID_EXPENSES" }),
      "VALIDATION",
      "has transactions",
    );
    await expect(ownerDb.account.delete({ where: { id: acc["6100"] } })).rejects.toThrow(/foreign key/i);
    await setAccountActive(c.actor, acc["6110"], false); // deactivating is still allowed
    await setAccountActive(c.actor, acc["6110"], true);
  });

  it("concurrent postings never share an entry number", async () => {
    const fresh = await makeCompany();
    const a = await accountIds(fresh.company.id);
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        createJournal(fresh.actor, { date: TODAY, lines: [{ accountId: a["1100"], debit: String(i + 1) }, { accountId: a["4000"], credit: String(i + 1) }] }),
      ),
    );
    const entries = await ownerDb.journalEntry.findMany({ where: { companyId: fresh.company.id }, orderBy: { entryNo: "asc" } });
    expect(entries.map((e) => e.entryNo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const docs = await ownerDb.document.findMany({ where: { companyId: fresh.company.id } });
    expect(new Set(docs.map((d) => d.docNo)).size).toBe(8);
    await expectBooksInBalance(fresh.actor);
  });
});

describe("edit and void (A7)", () => {
  it("edit = reverse the old entry + post a new one; the old entry is untouched", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, {
      date: "2026-07-10", memo: "Rent",
      lines: [{ accountId: acc["6100"], debit: "30000" }, { accountId: acc["1100"], credit: "30000" }],
    });
    const edited = await updateJournal(c.actor, j.documentId, {
      date: "2026-07-12", memo: "Rent (corrected)",
      lines: [{ accountId: acc["6100"], debit: "25000" }, { accountId: acc["6110"], debit: "3000" }, { accountId: acc["1100"], credit: "28000" }],
    });

    const entries = await ownerDb.journalEntry.findMany({ where: { sourceId: j.documentId }, orderBy: { entryNo: "asc" } });
    expect(entries.map((e) => [e.entryNo, e.sourceVersion, e.isReversal, e.entryDate.toISOString().slice(0, 10)])).toEqual([
      [1, 1, false, "2026-07-10"],
      [2, 1, true, "2026-07-10"], // reversal is dated on the original date
      [3, 2, false, "2026-07-12"],
    ]);
    expect(entries[1].reversesEntryId).toBe(entries[0].id);
    expect(await entryLines(entries[0].id)).toEqual([["6100", "30000.00", "0.00"], ["1100", "0.00", "30000.00"]]);
    expect(await entryLines(entries[1].id)).toEqual([["6100", "0.00", "30000.00"], ["1100", "30000.00", "0.00"]]);
    expect(await entryLines(entries[2].id)).toEqual([["6100", "25000.00", "0.00"], ["6110", "3000.00", "0.00"], ["1100", "0.00", "28000.00"]]);

    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: j.documentId } });
    expect(doc).toMatchObject({ version: 2, currentJournalEntryId: edited.entryId, memo: "Rent (corrected)", status: "POSTED" });
    expect(doc.docDate.toISOString().slice(0, 10)).toBe("2026-07-12");

    // Net effect in the books = the corrected entry only.
    const tb = await getTrialBalance(c.actor, "2026-12-31");
    expect(tb.rows.map((r) => [r.code, r.debit, r.credit])).toEqual([
      ["1100", "", "28000.00"],
      ["6100", "25000.00", ""],
      ["6110", "3000.00", ""],
    ]);
    expect((await verifyAccountingEquation(c.company.id, "2026-12-31")).ok).toBe(true);

    const [log] = (await listAuditLog(c.actor)).filter((r) => r.action === "journal.update");
    expect(log.userId).toBe(c.userId);
    expect(log.oldValue).toMatchObject({ date: "2026-07-10", memo: "Rent", lines: [{ account: "6100 Rent", debit: "30000.00" }, { account: "1100 Bank – Current Account", credit: "30000.00" }] });
    expect(log.newValue).toMatchObject({ date: "2026-07-12", memo: "Rent (corrected)" });
  });

  it("void = post a reversing entry; balances return to zero; nothing is deleted", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, { date: "2026-07-10", lines: [{ accountId: acc["1100"], debit: "999.99" }, { accountId: acc["4000"], credit: "999.99" }] });
    await voidJournal(c.actor, j.documentId);

    const doc = await ownerDb.document.findUniqueOrThrow({ where: { id: j.documentId } });
    expect(doc.status).toBe("VOID");
    expect(doc.voidedBy).toBe(c.userId);
    expect(await ownerDb.journalEntry.count({ where: { sourceId: j.documentId } })).toBe(2);
    const tb = await getTrialBalance(c.actor, "2026-12-31");
    expect(tb.rows).toEqual([]);
    expect(tb.totalDebit).toBe("0.00");
    const check = await verifyAccountingEquation(c.company.id, "2026-12-31");
    expect(check).toMatchObject({ ok: true, assets: "0.00", netIncome: "0.00" });

    const lines = [{ accountId: acc["1100"], debit: "1" }, { accountId: acc["4000"], credit: "1" }];
    await expectAppError(voidJournal(c.actor, j.documentId), "VALIDATION", "voided");
    await expectAppError(updateJournal(c.actor, j.documentId, { date: "2026-07-10", lines }), "VALIDATION", "voided");
    expect((await listAuditLog(c.actor)).some((r) => r.action === "journal.void")).toBe(true);
    expect((await getJournal(c.actor, j.documentId)).entries.map((e) => [e.entryNo, e.isReversal, e.reversedByEntryNo])).toEqual([[1, false, 2], [2, true, null]]);
  });

  it("an entry can be reversed only once, and a reversal cannot be reversed", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, { date: "2026-07-10", lines: [{ accountId: acc["1100"], debit: "5" }, { accountId: acc["4000"], credit: "5" }] });
    const reversal = await withCompany(c.company.id, (tx) => reverseEntry(tx, { actor: c.actor, entryId: j.entryId }));
    await expectAppError(withCompany(c.company.id, (tx) => reverseEntry(tx, { actor: c.actor, entryId: j.entryId })), "VALIDATION", "already been reversed");
    await expectAppError(withCompany(c.company.id, (tx) => reverseEntry(tx, { actor: c.actor, entryId: reversal.id })), "VALIDATION", "cannot itself be reversed");
  });

  it("a failed edit changes nothing (all or nothing)", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, { date: "2026-07-10", lines: [{ accountId: acc["1100"], debit: "5" }, { accountId: acc["4000"], credit: "5" }] });
    await expectAppError(
      updateJournal(c.actor, j.documentId, { date: "2026-07-10", lines: [{ accountId: acc["1100"], debit: "5" }, { accountId: acc["4000"], credit: "6" }] }),
      "VALIDATION",
      "not balanced",
    );
    expect(await ownerDb.journalEntry.count({ where: { sourceId: j.documentId } })).toBe(1); // no stray reversal
    expect((await ownerDb.document.findUniqueOrThrow({ where: { id: j.documentId } })).version).toBe(1);
  });
});

describe("multi-currency postings (engine level; screens arrive in Phase 8)", () => {
  async function foreignDoc(c: Awaited<ReturnType<typeof makeCompany>>, docNo: string) {
    return ownerDb.document.create({
      data: { companyId: c.company.id, type: "JOURNAL", docNo, docDate: new Date("2026-08-01T00:00:00Z"), currency: "USD", exchangeRate: "121.555", createdBy: c.userId },
    });
  }

  it("records home amounts at the transaction rate and posts conversion rounding to Rounding Differences (A8)", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const doc = await foreignDoc(c, "FX-1");
    const entry = await withCompany(c.company.id, (tx) =>
      postTransaction(tx, {
        actor: c.actor, source: { type: "JOURNAL", id: doc.id, version: 1 }, date: "2026-08-01",
        currency: "USD", exchangeRate: "121.555",
        lines: [
          { accountId: acc["6100"], debit: "33.33" }, // 4,051.42815 → 4,051.43
          { accountId: acc["6110"], debit: "33.33" },
          { accountId: acc["6120"], debit: "33.33" },
          { accountId: acc["1100"], credit: "99.99" }, // 12,154.28445 → 12,154.28
        ],
      }),
    );
    await ownerDb.document.update({ where: { id: doc.id }, data: { currentJournalEntryId: entry.id } });
    const lines = await ownerDb.journalLine.findMany({ where: { journalEntryId: entry.id }, orderBy: { lineNo: "asc" }, include: { account: true } });
    expect(lines.map((l) => [l.account.code, l.debit.toFixed(2), l.credit.toFixed(2), l.homeDebit.toFixed(2), l.homeCredit.toFixed(2)])).toEqual([
      ["6100", "33.33", "0.00", "4051.43", "0.00"],
      ["6110", "33.33", "0.00", "4051.43", "0.00"],
      ["6120", "33.33", "0.00", "4051.43", "0.00"],
      ["1100", "0.00", "99.99", "0.00", "12154.28"],
      ["8200", "0.00", "0.00", "0.00", "0.01"], // home-currency-only rounding line
    ]);
    expect(lines.every((l) => l.currency === "USD" && l.exchangeRate.toFixed(3) === "121.555")).toBe(true);
    expect(lines[4].account.systemRole).toBe("ROUNDING");
    const check = await verifyAccountingEquation(c.company.id, "2026-12-31");
    expect(check).toMatchObject({ ok: true, trialBalanceDebits: "12154.29", trialBalanceCredits: "12154.29" });

    // The reversal mirrors the stored amounts exactly, rounding line included.
    const reversal = await withCompany(c.company.id, (tx) => reverseEntry(tx, { actor: c.actor, entryId: entry.id }));
    expect((await entryLines(reversal.id)).at(-1)).toEqual(["8200", "0.01", "0.00"]);
    await ownerDb.document.update({ where: { id: doc.id }, data: { status: "VOID" } });
    expect((await getTrialBalance(c.actor, "2026-12-31")).rows).toEqual([]);
  });

  it("accepts home-currency-only lines but never plugs a real imbalance", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);
    const doc = await foreignDoc(c, "FX-2");
    const post = (lines: Parameters<typeof postTransaction>[1]["lines"], rate = "120") =>
      withCompany(c.company.id, (tx) =>
        postTransaction(tx, { actor: c.actor, source: { type: "JOURNAL", id: doc.id, version: 1 }, date: "2026-08-01", currency: "USD", exchangeRate: rate, lines }),
      );
    const entry = await post([
      { accountId: acc["1100"], debit: "100" },
      { accountId: acc["4000"], credit: "100" },
      { accountId: acc["1100"], homeDebit: "50" },
      { accountId: acc["8100"], homeCredit: "50" },
    ]);
    expect(await entryLines(entry.id)).toEqual([
      ["1100", "12000.00", "0.00"], ["4000", "0.00", "12000.00"], ["1100", "50.00", "0.00"], ["8100", "0.00", "50.00"],
    ]);
    await expectAppError(
      post([{ accountId: acc["1100"], debit: "100" }, { accountId: acc["4000"], credit: "100" }, { accountId: acc["8100"], homeCredit: "50" }]),
      "VALIDATION",
      "not balanced in BDT",
    );
    await expectAppError(post([{ accountId: acc["1100"], debit: "100", homeDebit: "5" }, { accountId: acc["4000"], credit: "100" }]), "VALIDATION", "either a transaction amount");
    await expectAppError(post([{ accountId: acc["1100"], debit: "100" }, { accountId: acc["4000"], credit: "100" }], "0"), "VALIDATION", "greater than zero");
    await expectAppError(
      withCompany(c.company.id, (tx) =>
        postTransaction(tx, { actor: c.actor, source: { type: "JOURNAL", id: doc.id, version: 1 }, date: "2026-08-01", currency: "BDT", exchangeRate: "1.5",
          lines: [{ accountId: acc["1100"], debit: "100" }, { accountId: acc["4000"], credit: "100" }] }),
      ),
      "VALIDATION",
      "home currency must be 1",
    );
  });
});

describe("party and tracking dimension validation on journal lines (Phase 7 Step 6)", () => {
  it("enforces party rules on control accounts and attaches tracking dimensions", async () => {
    const c = await makeCompany();
    const acc = await accountIds(c.company.id);

    // Create a customer, vendor, class, and location
    const customer = await ownerDb.customer.create({
      data: { companyId: c.company.id, name: "Acme Corp" },
    });
    const vendor = await ownerDb.vendor.create({
      data: { companyId: c.company.id, name: "Global Supplies" },
    });
    const cls = await ownerDb.class.create({
      data: { companyId: c.company.id, name: "North Region" },
    });
    const loc = await ownerDb.location.create({
      data: { companyId: c.company.id, name: "Central Hub" },
    });

    // AR line without customer must fail
    await expectAppError(
      createJournal(c.actor, {
        date: "2026-07-20",
        lines: [
          { accountId: acc["1200"], debit: "500.00" },
          { accountId: acc["4000"], credit: "500.00" },
        ],
      }),
      "VALIDATION",
      "Accounts Receivable must name a customer",
    );

    // AP line without vendor must fail
    await expectAppError(
      createJournal(c.actor, {
        date: "2026-07-20",
        lines: [
          { accountId: acc["6100"], debit: "300.00" },
          { accountId: acc["2000"], credit: "300.00" },
        ],
      }),
      "VALIDATION",
      "Accounts Payable must name a vendor",
    );

    // Posting with customer, vendor, classId, and locationId succeeds
    const j = await createJournal(c.actor, {
      date: "2026-07-20",
      lines: [
        { accountId: acc["1200"], debit: "1500.00", customerId: customer.id, classId: cls.id, locationId: loc.id },
        { accountId: acc["4000"], credit: "1500.00", classId: cls.id, locationId: loc.id },
      ],
    });

    const lines = await ownerDb.journalLine.findMany({
      where: { journalEntryId: j.entryId },
      orderBy: { lineNo: "asc" },
    });

    expect(lines[0].customerId).toBe(customer.id);
    expect(lines[0].classId).toBe(cls.id);
    expect(lines[0].locationId).toBe(loc.id);

    // Reversing the entry preserves tracking dimensions
    const reversal = await withCompany(c.company.id, (tx) =>
      reverseEntry(tx, { actor: c.actor, entryId: j.entryId }),
    );
    const revLines = await ownerDb.journalLine.findMany({
      where: { journalEntryId: reversal.id },
      orderBy: { lineNo: "asc" },
    });
    expect(revLines[0].customerId).toBe(customer.id);
    expect(revLines[0].classId).toBe(cls.id);
    expect(revLines[0].locationId).toBe(loc.id);

    // Posting AP with vendor succeeds
    const j2 = await createJournal(c.actor, {
      date: "2026-07-20",
      lines: [
        { accountId: acc["6100"], debit: "300.00", classId: cls.id, locationId: loc.id },
        { accountId: acc["2000"], credit: "300.00", vendorId: vendor.id, classId: cls.id, locationId: loc.id },
      ],
    });
    const lines2 = await ownerDb.journalLine.findMany({
      where: { journalEntryId: j2.entryId },
      orderBy: { lineNo: "asc" },
    });
    expect(lines2[1].vendorId).toBe(vendor.id);
    expect(lines2[1].classId).toBe(cls.id);
    expect(lines2[1].locationId).toBe(loc.id);
  });
});
