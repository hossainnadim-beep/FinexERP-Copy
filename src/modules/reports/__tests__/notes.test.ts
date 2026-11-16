import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { deleteReportNote, getReportNotes, saveReportNote } from "@/modules/reports/notes";
import { expectAppError, makeCompany, makeMember } from "../../../../tests/helpers/fixtures";

describe("accounting policy notes and statutory notes", () => {
  let admin: Actor;
  let accountant: Actor;
  let viewer: Actor;
  let otherCompanyAdmin: Actor;

  beforeAll(async () => {
    const c1 = await makeCompany();
    admin = c1.actor;
    accountant = await makeMember(admin, "ACCOUNTANT");
    viewer = await makeMember(admin, "VIEW_ONLY");

    const c2 = await makeCompany();
    otherCompanyAdmin = c2.actor;
  });

  it("creates and retrieves accounting policy notes", async () => {
    const yearEnd = "2026-06-30";
    const res = await saveReportNote(admin, {
      fiscalYearEnd: yearEnd,
      kind: "ACCOUNTING_POLICIES",
      title: "Note 1: Basis of Preparation",
      body: "These financial statements have been prepared in accordance with IFRS Accounting Standards as adopted by the FRC Bangladesh.",
    });
    expect(res.id).toBeTruthy();

    const notes = await getReportNotes(viewer, yearEnd);
    expect(notes.length).toBe(1);
    expect(notes[0].id).toBe(res.id);
    expect(notes[0].title).toBe("Note 1: Basis of Preparation");
    expect(notes[0].kind).toBe("ACCOUNTING_POLICIES");
    expect(notes[0].kindLabel).toBe("Accounting policies");
    expect(notes[0].body).toContain("FRC Bangladesh");
  });

  it("updates existing note", async () => {
    const yearEnd = "2026-06-30";
    const created = await saveReportNote(accountant, {
      fiscalYearEnd: yearEnd,
      kind: "GENERAL_NOTE",
      title: "Note 2: Contingent Liabilities",
      body: "Initial text.",
    });

    await saveReportNote(accountant, {
      id: created.id,
      fiscalYearEnd: yearEnd,
      kind: "GENERAL_NOTE",
      title: "Note 2: Contingent Liabilities (Updated)",
      body: "There are no pending legal claims against the company.",
    });

    const notes = await getReportNotes(admin, yearEnd);
    const updated = notes.find((n) => n.id === created.id);
    expect(updated).toBeDefined();
    expect(updated!.title).toBe("Note 2: Contingent Liabilities (Updated)");
    expect(updated!.body).toContain("no pending legal claims");
  });

  it("enforces RBAC permissions", async () => {
    // View-only user cannot save or delete notes
    await expectAppError(
      saveReportNote(viewer, {
        fiscalYearEnd: "2026-06-30",
        kind: "GENERAL_NOTE",
        title: "Unauthorized Note",
        body: "Should fail.",
      }),
      "FORBIDDEN",
    );
  });

  it("enforces tenant isolation", async () => {
    const yearEnd = "2026-06-30";
    const created = await saveReportNote(admin, {
      fiscalYearEnd: yearEnd,
      kind: "ACCOUNTING_POLICIES",
      title: "Company 1 Secret Note",
      body: "Company 1 proprietary information.",
    });

    // Other company admin cannot see this note
    const otherNotes = await getReportNotes(otherCompanyAdmin, yearEnd);
    expect(otherNotes.some((n) => n.id === created.id)).toBe(false);

    // Other company admin cannot delete this note
    await expectAppError(
      deleteReportNote(otherCompanyAdmin, created.id),
      "NOT_FOUND",
    );
  });

  it("deletes note", async () => {
    const yearEnd = "2027-06-30";
    const created = await saveReportNote(admin, {
      fiscalYearEnd: yearEnd,
      kind: "GENERAL_NOTE",
      title: "Temporary Note",
      body: "Will be deleted.",
    });

    await deleteReportNote(admin, created.id);
    const notes = await getReportNotes(admin, yearEnd);
    expect(notes.some((n) => n.id === created.id)).toBe(false);
  });
});
