import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { Decimal, parseAmount } from "@/ledger/money";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { COMMON_CURRENCIES, type CurrencyInfo } from "./currencies";

export { COMMON_CURRENCIES, type CurrencyInfo };

const exchangeRateSchema = z.object({
  fromCurrency: z.string().trim().length(3, "From currency must be a 3-letter code").toUpperCase(),
  toCurrency: z.string().trim().length(3, "To currency must be a 3-letter code").toUpperCase(),
  rateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date YYYY-MM-DD"),
  rate: z.string().trim().min(1, "Rate is required"),
  source: z.string().trim().max(40).optional(),
});
export type ExchangeRateInput = z.input<typeof exchangeRateSchema>;

/**
 * Returns the effective exchange rate between two currencies on a given date.
 * If fromCurrency === toCurrency, returns 1.
 * Looks up direct rate (from -> to), then inverted rate (to -> from).
 */
export async function getExchangeRate(
  tx: Tx,
  companyId: string,
  fromCurrency: string,
  toCurrency: string,
  date: string,
): Promise<Decimal | null> {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();

  if (from === to) return new Decimal(1);

  const targetDate = parseISODate(date);

  // 1. Direct rate
  const direct = await tx.exchangeRate.findFirst({
    where: {
      companyId,
      fromCurrency: from,
      toCurrency: to,
      rateDate: { lte: targetDate },
    },
    orderBy: { rateDate: "desc" },
  });

  if (direct) {
    return new Decimal(direct.rate.toString());
  }

  // 2. Inverted rate
  const inverted = await tx.exchangeRate.findFirst({
    where: {
      companyId,
      fromCurrency: to,
      toCurrency: from,
      rateDate: { lte: targetDate },
    },
    orderBy: { rateDate: "desc" },
  });

  if (inverted) {
    const invRate = new Decimal(inverted.rate.toString());
    if (!invRate.isZero()) {
      return new Decimal(1).dividedBy(invRate).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
    }
  }

  return null;
}

/**
 * Sets or updates an exchange rate for a company.
 */
export async function setExchangeRate(actor: Actor, input: ExchangeRateInput) {
  assertCan(actor, "closing.manage"); // Setting company reference FX rates requires admin privilege
  const parsed = exchangeRateSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;

  if (data.fromCurrency === data.toCurrency) {
    throw validation("From currency and To currency cannot be the same.");
  }

  const rateValue = parseAmount(data.rate, { maxDecimals: 8, label: "Exchange rate" });
  if (rateValue.lte(0)) {
    throw validation("Exchange rate must be greater than zero.");
  }

  const dateObj = parseISODate(data.rateDate);

  return withCompany(actor.companyId, async (tx) => {
    const rateRecord = await tx.exchangeRate.upsert({
      where: {
        companyId_fromCurrency_toCurrency_rateDate: {
          companyId: actor.companyId,
          fromCurrency: data.fromCurrency,
          toCurrency: data.toCurrency,
          rateDate: dateObj,
        },
      },
      create: {
        companyId: actor.companyId,
        fromCurrency: data.fromCurrency,
        toCurrency: data.toCurrency,
        rateDate: dateObj,
        rate: rateValue,
        source: data.source || "MANUAL",
      },
      update: {
        rate: rateValue,
        source: data.source || "MANUAL",
      },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "exchange_rate.set",
      entityType: "exchange_rate",
      entityId: rateRecord.id,
      summary: `Set FX rate ${data.fromCurrency}/${data.toCurrency} = ${rateValue.toFixed(8)} for ${data.rateDate}`,
      newValue: {
        from: data.fromCurrency,
        to: data.toCurrency,
        date: data.rateDate,
        rate: rateValue.toFixed(8),
      },
    });

    return rateRecord;
  });
}

/**
 * Lists historical exchange rates recorded for the company.
 */
export async function listExchangeRates(
  actor: Actor,
  filter?: { fromCurrency?: string; toCurrency?: string },
) {
  assertCan(actor, "sales.view");

  return withCompany(actor.companyId, (tx) =>
    tx.exchangeRate.findMany({
      where: {
        companyId: actor.companyId,
        ...(filter?.fromCurrency ? { fromCurrency: filter.fromCurrency.toUpperCase() } : {}),
        ...(filter?.toCurrency ? { toCurrency: filter.toCurrency.toUpperCase() } : {}),
      },
      orderBy: [{ rateDate: "desc" }, { fromCurrency: "asc" }],
    }),
  );
}
