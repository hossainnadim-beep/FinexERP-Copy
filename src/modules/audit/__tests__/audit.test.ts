import { describe, expect, it } from "vitest";
import { withCompany } from "@/lib/db";
import { listAuditLog } from "@/modules/audit/service";
import { makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";

describe("audit log (A7)", () => {
  it("records who created the company and when", async () => {
    const { actor, userId, company } = await makeCompany();
    const log = await listAuditLog(actor);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: "company.create", userId, companyId: company.id, entityId: company.id });
    expect(Date.now() - log[0].at.getTime()).toBeLessThan(60_000);
  });

  it("is append-only: the database rejects UPDATE and DELETE, even from the owner", async () => {
    const { company } = await makeCompany();
    const row = await ownerDb.auditLog.findFirstOrThrow({ where: { companyId: company.id } });
    await expect(ownerDb.auditLog.update({ where: { id: row.id }, data: { summary: "tampered" } })).rejects.toThrow(/append-only/);
    await expect(ownerDb.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
  });

  it("the app's database role has no UPDATE or DELETE privilege on it at all", async () => {
    const { company } = await makeCompany();
    await expect(
      withCompany(company.id, (tx) => tx.auditLog.updateMany({ data: { summary: "tampered" } })),
    ).rejects.toThrow(/permission denied/i);
    await expect(withCompany(company.id, (tx) => tx.auditLog.deleteMany())).rejects.toThrow(/permission denied/i);
  });
});
