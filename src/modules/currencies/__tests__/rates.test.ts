import { describe, expect, it, beforeAll } from "vitest";
import { makeCompany, ownerDb } from "../../../../tests/helpers/fixtures";
import type { Actor } from "@/lib/rbac";
import { getExchangeRate, setExchangeRate, listExchangeRates } from "../rates";

describe("Currency & Exchange Rates Engine", () => {
  let actor: Actor;
  let companyId: string;

  beforeAll(async () => {
    const c = await makeCompany();
    actor = c.actor;
    companyId = c.company.id;
  });

  it("returns 1 for identical currencies without database lookup", async () => {
    const rate = await getExchangeRate(ownerDb, companyId, "BDT", "BDT", "2026-06-01");
    expect(rate?.toFixed(2)).toBe("1.00");
  });

  it("sets, inverts, and resolves historical exchange rates with date fallback", async () => {
    // 1. Set USD -> BDT rate on 2026-06-01 to 120.00
    await setExchangeRate(actor, {
      fromCurrency: "USD",
      toCurrency: "BDT",
      rateDate: "2026-06-01",
      rate: "120.00000000",
      source: "CENTRAL_BANK",
    });

    // 2. Exact date query
    const rateExact = await getExchangeRate(ownerDb, companyId, "USD", "BDT", "2026-06-01");
    expect(rateExact?.toFixed(2)).toBe("120.00");

    // 3. Fallback date query: query on 2026-06-15 uses latest rate as of that date
    const rateFallback = await getExchangeRate(ownerDb, companyId, "USD", "BDT", "2026-06-15");
    expect(rateFallback?.toFixed(2)).toBe("120.00");

    // 4. Inverted rate query: BDT -> USD should be 1 / 120 = 0.00833333
    const rateInverted = await getExchangeRate(ownerDb, companyId, "BDT", "USD", "2026-06-01");
    expect(rateInverted?.toFixed(8)).toBe("0.00833333");

    // 5. Update rate on 2026-06-20 to 125.00
    await setExchangeRate(actor, {
      fromCurrency: "USD",
      toCurrency: "BDT",
      rateDate: "2026-06-20",
      rate: "125.00000000",
    });

    // Query on 2026-06-10 still gets 120.00
    const rateBefore = await getExchangeRate(ownerDb, companyId, "USD", "BDT", "2026-06-10");
    expect(rateBefore?.toFixed(2)).toBe("120.00");

    // Query on 2026-06-25 gets new rate 125.00
    const rateAfter = await getExchangeRate(ownerDb, companyId, "USD", "BDT", "2026-06-25");
    expect(rateAfter?.toFixed(2)).toBe("125.00");

    // 6. List rates
    const list = await listExchangeRates(actor, { fromCurrency: "USD" });
    expect(list.length).toBeGreaterThanOrEqual(2);
  });
});
