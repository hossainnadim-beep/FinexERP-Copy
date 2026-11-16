import { describe, expect, it } from "vitest";
import { listAuditLog } from "@/modules/audit/service";
import { setFeature } from "@/modules/features/service";
import { pickRate } from "../engine/rates";
import { resolveRates } from "../engine/rates";
import { taxFeatureActiveOn } from "../common";
import { addTaxRate, createTaxCode, deleteTaxRate, getTaxCode, listTaxCodes, setTaxCodeActive, updateTaxCode, updateTaxRate } from "../codes";
import { getTaxSettings, updateTaxSettings } from "../settings";
import { withCompany } from "@/lib/db";
import { expectAppError, makeCompany, makeMember, ownerDb } from "../../../../tests/helpers/fixtures";

const std = { code: "STD", name: "Standard rate", kind: "STANDARD", scope: "BOTH" } as const;
const rate = (over: Record<string, string> = {}) => ({ component: "VAT", basis: "PERCENT", rate: "15", effectiveFrom: "2026-07-01", ...over }) as const;

async function vatCompany() {
  const c = await makeCompany();
  await setFeature(c.actor, "VAT", true, "2026-07-01");
  return c;
}

describe("tax set-up is optional (L0)", () => {
  it("is off by default: nothing can be created and nothing is active", async () => {
    const { actor } = await makeCompany();
    expect(await listTaxCodes(actor)).toEqual([]);
    await expectAppError(createTaxCode(actor, std), "VALIDATION", "Switch on VAT");
    const active = await withCompany(actor.companyId, (tx) => taxFeatureActiveOn(tx, actor.companyId, "VAT", new Date("2026-08-01T00:00:00Z")));
    expect(active).toBe(false);
  });

  it("ships with no rates and no codes when VAT is switched on", async () => {
    const { actor } = await vatCompany();
    expect(await listTaxCodes(actor)).toEqual([]);
    expect((await getTaxSettings(actor)).defaultPriceMode).toBe("EXCLUSIVE");
  });

  it("applies from the effective date; switching off keeps earlier dates active (L0.4, L0.5)", async () => {
    const { actor } = await vatCompany();
    const at = (iso: string) => withCompany(actor.companyId, (tx) => taxFeatureActiveOn(tx, actor.companyId, "VAT", new Date(`${iso}T00:00:00Z`)));
    expect(await at("2026-06-30")).toBe(false);
    expect(await at("2026-07-01")).toBe(true);
    await setFeature(actor, "VAT", false, "2026-10-01");
    expect(await at("2026-09-30")).toBe(true);
    expect(await at("2026-10-01")).toBe(false);
  });
});

