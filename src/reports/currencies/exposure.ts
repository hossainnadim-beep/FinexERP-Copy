import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, type ISODate } from "@/ledger/dates";
import { currencyDecimals, Decimal, roundTo, sum, ZERO } from "@/ledger/money";
import { getExchangeRate } from "@/modules/currencies/rates";

export interface CurrencyExposureRow {
  currency: string;
  bankBalanceFC: string;
  arBalanceFC: string;
  apBalanceFC: string;
  netExposureFC: string;
  spotRate: string;
  netExposureHome: string;
  position: "LONG" | "SHORT" | "SQUARE";
}

export interface CurrencyExposureReport {
  asOf: ISODate;
  homeCurrency: string;
  rows: CurrencyExposureRow[];
  totalNetExposureHome: string;
}

export async function getCurrencyExposureReport(
  actor: Actor,
  asOf: ISODate,
): Promise<CurrencyExposureReport> {
  assertCan(actor, "reports.view");
  parseISODate(asOf, "report date");

  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { homeCurrency: true },
    });
    const home = company.homeCurrency;
    const homeDp = currencyDecimals(home);
    const targetDate = parseISODate(asOf);

    // 1. Gather all foreign currencies used across accounts and open documents
    const bankAccounts = await tx.account.findMany({
      where: { companyId: actor.companyId, currency: { not: home }, isActive: true },
      select: { id: true, currency: true },
    });

    const openInvoices = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: "INVOICE",
        status: "POSTED",
        docDate: { lte: targetDate },
        currency: { not: home },
        balance: { gt: 0 },
      },
      select: { currency: true, balance: true },
    });

    const openBills = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: "BILL",
        status: "POSTED",
        docDate: { lte: targetDate },
        currency: { not: home },
        balance: { gt: 0 },
      },
      select: { currency: true, balance: true },
    });

    const distinctCurrencies = new Set<string>([
      ...bankAccounts.map((a) => a.currency),
      ...openInvoices.map((i) => i.currency),
      ...openBills.map((b) => b.currency),
    ]);

    const rows: CurrencyExposureRow[] = [];
    let totalNetHome = ZERO;

    for (const curr of [...distinctCurrencies].sort()) {
      // 1. Bank balances in this currency
      const currBankIds = bankAccounts.filter((a) => a.currency === curr).map((a) => a.id);
      let bankFC = ZERO;
      if (currBankIds.length > 0) {
        const lines = await tx.journalLine.findMany({
          where: {
            companyId: actor.companyId,
            accountId: { in: currBankIds },
            entryDate: { lte: targetDate },
          },
          select: { debit: true, credit: true },
        });
        bankFC = sum(lines.map((l) => l.debit)).minus(sum(lines.map((l) => l.credit)));
      }

      // 2. Open AR in this currency
      const arFC = sum(openInvoices.filter((i) => i.currency === curr).map((i) => new Decimal(i.balance.toString())));

      // 3. Open AP in this currency
      const apFC = sum(openBills.filter((b) => b.currency === curr).map((b) => new Decimal(b.balance.toString())));

      // Net Exposure in FC
      const netFC = bankFC.plus(arFC).minus(apFC);

      // Spot rate to home currency as of date
      const spotRate = (await getExchangeRate(tx, actor.companyId, curr, home, asOf)) ?? new Decimal(1);

      const netHome = roundTo(netFC.times(spotRate), homeDp);
      totalNetHome = totalNetHome.plus(netHome);

      let position: "LONG" | "SHORT" | "SQUARE" = "SQUARE";
      if (netFC.greaterThan(0)) position = "LONG";
      else if (netFC.lessThan(0)) position = "SHORT";

      rows.push({
        currency: curr,
        bankBalanceFC: bankFC.toFixed(2),
        arBalanceFC: arFC.toFixed(2),
        apBalanceFC: apFC.toFixed(2),
        netExposureFC: netFC.toFixed(2),
        spotRate: spotRate.toFixed(4),
        netExposureHome: netHome.toFixed(2),
        position,
      });
    }

    return {
      asOf,
      homeCurrency: home,
      rows,
      totalNetExposureHome: totalNetHome.toFixed(2),
    };
  });
}
