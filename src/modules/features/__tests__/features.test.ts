import { describe, expect, it } from "vitest";
import { listAccounts } from "@/modules/accounts/service";
import { listAuditLog } from "@/modules/audit/service";
import { isFeatureEnabled, listFeatures, setFeature } from "@/modules/features/service";
import { expectAppError, makeCompany } from "../../../../tests/helpers/fixtures";

describe("optional feature switches (L0)", () => {
  it("all four switches exist for Bangladesh and are OFF by default", async () => {
    const { actor } = await makeCompany();
    const features = await listFeatures(actor);
    expect(features.map((f) => f.code)).toEqual(["VAT", "VDS", "MUSHAK", "WITHHOLDING"]);
    expect(features.every((f) => f.enabled === false)).toBe(true);
    expect(await isFeatureEnabled(actor, "VAT")).toBe(false);
  });

  it("VDS and Mushak forms need VAT to be on first", async () => {
    const { actor } = await makeCompany();
    await expectAppError(setFeature(actor, "VDS", true, "2026-07-01"), "VALIDATION", "VAT");
    await expectAppError(setFeature(actor, "MUSHAK", true, "2026-07-01"), "VALIDATION", "VAT");
    await setFeature(actor, "WITHHOLDING", true, "2026-07-01"); // needs nothing
  });

  it("switching VAT on creates its accounts, dated from the effective date (L0.4)", async () => {
    const { actor } = await makeCompany();
    const before = await listAccounts(actor);
    await setFeature(actor, "VAT", true, "2026-07-01");

    const after = await listAccounts(actor);
    const added = after.filter((a) => !before.some((b) => b.id === a.id));
    expect(added.map((a) => [a.code, a.name, a.systemRole])).toEqual([
      ["1450", "Input VAT Receivable", "VAT_INPUT_RECEIVABLE"],
      ["1455", "Advance Tax (AT) Paid at Import", "VAT_ADVANCE_TAX"],
      ["1460", "VAT Current Account", "VAT_CURRENT_ACCOUNT"],
      ["2310", "Output VAT Payable", "VAT_OUTPUT_PAYABLE"],
      ["2320", "Supplementary Duty Payable", "SD_PAYABLE"],
      ["6250", "Non-rebatable Input VAT", "VAT_NON_REBATABLE"],
    ]);
    expect(added.find((a) => a.code === "2310")).toMatchObject({ accountTypeCode: "OTHER_CURRENT_LIABILITY", isCurrent: true });
    expect(added.find((a) => a.code === "6250")?.accountType.class).toBe("EXPENSE"); // non-rebatable VAT goes to expense

    const vat = (await listFeatures(actor)).find((f) => f.code === "VAT")!;
    expect(vat.enabled).toBe(true);
    expect(vat.enabledFrom?.toISOString().slice(0, 10)).toBe("2026-07-01");

    await setFeature(actor, "VDS", true, "2026-07-01");
    const names = (await listAccounts(actor)).map((a) => a.name);
    expect(names).toEqual(expect.arrayContaining(["VDS Payable", "VDS Receivable"]));
  });

  it("withholding creates Advance Income Tax and TDS Payable only", async () => {
    const { actor } = await makeCompany();
    const before = await listAccounts(actor);
    await setFeature(actor, "WITHHOLDING", true, "2026-07-01");
    const added = (await listAccounts(actor)).filter((a) => !before.some((b) => b.id === a.id));
    expect(added.map((a) => a.name).sort()).toEqual(["Advance Income Tax (AIT)", "TDS Payable"]);
    expect(added.find((a) => a.name.startsWith("Advance"))?.lineItemCode).toBe("CURRENT_TAX_ASSETS");
  });

  it("VAT cannot be switched off while VDS still depends on it", async () => {
    const { actor } = await makeCompany();
    await setFeature(actor, "VAT", true, "2026-07-01");
    await setFeature(actor, "VDS", true, "2026-07-01");
    await expectAppError(setFeature(actor, "VAT", false, "2026-12-01"), "VALIDATION", "VDS");
  });

  it("switching off keeps the accounts; switching on again creates no duplicates (L0.5)", async () => {
    const { actor } = await makeCompany();
    await setFeature(actor, "VAT", true, "2026-07-01");
    const whileOn = await listAccounts(actor, { includeInactive: true });

    await setFeature(actor, "VAT", false, "2026-12-01");
    const off = (await listFeatures(actor)).find((f) => f.code === "VAT")!;
    expect(off.enabled).toBe(false);
    expect(off.disabledFrom?.toISOString().slice(0, 10)).toBe("2026-12-01");
    const whileOff = await listAccounts(actor, { includeInactive: true });
    expect(whileOff.map((a) => a.id)).toEqual(whileOn.map((a) => a.id));
    expect(whileOff.every((a) => a.isActive)).toBe(true);

    await setFeature(actor, "VAT", true, "2027-01-01");
    expect((await listAccounts(actor, { includeInactive: true })).length).toBe(whileOn.length);
  });

  it("uses the next free code if the user already took a feature account's code", async () => {
    const { actor } = await makeCompany();
    const { createAccount } = await import("@/modules/accounts/service");
    await createAccount(actor, { code: "2310", name: "My own account", detailTypeCode: "ACCRUED_LIABILITIES" });
    await setFeature(actor, "VAT", true, "2026-07-01");
    const output = (await listAccounts(actor)).find((a) => a.systemRole === "VAT_OUTPUT_PAYABLE")!;
    expect(output.code).toBe("2311");
  });

  it("rejects repeats, bad dates and features the country pack does not have", async () => {
    const { actor } = await makeCompany();
    await expectAppError(setFeature(actor, "VAT", false, "2026-07-01"), "VALIDATION", "already off");
    await expectAppError(setFeature(actor, "VAT", true, "2026-02-31"), "VALIDATION", "valid date");
    await setFeature(actor, "VAT", true, "2026-07-01");
    await expectAppError(setFeature(actor, "VAT", true, "2026-07-01"), "VALIDATION", "already on");

    const intl = await makeCompany({ pack: "GENERIC" });
    expect(await listFeatures(intl.actor)).toEqual([]);
    await expectAppError(setFeature(intl.actor, "VAT", true, "2026-07-01"), "VALIDATION", "not available");
  });

  it("every switch change is written to the audit log", async () => {
    const { actor, userId } = await makeCompany();
    await setFeature(actor, "VAT", true, "2026-07-01");
    await setFeature(actor, "VAT", false, "2026-08-01");
    const log = (await listAuditLog(actor)).filter((r) => r.entityType === "feature");
    expect(log.map((r) => r.action)).toEqual(["feature.disable", "feature.enable"]);
    expect(log[1]).toMatchObject({ userId, oldValue: { enabled: false } });
    expect((log[1].newValue as { accountsCreated: string[] }).accountsCreated).toHaveLength(6);
  });
});
