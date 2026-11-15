import { describe, expect, it } from "vitest";
import { listAuditLog } from "@/modules/audit/service";
import { createCompany, getCompany, updateCompanySettings, type CompanySettingsInput } from "@/modules/companies/service";
import { expectAppError, makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";

const base: CompanySettingsInput = {
  name: "Dhaka Traders Ltd", fiscalYearStartMonth: 7, accountingMethod: "ACCRUAL", numberFormat: "SOUTH_ASIAN",
  dateFormat: "DD/MM/YYYY", expenseAnalysis: "FUNCTION", ociPresentation: "SINGLE_STATEMENT",
  interestPaidClass: "OPERATING", interestReceivedClass: "INVESTING",
  dividendsReceivedClass: "INVESTING", dividendsPaidClass: "FINANCING",
};

describe("company setup and settings", () => {
  it("a Bangladesh company gets the L1 defaults", async () => {
    const { company } = await makeCompany({ pack: "BD" });
    expect(company).toMatchObject({
      countryPack: "BD", homeCurrency: "BDT", fiscalYearStartMonth: 7, numberFormat: "SOUTH_ASIAN",
      dateFormat: "DD/MM/YYYY", accountingMethod: "ACCRUAL", expenseAnalysis: "FUNCTION",
      // IAS 7 default policy (G5)
      interestPaidClass: "OPERATING", interestReceivedClass: "INVESTING",
      dividendsReceivedClass: "INVESTING", dividendsPaidClass: "FINANCING",
      // registration details start empty and are optional
      bin: null, etin: null, rjscNo: null, tradeLicence: null, vatCircle: null, taxCircle: null,
    });
  });

  it("allows a January–December fiscal year at creation", async () => {
    const { userId } = await makeCompany();
    const bank = await createCompany(userId, { name: "A Bank Ltd", countryPack: "BD", fiscalYearStartMonth: 1 });
    expect(bank.fiscalYearStartMonth).toBe(1);
    await expectAppError(createCompany(userId, { name: "Bad", countryPack: "BD", fiscalYearStartMonth: 13 }), "VALIDATION");
    await expectAppError(createCompany(userId, { name: "Bad", countryPack: "XX" }), "VALIDATION", "country pack");
    await expectAppError(createCompany(userId, { name: "  ", countryPack: "BD" }), "VALIDATION");
  });

  it("saves settings, with registration numbers optional, and audits old and new values", async () => {
    const { actor } = await makeCompany({ name: "Old Name" });
    await updateCompanySettings(actor, { ...base, accountingMethod: "CASH", bin: "000123456-0101", etin: "" });
    const company = await getCompany(actor);
    expect(company).toMatchObject({ name: "Dhaka Traders Ltd", accountingMethod: "CASH", bin: "000123456-0101", etin: null });

    const [entry] = await listAuditLog(actor);
    expect(entry.action).toBe("company.settings.update");
    expect(entry.oldValue).toEqual({ name: "Old Name", accountingMethod: "ACCRUAL", bin: null });
    expect(entry.newValue).toEqual({ name: "Dhaka Traders Ltd", accountingMethod: "CASH", bin: "000123456-0101" });

    // Saving the same values again writes no audit entry.
    await updateCompanySettings(actor, { ...base, accountingMethod: "CASH", bin: "000123456-0101" });
    expect((await listAuditLog(actor)).filter((r) => r.action === "company.settings.update")).toHaveLength(1);
  });

  it("rejects invalid settings", async () => {
    const { actor } = await makeCompany();
    await expectAppError(updateCompanySettings(actor, { ...base, fiscalYearStartMonth: 0 }), "VALIDATION");
    await expectAppError(updateCompanySettings(actor, { ...base, name: "" }), "VALIDATION");
    await expectAppError(
      updateCompanySettings(actor, { ...base, interestPaidClass: "CASH_EQUIVALENT" as never }),
      "VALIDATION",
    );
    await expectAppError(updateCompanySettings(actor, { ...base, dateFormat: "YY-M-D" as never }), "VALIDATION");
  });

  it("the database also rejects an impossible fiscal month or cash flow policy", async () => {
    const { company } = await makeCompany();
    await expect(ownerDb.company.update({ where: { id: company.id }, data: { fiscalYearStartMonth: 13 } })).rejects.toThrow(/check/i);
    await expect(ownerDb.company.update({ where: { id: company.id }, data: { dividendsPaidClass: "CASH_EQUIVALENT" } })).rejects.toThrow(/check/i);
  });
});
