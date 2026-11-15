import { describe, expect, it } from "vitest";
import { prisma, withCompany } from "@/lib/db";
import { createAccount, getAccount, listAccounts, updateAccount } from "@/modules/accounts/service";
import { listAuditLog } from "@/modules/audit/service";
import { getActor, listCompaniesForUser } from "@/modules/companies/service";
import { listFeatures, setFeature } from "@/modules/features/service";
import { expectAppError, makeCompany, ownerDb } from "../../../tests/helpers/fixtures";

/**
 * Tenant isolation (CLAUDE.md J2). Two layers are tested separately:
 *  1. the services (they filter by company and check membership);
 *  2. Postgres Row-Level Security (holds even if a query forgets the filter).
 */
describe("tenant isolation", () => {
  it("the app's database role cannot bypass Row-Level Security", async () => {
    const [role] = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("RLS: company-owned tables return nothing when no company is set", async () => {
    await makeCompany();
    expect(await prisma.account.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(0);
    expect(await prisma.companyFeature.count()).toBe(0);
  });

  it("RLS: a query for another company's rows returns nothing, even with an explicit filter", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    const seen = await withCompany(a.company.id, (tx) =>
      tx.account.findMany({ where: { companyId: b.company.id } }),
    );
    expect(seen).toEqual([]);
    // …and an unfiltered query only ever returns the scoped company's rows.
    const all = await withCompany(a.company.id, (tx) => tx.account.findMany());
    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all.map((r) => r.companyId))).toEqual(new Set([a.company.id]));
  });

  it("RLS: cannot insert, update or delete another company's rows", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    const bAccount = await ownerDb.account.findFirstOrThrow({ where: { companyId: b.company.id, code: "6100" } });

    await expect(
      withCompany(a.company.id, (tx) =>
        tx.account.create({
          data: {
            companyId: b.company.id, code: "9999", name: "Intruder", currency: "BDT",
            accountTypeCode: "EXPENSE", detailTypeCode: "RENT", lineItemCode: "ADMINISTRATIVE_EXPENSES",
            expenseNatureCode: "OTHER", cashflowClass: "OPERATING",
          },
        }),
      ),
    ).rejects.toThrow();

    const updated = await withCompany(a.company.id, (tx) =>
      tx.account.updateMany({ where: { id: bAccount.id }, data: { name: "Hacked" } }),
    );
    expect(updated.count).toBe(0);
    const deleted = await withCompany(a.company.id, (tx) => tx.account.deleteMany({ where: { id: bAccount.id } }));
    expect(deleted.count).toBe(0);
    expect((await ownerDb.account.findUniqueOrThrow({ where: { id: bAccount.id } })).name).toBe("Rent");
  });

  it("database: a parent account can never belong to another company", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    const parentInB = await ownerDb.account.findFirstOrThrow({ where: { companyId: b.company.id, code: "6100" } });
    const childInA = await ownerDb.account.findFirstOrThrow({ where: { companyId: a.company.id, code: "6110" } });
    // Even the database owner (no RLS) is stopped by the composite foreign key.
    await expect(
      ownerDb.$executeRaw`UPDATE accounts SET parent_id = ${parentInB.id}::uuid WHERE id = ${childInA.id}::uuid`,
    ).rejects.toThrow(/foreign key/i);
  });

  it("services: a user with no membership cannot obtain access to a company", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    await expectAppError(getActor(a.userId, b.company.id), "NOT_FOUND");
    await expectAppError(getActor(a.userId, "not-a-uuid"), "NOT_FOUND");
    const visible = await listCompaniesForUser(a.userId);
    expect(visible.map((v) => v.company.id)).toEqual([a.company.id]);
  });

  it("services: one company's accounts cannot be read, edited or used as a parent by another", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    const bRent = await ownerDb.account.findFirstOrThrow({ where: { companyId: b.company.id, code: "6100" } });

    await expectAppError(getAccount(a.actor, bRent.id), "NOT_FOUND");
    await expectAppError(
      updateAccount(a.actor, bRent.id, { code: "6100", name: "Hacked", detailTypeCode: "RENT" }),
      "NOT_FOUND",
    );
    await expectAppError(
      createAccount(a.actor, { code: "6101", name: "Sub of B", detailTypeCode: "RENT", parentId: bRent.id }),
      "VALIDATION",
      "Parent account not found",
    );
    const mine = await listAccounts(a.actor, { includeInactive: true });
    expect(mine.every((acc) => acc.companyId === a.company.id)).toBe(true);
  });

  it("services: audit log and feature switches are per company", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    await setFeature(a.actor, "VAT", true, "2026-07-01");

    const bFeatures = await listFeatures(b.actor);
    expect(bFeatures.every((f) => !f.enabled)).toBe(true);
    const bAudit = await listAuditLog(b.actor);
    expect(bAudit.every((r) => r.companyId === b.company.id)).toBe(true);
    expect(bAudit.some((r) => r.action === "feature.enable")).toBe(false);
    // Same account codes can exist in both companies without clashing.
    expect(await ownerDb.account.count({ where: { code: "1200" } })).toBeGreaterThanOrEqual(2);
  });
});
