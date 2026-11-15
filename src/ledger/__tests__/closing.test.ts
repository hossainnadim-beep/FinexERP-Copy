import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { getClosingSettings, setClosingDate } from "@/ledger/closing";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { listAuditLog } from "@/modules/audit/service";
import { createJournal, updateJournal, voidJournal } from "@/modules/journals/service";
import { accountIds, expectAppError, makeCompany, makeMember, ownerDb } from "../../../tests/helpers/fixtures";

/** Closing-date lock (CLAUDE.md I2). Books closed up to and including 30 June 2026. */
describe("closing date lock", () => {
  let c: Awaited<ReturnType<typeof makeCompany>>;
  let accountant: Actor;
  let acc: Record<string, string>;
  let oldJournal: string; // dated 15/06/2026, posted before the books were closed
  const CLOSING_PASSWORD = `close-${randomUUID()}`;
  const ok = { password: CLOSING_PASSWORD, reason: "Audit adjustment requested by auditor" };
  const lines = () => [{ accountId: acc["6100"], debit: "1000" }, { accountId: acc["1100"], credit: "1000" }];

  beforeAll(async () => {
    c = await makeCompany();
    accountant = await makeMember(c.actor, "ACCOUNTANT");
    acc = await accountIds(c.company.id);
    oldJournal = (await createJournal(c.actor, { date: "2026-06-15", lines: lines() })).documentId;
  });

  it("only an Admin can close the books, and a closing password is required", async () => {
    expect(await getClosingSettings(c.actor)).toEqual({ closingDate: null, hasPassword: false });
    await expectAppError(setClosingDate(accountant, { closingDate: "2026-06-30", password: CLOSING_PASSWORD }), "FORBIDDEN");
    await expectAppError(setClosingDate(c.actor, { closingDate: "2026-06-30" }), "VALIDATION", "closing password");
    await expectAppError(setClosingDate(c.actor, { closingDate: "2026-06-30", password: "short" }), "VALIDATION", "at least 8");
    await expectAppError(setClosingDate(c.actor, { closingDate: "30/06/2026", password: CLOSING_PASSWORD }), "VALIDATION", "valid closing date");

    await setClosingDate(c.actor, { closingDate: "2026-06-30", password: CLOSING_PASSWORD });
    expect(await getClosingSettings(accountant)).toEqual({ closingDate: "2026-06-30", hasPassword: true });
    const company = await ownerDb.company.findUniqueOrThrow({ where: { id: c.company.id } });
    expect(company.closingPasswordHash).toMatch(/^\$argon2id\$/);
    const [log] = await listAuditLog(c.actor);
    expect(log).toMatchObject({ action: "closing.set", oldValue: { closingDate: null }, newValue: { closingDate: "2026-06-30", passwordChanged: true } });
  });

  it("posting after the closing date needs nothing extra", async () => {
    await createJournal(accountant, { date: "2026-07-01", lines: lines() });
  });

  it("posting ON or before the closing date is refused without an override", async () => {
    await expectAppError(createJournal(c.actor, { date: "2026-06-30", lines: lines() }), "CLOSED_PERIOD", "closed up to 2026-06-30");
    await expectAppError(createJournal(c.actor, { date: "2025-01-01", lines: lines() }), "CLOSED_PERIOD");
  });

  it("the override needs an Admin, the right password and a reason", async () => {
    await expectAppError(createJournal(accountant, { date: "2026-06-30", lines: lines(), closingOverride: ok }), "FORBIDDEN", "Only an Admin");
    await expectAppError(
      createJournal(c.actor, { date: "2026-06-30", lines: lines(), closingOverride: { ...ok, password: "wrong-password" } }),
      "CLOSED_PERIOD",
      "closing password is incorrect",
    );
    await expectAppError(
      createJournal(c.actor, { date: "2026-06-30", lines: lines(), closingOverride: { ...ok, reason: "  " } }),
      "CLOSED_PERIOD",
      "reason",
    );
    // None of the refused attempts left anything behind.
    expect(await ownerDb.closingOverride.count({ where: { companyId: c.company.id } })).toBe(0);
    expect(await ownerDb.document.count({ where: { companyId: c.company.id } })).toBe(2);
  });

  it("a valid override posts the entry and is logged: who, when, why", async () => {
    const j = await createJournal(c.actor, { date: "2026-06-30", lines: lines(), closingOverride: ok });
    const entry = await ownerDb.journalEntry.findUniqueOrThrow({ where: { id: j.entryId }, include: { closingOverride: true } });
    expect(entry.closingOverride).toMatchObject({ userId: c.userId, reason: ok.reason, companyId: c.company.id });
    expect(entry.closingOverride!.entryDate.toISOString().slice(0, 10)).toBe("2026-06-30");
    expect(entry.closingOverride!.closingDate.toISOString().slice(0, 10)).toBe("2026-06-30");
    const log = (await listAuditLog(c.actor)).find((r) => r.action === "closing.override")!;
    expect(log.userId).toBe(c.userId);
    expect(log.summary).toContain("Audit adjustment requested by auditor");
    expect(JSON.stringify(log)).not.toContain(CLOSING_PASSWORD); // the password is never logged
    // The override log itself is append-only.
    await expect(ownerDb.closingOverride.delete({ where: { id: entry.closingOverrideId! } })).rejects.toThrow(/immutable/);
  });

  it("editing or voiding a journal in the closed period also needs the override", async () => {
    await expectAppError(updateJournal(c.actor, oldJournal, { date: "2026-06-15", lines: lines() }), "CLOSED_PERIOD");
    // Moving it out of the closed period still changes the closed period (its reversal is dated there).
    await expectAppError(updateJournal(c.actor, oldJournal, { date: "2026-07-15", lines: lines() }), "CLOSED_PERIOD");
    await expectAppError(voidJournal(c.actor, oldJournal), "CLOSED_PERIOD");
    await expectAppError(voidJournal(accountant, oldJournal, ok), "FORBIDDEN");

    const before = await ownerDb.closingOverride.count({ where: { companyId: c.company.id } });
    await updateJournal(c.actor, oldJournal, { date: "2026-06-20", lines: lines(), closingOverride: ok });
    // Reversal (15 June) and new entry (20 June) each carry their own logged override.
    expect(await ownerDb.closingOverride.count({ where: { companyId: c.company.id } })).toBe(before + 2);
    await voidJournal(c.actor, oldJournal, ok);
    expect((await verifyAccountingEquation(c.company.id, "2026-12-31")).ok).toBe(true);
  });

  it("moving a journal from the open period INTO the closed period needs the override", async () => {
    const j = await createJournal(c.actor, { date: "2026-08-01", lines: lines() });
    await expectAppError(updateJournal(c.actor, j.documentId, { date: "2026-06-01", lines: lines() }), "CLOSED_PERIOD");
    expect(await ownerDb.journalEntry.count({ where: { sourceId: j.documentId } })).toBe(1);
  });

  it("the DATABASE refuses an entry in the closed period that has no logged override", async () => {
    const doc = await ownerDb.document.findFirstOrThrow({ where: { companyId: c.company.id } });
    const insert = (date: string, overrideId: string | null) =>
      ownerDb.$executeRaw`
        INSERT INTO journal_entries (company_id, entry_no, entry_date, currency, source_type, source_id, source_version, posted_by, closing_override_id)
        VALUES (${c.company.id}::uuid, 777001, ${date}::date, 'BDT', 'JOURNAL', ${doc.id}::uuid, 1, ${c.userId}::uuid, ${overrideId}::uuid)`;
    await expect(insert("2026-06-30", null)).rejects.toThrow(/books are closed up to 2026-06-30/);
    // An override logged for a different date cannot be reused.
    const override = await ownerDb.closingOverride.findFirstOrThrow({ where: { companyId: c.company.id, entryDate: new Date("2026-06-30T00:00:00Z") } });
    await expect(insert("2026-06-29", override.id)).rejects.toThrow(/does not match/);
  });

  it("the closing date can be moved or removed by an Admin, and that is audited", async () => {
    await setClosingDate(c.actor, { closingDate: "2026-05-31" }); // password kept
    await createJournal(accountant, { date: "2026-06-10", lines: lines() }); // June is open again
    await setClosingDate(c.actor, { closingDate: "" });
    expect(await getClosingSettings(c.actor)).toEqual({ closingDate: null, hasPassword: true });
    await createJournal(accountant, { date: "2025-01-01", lines: lines() });
    const actions = (await listAuditLog(c.actor)).filter((r) => r.action === "closing.set").map((r) => r.summary);
    expect(actions.slice(0, 2)).toEqual(["Removed the closing date (books reopened)", "Closed the books up to 2026-05-31"]);
  });
});