describe("tax codes and rates", () => {
  it("creates, edits, lists and deactivates a code; codes are never deleted", async () => {
    const { actor, company } = await vatCompany();
    const code = await createTaxCode(actor, std);
    await updateTaxCode(actor, code.id, { ...std, name: "Standard VAT" });
    expect((await getTaxCode(actor, code.id)).name).toBe("Standard VAT");
    await setTaxCodeActive(actor, code.id, false);
    expect(await listTaxCodes(actor)).toEqual([]);
    expect((await listTaxCodes(actor, { includeInactive: true })).map((c) => c.code)).toEqual(["STD"]);
    await expectAppError(createTaxCode(actor, std), "CONFLICT", "already exists");
    const log = (await listAuditLog(actor)).filter((l) => l.entityType === "tax_code");
    expect(log.map((l) => l.action).sort()).toEqual(["tax_code.create", "tax_code.deactivate", "tax_code.update"]);
    expect(company.id).toBe(actor.companyId);
  });

  it("stores effective-dated rates and resolves the one in force", async () => {
    const { actor } = await vatCompany();
    const code = await createTaxCode(actor, std);
    await addTaxRate(actor, code.id, rate({ rate: "10", effectiveFrom: "2025-07-01", effectiveTo: "2026-06-30" }));
    await addTaxRate(actor, code.id, rate({ rate: "15", effectiveFrom: "2026-07-01" }));
    const on = (iso: string) => withCompany(actor.companyId, (tx) => resolveRates(tx, actor.companyId, code.id, new Date(`${iso}T00:00:00Z`)));
    expect((await on("2026-06-30")).vat?.rate.toFixed()).toBe("10");
    expect((await on("2026-07-01")).vat?.rate.toFixed()).toBe("15");
    await expectAppError(on("2025-06-30"), "VALIDATION", "no VAT rate in force");
  });

  it("rejects overlapping dates, in the service and in the database", async () => {
    const { actor } = await vatCompany();
    const code = await createTaxCode(actor, std);
    await addTaxRate(actor, code.id, rate());
    await expectAppError(addTaxRate(actor, code.id, rate({ rate: "12", effectiveFrom: "2026-09-01" })), "VALIDATION", "overlap");
    // SD may run alongside VAT on the same dates
    await addTaxRate(actor, code.id, rate({ component: "SD", rate: "5" }));
    // the trigger is the backstop when the service is bypassed
    await expect(
      ownerDb.taxRate.create({ data: { companyId: actor.companyId, taxCodeId: code.id, component: "VAT", rate: "9", effectiveFrom: new Date("2027-01-01T00:00:00Z") } }),
    ).rejects.toThrow(/overlap/);
  });

  it("the database rejects a percentage above 100 and an end before the start", async () => {
    const { actor } = await vatCompany();
    const code = await createTaxCode(actor, std);
    const base = { companyId: actor.companyId, taxCodeId: code.id, component: "VAT" as const, effectiveFrom: new Date("2026-07-01T00:00:00Z") };
    await expect(ownerDb.taxRate.create({ data: { ...base, rate: "101" } })).rejects.toThrow();
    await expect(ownerDb.taxRate.create({ data: { ...base, rate: "5", effectiveTo: new Date("2026-06-01T00:00:00Z") } })).rejects.toThrow();
    await expectAppError(addTaxRate(actor, code.id, rate({ rate: "150" })), "VALIDATION", "more than 100");
  });

  it("zero-rated and exempt codes carry no rate", async () => {
    const { actor } = await vatCompany();
    const zero = await createTaxCode(actor, { code: "EXP", name: "Export (zero-rated)", kind: "ZERO_RATED", scope: "SALES" });
    await expectAppError(addTaxRate(actor, zero.id, rate({ rate: "0" })), "VALIDATION", "carries no rate");
    const r = await withCompany(actor.companyId, (tx) => resolveRates(tx, actor.companyId, zero.id, new Date("2026-08-01T00:00:00Z")));
    expect(r).toEqual({ vat: null, sd: null });
    // a code that has rates cannot be turned into zero-rated
    const std2 = await createTaxCode(actor, { ...std, code: "S2" });
    await addTaxRate(actor, std2.id, rate());
    await expectAppError(updateTaxCode(actor, std2.id, { ...std, code: "S2", kind: "EXEMPT" }), "VALIDATION", "Remove the rates");
  });

  it("edits and removes a rate, with an audit trail", async () => {
    const { actor } = await vatCompany();
    const code = await createTaxCode(actor, std);
    const r = await addTaxRate(actor, code.id, rate());
    const edited = await updateTaxRate(actor, r.id, rate({ rate: "12.5", legalRef: "Test ref" }));
    expect(edited.rate.toFixed()).toBe("12.5");
    await deleteTaxRate(actor, r.id);
    expect((await getTaxCode(actor, code.id)).rates).toEqual([]);
    const log = (await listAuditLog(actor)).filter((l) => l.entityType === "tax_rate");
    expect(log.map((l) => l.action).sort()).toEqual(["tax_rate.create", "tax_rate.delete", "tax_rate.update"]);
  });

  it("pickRate is exported for the document engine", () => {
    expect(typeof pickRate).toBe("function");
  });
});

describe("permissions and isolation", () => {
  it("Standard and View-only users can view but not change tax set-up", async () => {
    const { actor } = await vatCompany();
    const code = await createTaxCode(actor, std);
    const standard = await makeMember(actor, "STANDARD");
    const viewer = await makeMember(actor, "VIEW_ONLY");
    expect((await listTaxCodes(viewer)).map((c) => c.code)).toEqual(["STD"]);
    await expectAppError(createTaxCode(standard, { ...std, code: "X" }), "FORBIDDEN");
    await expectAppError(addTaxRate(viewer, code.id, rate()), "FORBIDDEN");
    await expectAppError(updateTaxSettings(standard, { taxReportingBasis: "ACCRUAL", defaultPriceMode: "INCLUSIVE" }), "FORBIDDEN");
    const accountant = await makeMember(actor, "ACCOUNTANT");
    await updateTaxSettings(accountant, { taxReportingBasis: "ACCRUAL", defaultPriceMode: "INCLUSIVE" });
    expect((await getTaxSettings(actor)).defaultPriceMode).toBe("INCLUSIVE");
  });

  it("one company cannot see or use another company's tax codes", async () => {
    const a = await vatCompany();
    const b = await vatCompany();
    const code = await createTaxCode(a.actor, std);
    expect(await listTaxCodes(b.actor)).toEqual([]);
    await expectAppError(getTaxCode(b.actor, code.id), "NOT_FOUND");
    await expectAppError(addTaxRate(b.actor, code.id, rate()), "NOT_FOUND");
  });

  it("cash-basis tax reporting is not available yet (H10)", async () => {
    const { actor } = await vatCompany();
    await expectAppError(updateTaxSettings(actor, { taxReportingBasis: "CASH" as never, defaultPriceMode: "EXCLUSIVE" }), "VALIDATION", "accrual");
  });
});
