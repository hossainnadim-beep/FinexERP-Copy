import { beforeAll, describe, expect, it } from "vitest";
import { getPack } from "@/localisation";
import {
  createAccount,
  listAccounts,
  setAccountActive,
  updateAccount,
} from "@/modules/accounts/service";
import { REQUIRED_SYSTEM_ROLES } from "@/modules/accounts/reference-data";
import { listAuditLog } from "@/modules/audit/service";
import { expectAppError, makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";

type Ctx = Awaited<ReturnType<typeof makeCompany>>;

describe("Chart of Accounts", () => {
  let bd: Ctx;
  beforeAll(async () => {
    bd = await makeCompany({ pack: "BD" });
  });

  describe("default Bangladesh template", () => {
    it("creates every template account in the home currency", async () => {
      const accounts = await listAccounts(bd.actor);
      const template = getPack("BD").coaTemplate;
      expect(accounts.map((a) => a.code)).toEqual(template.map((t) => t.code).sort());
      expect(accounts.every((a) => a.currency === "BDT" && a.isActive)).toBe(true);
      expect(accounts.map((a) => a.name)).toEqual(expect.arrayContaining(["bKash", "Nagad", "Rocket"]));
    });

    it("creates all system accounts automatically (D3)", async () => {
      const accounts = await listAccounts(bd.actor);
      const roles = accounts.map((a) => a.systemRole).filter(Boolean).sort();
      expect(roles).toEqual([...REQUIRED_SYSTEM_ROLES].sort());
      const byRole = (r: string) => accounts.find((a) => a.systemRole === r)!;
      expect(byRole("ACCOUNTS_RECEIVABLE").accountTypeCode).toBe("ACCOUNTS_RECEIVABLE");
      expect(byRole("ACCOUNTS_PAYABLE").accountTypeCode).toBe("ACCOUNTS_PAYABLE");
      expect(byRole("RETAINED_EARNINGS").accountTypeCode).toBe("EQUITY");
      expect(byRole("OPENING_BALANCE_EQUITY").accountTypeCode).toBe("EQUITY");
      expect(byRole("ROUNDING").name).toBe("Rounding Differences");
    });

    it("contains NO VAT, VDS or withholding accounts while the switches are off (D3, L6)", async () => {
      const accounts = await listAccounts(bd.actor, { includeInactive: true });
      const taxLike = accounts.filter((a) => /\b(VAT|VDS|TDS|AIT|Supplementary Duty|Mushak)\b/i.test(a.name));
      expect(taxLike).toEqual([]);
    });

    it("maps every account to a statement line, current/non-current, nature and cash flow class (D2)", async () => {
      const accounts = await listAccounts(bd.actor);
      for (const a of accounts) {
        const cls = a.accountType.class;
        const label = `${a.code} ${a.name}`;
        if (cls === "ASSET" || cls === "LIABILITY") {
          expect(a.lineItem.statement, label).toBe("SFP");
          expect(a.isCurrent, label).not.toBeNull();
        } else if (cls === "EQUITY") {
          expect(a.lineItem.statement, label).toBe("SFP");
          expect(a.isCurrent, label).toBeNull();
        } else {
          expect(["PL", "OCI"], label).toContain(a.lineItem.statement);
          expect(a.isCurrent, label).toBeNull();
        }
        expect(a.expenseNatureCode !== null, label).toBe(cls === "EXPENSE");
        expect(a.cashflowClass, label).toBeTruthy();
      }
      const byCode = (c: string) => accounts.find((a) => a.code === c)!;
      expect(byCode("1100").cashflowClass).toBe("CASH_EQUIVALENT");
      expect(byCode("1110").lineItemCode).toBe("CASH_AND_CASH_EQUIVALENTS"); // bKash is a bank-type account
      expect(byCode("1500").isCurrent).toBe(false);
      expect(byCode("1200").isCurrent).toBe(true);
      expect(byCode("2600")).toMatchObject({ isCurrent: false, lineItemCode: "BORROWINGS", cashflowClass: "FINANCING" });
      expect(byCode("4000").lineItemCode).toBe("REVENUE");
      expect(byCode("5000").lineItemCode).toBe("COST_OF_SALES");
      expect(byCode("6400").lineItemCode).toBe("DISTRIBUTION_COSTS");
      expect(byCode("6000")).toMatchObject({ lineItemCode: "ADMINISTRATIVE_EXPENSES", expenseNatureCode: "EMPLOYEE_BENEFITS" });
      expect(byCode("6300").expenseNatureCode).toBe("DEPRECIATION");
      expect(byCode("8000").lineItemCode).toBe("FINANCE_COSTS");
      expect(byCode("8900").lineItemCode).toBe("INCOME_TAX_EXPENSE");
    });

    it("flags contra accounts, which carry the opposite normal balance (B)", async () => {
      const accounts = await listAccounts(bd.actor);
      const contra = accounts.filter((a) => a.isContra).map((a) => a.name).sort();
      expect(contra).toEqual([
        "Accumulated Amortisation",
        "Accumulated Depreciation",
        "Allowance for Expected Credit Losses",
        "Dividends Declared",
        "Owner's Drawings",
        "Sales Discounts",
        "Sales Returns and Allowances",
      ]);
      // Normal balance by type: assets/expenses debit; liabilities/equity/income credit.
      for (const a of accounts) {
        const expected = ["ASSET", "EXPENSE"].includes(a.accountType.class) ? "DEBIT" : "CREDIT";
        expect(a.accountType.normalBalance, a.name).toBe(expected);
      }
    });

    it("the generic pack gives an international company USD, Jan–Dec and no Bangladesh accounts", async () => {
      const intl = await makeCompany({ pack: "GENERIC" });
      expect(intl.company).toMatchObject({ homeCurrency: "USD", fiscalYearStartMonth: 1, numberFormat: "INTERNATIONAL" });
      const names = (await listAccounts(intl.actor)).map((a) => a.name);
      expect(names).not.toContain("bKash");
      expect(names).toContain("Accounts Receivable");
    });
  });

  describe("creating and editing", () => {
    it("derives the account type and default mapping from the detail type", async () => {
      const a = await createAccount(bd.actor, { code: "1105", name: "Bank – Savings", detailTypeCode: "SAVINGS_ACCOUNT" });
      expect(a).toMatchObject({
        accountTypeCode: "BANK", lineItemCode: "CASH_AND_CASH_EQUIVALENTS", isCurrent: true,
        cashflowClass: "CASH_EQUIVALENT", currency: "BDT", isContra: false, systemRole: null,
      });
    });

    it("lets the mapping be overridden, e.g. a long-term loan's current portion", async () => {
      const a = await createAccount(bd.actor, {
        code: "2610", name: "Term Loan – Current Portion", detailTypeCode: "LONG_TERM_BORROWINGS", isCurrent: true,
      });
      expect(a).toMatchObject({ isCurrent: true, lineItemCode: "BORROWINGS" });
    });

    it("rejects a duplicate code, blank fields and unknown detail types", async () => {
      await expectAppError(createAccount(bd.actor, { code: "1200", name: "Dup", detailTypeCode: "RENT" }), "CONFLICT");
      await expectAppError(createAccount(bd.actor, { code: " ", name: "No code", detailTypeCode: "RENT" }), "VALIDATION");
      await expectAppError(createAccount(bd.actor, { code: "6999", name: "", detailTypeCode: "RENT" }), "VALIDATION");
      await expectAppError(createAccount(bd.actor, { code: "6999", name: "X", detailTypeCode: "NOPE" }), "VALIDATION");
    });

    it("rejects a mapping that puts an account on the wrong statement", async () => {
      await expectAppError(
        createAccount(bd.actor, { code: "6998", name: "Bad", detailTypeCode: "RENT", lineItemCode: "PPE" }),
        "VALIDATION",
        "Profit or Loss",
      );
      await expectAppError(
        createAccount(bd.actor, { code: "1998", name: "Bad", detailTypeCode: "LAND", lineItemCode: "REVENUE" }),
        "VALIDATION",
        "Statement of Financial Position",
      );
      await expectAppError(
        createAccount(bd.actor, { code: "2998", name: "Bad", detailTypeCode: "ACCRUED_LIABILITIES", cashflowClass: "CASH_EQUIVALENT" }),
        "VALIDATION",
      );
    });

    it("sub-accounts must share the parent's type and cannot form a loop", async () => {
      const accounts = await listAccounts(bd.actor);
      const rent = accounts.find((a) => a.code === "6100")!;
      const bank = accounts.find((a) => a.code === "1100")!;

      const sub = await createAccount(bd.actor, { code: "6101", name: "Rent – Office", detailTypeCode: "RENT", parentId: rent.id });
      expect(sub.parentId).toBe(rent.id);

      await expectAppError(
        createAccount(bd.actor, { code: "6102", name: "Wrong type", detailTypeCode: "RENT", parentId: bank.id }),
        "VALIDATION",
        "same account type",
      );
      await expectAppError(
        updateAccount(bd.actor, rent.id, { code: "6100", name: "Rent", detailTypeCode: "RENT", parentId: sub.id }),
        "VALIDATION",
        "own parent",
      );
      await expectAppError(
        updateAccount(bd.actor, rent.id, { code: "6100", name: "Rent", detailTypeCode: "RENT", parentId: rent.id }),
        "VALIDATION",
      );
      // A parent with sub-accounts cannot switch to another account type.
      await expectAppError(
        updateAccount(bd.actor, rent.id, { code: "6100", name: "Rent", detailTypeCode: "PREPAID_EXPENSES" }),
        "VALIDATION",
        "sub-accounts",
      );
    });

    it("records old and new values in the audit log when an account is edited", async () => {
      const a = await createAccount(bd.actor, { code: "6905", name: "Old name", detailTypeCode: "OFFICE_EXPENSES" });
      await updateAccount(bd.actor, a.id, { code: "6905", name: "New name", detailTypeCode: "OFFICE_EXPENSES" });
      const log = (await listAuditLog(bd.actor)).filter((r) => r.entityId === a.id);
      expect(log.map((r) => r.action)).toEqual(["account.update", "account.create"]);
      expect(log[0]).toMatchObject({ userId: bd.userId, oldValue: { name: "Old name" }, newValue: { name: "New name" } });
    });
  });

  describe("system accounts and deactivation (D3, D4)", () => {
    it("a system account cannot be made inactive or re-typed through the app", async () => {
      const ar = (await listAccounts(bd.actor)).find((a) => a.systemRole === "ACCOUNTS_RECEIVABLE")!;
      await expectAppError(setAccountActive(bd.actor, ar.id, false), "VALIDATION", "System accounts");
      await expectAppError(
        updateAccount(bd.actor, ar.id, { code: ar.code, name: ar.name, detailTypeCode: "OTHER_RECEIVABLES" }),
        "VALIDATION",
        "system account",
      );
      // Renaming and renumbering a system account IS allowed (as in QBO).
      const renamed = await updateAccount(bd.actor, ar.id, { code: "1201", name: "Trade Debtors", detailTypeCode: "ACCOUNTS_RECEIVABLE" });
      expect(renamed).toMatchObject({ code: "1201", name: "Trade Debtors", systemRole: "ACCOUNTS_RECEIVABLE" });
    });

    it("the DATABASE itself refuses to delete, deactivate or re-role a system account", async () => {
      const ap = await ownerDb.account.findFirstOrThrow({ where: { companyId: bd.company.id, systemRole: "ACCOUNTS_PAYABLE" } });
      await expect(ownerDb.account.delete({ where: { id: ap.id } })).rejects.toThrow(/cannot be deleted/);
      await expect(ownerDb.account.update({ where: { id: ap.id }, data: { isActive: false } })).rejects.toThrow(/cannot be deactivated/);
      await expect(ownerDb.account.update({ where: { id: ap.id }, data: { systemRole: null } })).rejects.toThrow(/cannot be changed/);
      await expect(ownerDb.account.update({ where: { id: ap.id }, data: { accountTypeCode: "EXPENSE" } })).rejects.toThrow(/cannot be changed/);
    });

    it("only one account per company can hold a system role", async () => {
      await expect(
        ownerDb.$executeRaw`UPDATE accounts SET system_role = 'ACCOUNTS_PAYABLE'
                            WHERE company_id = ${bd.company.id}::uuid AND code = '6110'`,
      ).rejects.toThrow(/unique/i);
    });

    it("an ordinary account is made inactive, not deleted, and can be reactivated", async () => {
      const a = await createAccount(bd.actor, { code: "6906", name: "Temp", detailTypeCode: "OFFICE_EXPENSES" });
      await setAccountActive(bd.actor, a.id, false);
      expect((await listAccounts(bd.actor)).some((x) => x.id === a.id)).toBe(false);
      const all = await listAccounts(bd.actor, { includeInactive: true });
      expect(all.find((x) => x.id === a.id)?.isActive).toBe(false); // still there
      await setAccountActive(bd.actor, a.id, true);
      expect((await listAccounts(bd.actor)).some((x) => x.id === a.id)).toBe(true);
      const actions = (await listAuditLog(bd.actor)).filter((r) => r.entityId === a.id).map((r) => r.action);
      expect(actions).toEqual(["account.activate", "account.deactivate", "account.create"]);
    });

    it("a parent cannot be made inactive while it has active sub-accounts", async () => {
      const parent = await createAccount(bd.actor, { code: "6910", name: "Parent", detailTypeCode: "OFFICE_EXPENSES" });
      const child = await createAccount(bd.actor, { code: "6911", name: "Child", detailTypeCode: "OFFICE_EXPENSES", parentId: parent.id });
      await expectAppError(setAccountActive(bd.actor, parent.id, false), "VALIDATION", "sub-accounts");
      await setAccountActive(bd.actor, child.id, false);
      await setAccountActive(bd.actor, parent.id, false);
      await expectAppError(setAccountActive(bd.actor, child.id, true), "VALIDATION", "parent");
    });
  });
});
