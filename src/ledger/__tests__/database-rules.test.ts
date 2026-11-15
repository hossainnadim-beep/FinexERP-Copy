import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@/lib/db";
import { createJournal } from "@/modules/journals/service";
import { accountIds, makeCompany, ownerDb } from "../../../tests/helpers/fixtures";

/**
 * The DATABASE enforces the ledger rules by itself (CLAUDE.md A3): these
 * tests write as the database owner, bypassing the service layer entirely.
 */
describe("ledger rules enforced by the database", () => {
  let c: Awaited<ReturnType<typeof makeCompany>>;
  let acc: Record<string, string>;
  let docId: string;
  let postedEntryId: string;

  beforeAll(async () => {
    c = await makeCompany();
    acc = await accountIds(c.company.id);
    const j = await createJournal(c.actor, { date: "2026-07-01", lines: [{ accountId: acc["1100"], debit: "100" }, { accountId: acc["4000"], credit: "100" }] });
    docId = j.documentId;
    postedEntryId = j.entryId;
  });

  /** Insert an entry with the given lines straight into the tables, in one transaction. */
  async function rawEntry(lines: { account: string; debit?: string; credit?: string; homeDebit?: string; homeCredit?: string; customerId?: string }[], date = "2026-07-02") {
    return ownerDb.$transaction(async (tx) => {
      const id = randomUUID();
      const entryNo = 100000 + Math.floor(Math.random() * 1e8);
      await tx.$executeRaw`
        INSERT INTO journal_entries (id, company_id, entry_no, entry_date, currency, source_type, source_id, source_version, posted_by)
        VALUES (${id}::uuid, ${c.company.id}::uuid, ${entryNo}, ${date}::date, 'BDT', 'JOURNAL', ${docId}::uuid, 1, ${c.userId}::uuid)`;
      for (const [i, l] of lines.entries()) {
        await tx.$executeRaw`
          INSERT INTO journal_lines (company_id, journal_entry_id, line_no, account_id, debit, credit, currency, exchange_rate, home_debit, home_credit, entry_date, customer_id)
          VALUES (${c.company.id}::uuid, ${id}::uuid, ${i + 1}, ${acc[l.account]}::uuid,
                  ${l.debit ?? "0"}::numeric, ${l.credit ?? "0"}::numeric, 'BDT', 1,
                  ${l.homeDebit ?? l.debit ?? "0"}::numeric, ${l.homeCredit ?? l.credit ?? "0"}::numeric, ${date}::date, ${l.customerId ?? null}::uuid)`;
      }
      return id;
    });
  }

  it("accepts a balanced entry", async () => {
    const id = await rawEntry([{ account: "1100", debit: "50" }, { account: "4000", credit: "50" }]);
    expect(await ownerDb.journalLine.count({ where: { journalEntryId: id } })).toBe(2);
  });

  it("rejects an unbalanced entry at COMMIT", async () => {
    await expect(rawEntry([{ account: "1100", debit: "50" }, { account: "4000", credit: "49.99" }])).rejects.toThrow(/not balanced in transaction currency/);
  });

  it("rejects an entry that balances in transaction currency but not in home currency", async () => {
    await expect(
      rawEntry([{ account: "1100", debit: "50", homeDebit: "6000" }, { account: "4000", credit: "50", homeCredit: "5999" }]),
    ).rejects.toThrow(/not balanced in home currency/);
  });

  it("rejects an entry with one line, or with no lines", async () => {
    await expect(rawEntry([{ account: "1100", homeDebit: "0.0001" }])).rejects.toThrow(/at least two lines/);
    await expect(rawEntry([])).rejects.toThrow(/at least two lines/);
  });

  it("rejects a line with both debit and credit, a negative amount, or no amount", async () => {
    await expect(rawEntry([{ account: "1100", debit: "50", credit: "50" }, { account: "4000", credit: "0", debit: "0" }])).rejects.toThrow(/debit_or_credit_check/);
    await expect(rawEntry([{ account: "1100", debit: "-50" }, { account: "4000", credit: "-50" }])).rejects.toThrow(/not_negative_check/);
    await expect(rawEntry([{ account: "1100", debit: "50" }, { account: "4000", credit: "50" }, { account: "6100" }])).rejects.toThrow(/not_empty_check/);
    await expect(rawEntry([{ account: "1100", debit: "50", homeDebit: "0", homeCredit: "50" }, { account: "4000", credit: "50", homeDebit: "50", homeCredit: "0" }])).rejects.toThrow(/same_side_check/);
  });

  it("rejects an AR line without a customer and an AP line without a vendor", async () => {
    await expect(rawEntry([{ account: "1200", debit: "50" }, { account: "4000", credit: "50" }])).rejects.toThrow(/Accounts Receivable must name a customer/);
    await expect(rawEntry([{ account: "6100", debit: "50" }, { account: "2000", credit: "50" }])).rejects.toThrow(/Accounts Payable must name a vendor/);
  });

  it("posted entries and lines can never be updated or deleted — not even by the owner (A7)", async () => {
    const line = await ownerDb.journalLine.findFirstOrThrow({ where: { journalEntryId: postedEntryId } });
    await expect(ownerDb.journalLine.update({ where: { id: line.id }, data: { homeDebit: "999" } })).rejects.toThrow(/immutable/);
    await expect(ownerDb.journalLine.delete({ where: { id: line.id } })).rejects.toThrow(/immutable/);
    await expect(ownerDb.journalEntry.update({ where: { id: postedEntryId }, data: { memo: "tampered" } })).rejects.toThrow(/immutable/);
    await expect(ownerDb.journalEntry.delete({ where: { id: postedEntryId } })).rejects.toThrow(/immutable/);
  });

  it("the app's database role has no UPDATE or DELETE privilege on the ledger", async () => {
    for (const run of [
      () => withCompany(c.company.id, (tx) => tx.journalLine.updateMany({ data: { description: "x" } })),
      () => withCompany(c.company.id, (tx) => tx.journalLine.deleteMany()),
      () => withCompany(c.company.id, (tx) => tx.journalEntry.updateMany({ data: { memo: "x" } })),
      () => withCompany(c.company.id, (tx) => tx.journalEntry.deleteMany()),
      () => withCompany(c.company.id, (tx) => tx.document.deleteMany()),
    ]) {
      await expect(run()).rejects.toThrow(/permission denied/i);
    }
  });

  it("lines cannot be added to an entry that is already posted, even a balanced pair", async () => {
    await expect(
      ownerDb.$transaction(async (tx) => {
        for (const [n, code, d, cr] of [[3, "1100", "10", "0"], [4, "4000", "0", "10"]] as const) {
          await tx.$executeRaw`
            INSERT INTO journal_lines (company_id, journal_entry_id, line_no, account_id, debit, credit, currency, exchange_rate, home_debit, home_credit, entry_date)
            VALUES (${c.company.id}::uuid, ${postedEntryId}::uuid, ${n}, ${acc[code]}::uuid, ${d}::numeric, ${cr}::numeric, 'BDT', 1, ${d}::numeric, ${cr}::numeric, '2026-07-01'::date)`;
        }
      }),
    ).rejects.toThrow(/already posted/);
  });

  it("a line cannot point at another company's entry or account", async () => {
    const other = await makeCompany();
    const otherAcc = await accountIds(other.company.id);
    await expect(
      ownerDb.$transaction(async (tx) => {
        const id = randomUUID();
        await tx.$executeRaw`
          INSERT INTO journal_entries (id, company_id, entry_no, entry_date, currency, source_type, source_id, source_version, posted_by)
          VALUES (${id}::uuid, ${c.company.id}::uuid, 999999, '2026-07-02'::date, 'BDT', 'JOURNAL', ${docId}::uuid, 1, ${c.userId}::uuid)`;
        await tx.$executeRaw`
          INSERT INTO journal_lines (company_id, journal_entry_id, line_no, account_id, debit, currency, exchange_rate, home_debit, entry_date)
          VALUES (${c.company.id}::uuid, ${id}::uuid, 1, ${otherAcc["1100"]}::uuid, 5, 'BDT', 1, 5, '2026-07-02'::date)`;
      }),
    ).rejects.toThrow(/foreign key/i);
  });

  it("the entry date on a line always follows its entry", async () => {
    const id = await rawEntry([{ account: "1100", debit: "7" }, { account: "4000", credit: "7" }], "2026-07-09");
    const lines = await ownerDb.journalLine.findMany({ where: { journalEntryId: id } });
    expect(lines.every((l) => l.entryDate.toISOString().slice(0, 10) === "2026-07-09")).toBe(true);
  });
});
