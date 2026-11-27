import { beforeAll, describe, expect, it } from "vitest";
import { can, type Actor, type Permission, type Role } from "@/lib/rbac";
import { createAccount, listAccounts, setAccountActive } from "@/modules/accounts/service";
import { listAuditLog } from "@/modules/audit/service";
import { updateCompanySettings } from "@/modules/companies/service";
import { setFeature } from "@/modules/features/service";
import { addMember, listMembers } from "@/modules/users/service";
import { expectAppError, makeCompany, makeMember, uniqueEmail } from "../../../tests/helpers/fixtures";

describe("role permissions", () => {
  it("permission matrix", () => {
    const expected: Record<Permission, Role[]> = {
      "company.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "company.settings.edit": ["ADMIN"],
      "users.view": ["ADMIN", "ACCOUNTANT"],
      "users.manage": ["ADMIN"],
      "features.manage": ["ADMIN"],
      "accounts.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "accounts.manage": ["ADMIN", "ACCOUNTANT"],
      "audit.view": ["ADMIN", "ACCOUNTANT"],
      "journals.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "journals.manage": ["ADMIN", "ACCOUNTANT"],
      "reports.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "reports.manage": ["ADMIN", "ACCOUNTANT"],
      "reports.export": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "closing.manage": ["ADMIN"],
      "closing.override": ["ADMIN"],
      "integrity.view": ["ADMIN", "ACCOUNTANT"],
      "sales.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "sales.manage": ["ADMIN", "ACCOUNTANT", "STANDARD"],
      "purchases.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "purchases.manage": ["ADMIN", "ACCOUNTANT", "STANDARD"],
      "banking.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "banking.manage": ["ADMIN", "ACCOUNTANT", "STANDARD"],
      "banking.reconcile": ["ADMIN", "ACCOUNTANT"],
      "banking.rules": ["ADMIN", "ACCOUNTANT"],
      "tax.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "tax.manage": ["ADMIN", "ACCOUNTANT"],
      "budgets.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
      "budgets.manage": ["ADMIN", "ACCOUNTANT"],
    };
    for (const [permission, roles] of Object.entries(expected)) {
      for (const role of ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"] as Role[]) {
        expect(can(role, permission as Permission), `${role} ${permission}`).toBe(roles.includes(role));
      }
    }
  });

  describe("enforced inside the services", () => {
    let admin: Actor, accountant: Actor, standard: Actor, viewer: Actor;
    const settings = {
      name: "Renamed", fiscalYearStartMonth: 7, accountingMethod: "ACCRUAL", numberFormat: "SOUTH_ASIAN",
      dateFormat: "DD/MM/YYYY", expenseAnalysis: "FUNCTION", ociPresentation: "SINGLE_STATEMENT",
      interestPaidClass: "OPERATING", interestReceivedClass: "INVESTING",
      dividendsReceivedClass: "INVESTING", dividendsPaidClass: "FINANCING",
    } as const;

    beforeAll(async () => {
      admin = (await makeCompany()).actor;
      accountant = await makeMember(admin, "ACCOUNTANT");
      standard = await makeMember(admin, "STANDARD");
      viewer = await makeMember(admin, "VIEW_ONLY");
    });

    it("everyone can view the Chart of Accounts", async () => {
      for (const actor of [admin, accountant, standard, viewer]) {
        expect((await listAccounts(actor)).length).toBeGreaterThan(0);
      }
    });

    it("only Admin and Accountant can change the Chart of Accounts", async () => {
      const acc = await createAccount(accountant, { code: "6901", name: "By accountant", detailTypeCode: "RENT" });
      for (const actor of [standard, viewer]) {
        await expectAppError(
          createAccount(actor, { code: "6902", name: "Nope", detailTypeCode: "RENT" }),
          "FORBIDDEN",
        );
        await expectAppError(setAccountActive(actor, acc.id, false), "FORBIDDEN");
      }
    });

    it("only Admin can change settings, users and feature switches", async () => {
      for (const actor of [accountant, standard, viewer]) {
        await expectAppError(updateCompanySettings(actor, settings), "FORBIDDEN");
        await expectAppError(setFeature(actor, "VAT", true, "2026-07-01"), "FORBIDDEN");
        await expectAppError(
          addMember(actor, { email: uniqueEmail(), name: "X", role: "ADMIN", password: "long-enough-password" }),
          "FORBIDDEN",
        );
      }
      await updateCompanySettings(admin, settings);
    });

    it("Standard and View-only users cannot see users or the audit log", async () => {
      for (const actor of [standard, viewer]) {
        await expectAppError(listMembers(actor), "FORBIDDEN");
        await expectAppError(listAuditLog(actor), "FORBIDDEN");
      }
      expect((await listMembers(accountant)).length).toBe(4);
      expect((await listAuditLog(accountant)).length).toBeGreaterThan(0);
    });
  });
});
