import { describe, expect, it } from "vitest";
import { makeCompany, expectAppError } from "../../../../../tests/helpers/fixtures";
import {
  createChallan,
  getChallan,
  listChallans,
  updateChallan,
  voidChallan,
  linkCertificatesToChallan,
  unlinkCertificateFromChallan,
} from "../service";

describe("Treasury Challans Service", () => {
  it("creates, retrieves, and lists treasury challans with audit trail", async () => {
    const { actor } = await makeCompany({ pack: "BD" });

    const challan = await createChallan(actor, {
      challanNo: "TR-2026-11-0001",
      challanDate: "2026-11-15",
      bankName: "Sonali Bank PLC",
      branchName: "Local Office",
      district: "Dhaka",
      economicCode: "1/1133/0010/0311",
      taxType: "VAT",
      taxPeriod: "2026-11",
      amount: "45000.00",
      description: "Monthly VAT deposit",
    });

    expect(challan.id).toBeDefined();
    expect(challan.challanNo).toBe("TR-2026-11-0001");
    expect(challan.taxType).toBe("VAT");

    const fetched = await getChallan(actor, challan.id);
    expect(fetched.challanNo).toBe("TR-2026-11-0001");
    expect(fetched.amount).toBe("45000.00");
    expect(fetched.status).toBe("SUBMITTED");
    expect(fetched.certificates).toHaveLength(0);

    const list = await listChallans(actor, { taxType: "VAT" });
    expect(list.length).toBeGreaterThanOrEqual(1);
    expect(list.some((c) => c.challanNo === "TR-2026-11-0001")).toBe(true);
  });

  it("prevents duplicate challanNo for the same taxType within the company", async () => {
    const { actor } = await makeCompany({ pack: "BD" });

    await createChallan(actor, {
      challanNo: "TR-UNIQUE-001",
      challanDate: "2026-11-10",
      bankName: "Bangladesh Bank",
      economicCode: "1/1133/0010/0311",
      taxType: "VAT",
      taxPeriod: "2026-11",
      amount: "10000.00",
    });

    await expectAppError(
      createChallan(actor, {
        challanNo: "TR-UNIQUE-001",
        challanDate: "2026-11-12",
        bankName: "Sonali Bank",
        economicCode: "1/1133/0010/0311",
        taxType: "VAT",
        taxPeriod: "2026-11",
        amount: "15000.00",
      }),
      "VALIDATION",
      "already exists",
    );
  });

  it("updates and voids a treasury challan cleanly", async () => {
    const { actor } = await makeCompany({ pack: "BD" });

    const challan = await createChallan(actor, {
      challanNo: "TR-2026-11-0099",
      challanDate: "2026-11-18",
      bankName: "Sonali Bank PLC",
      economicCode: "1/1141/0010/0111",
      taxType: "TDS",
      taxPeriod: "2026-11",
      amount: "5000.00",
    });

    const updated = await updateChallan(actor, challan.id, {
      amount: "5500.00",
      description: "Adjusted TDS amount",
    });
    expect(updated.amount.toFixed(2)).toBe("5500.00");

    const voided = await voidChallan(actor, challan.id);
    expect(voided.status).toBe("VOID");

    await expectAppError(
      updateChallan(actor, challan.id, { amount: "6000.00" }),
      "VALIDATION",
      "voided",
    );
  });
});
