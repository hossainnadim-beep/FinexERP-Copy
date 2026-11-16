import { fiscalYearStart, type ISODate } from "@/ledger/dates";
import { parseAmount, ZERO } from "@/ledger/money";
import { todayISO } from "@/lib/format";
import type { Actor } from "@/lib/rbac";
import { getCompany } from "@/modules/companies/service";
import { getProfitAndLoss } from "@/reports/management/profit-and-loss";
import { getApAgeing } from "@/reports/payables";
import { getArAgeing } from "@/reports/receivables";
import { getTrialBalance } from "@/reports/trial-balance";

export interface DashboardMetrics {
  mtd: {
    income: string;
    expenses: string;
    netProfit: string;
  };
  ytd: {
    income: string;
    expenses: string;
    netProfit: string;
  };
  cashAndBank: {
    id: string;
    code: string;
    name: string;
    balance: string;
  }[];
  totalCash: string;
  receivables: {
    total: string;
    overdue: string;
  };
  payables: {
    total: string;
    overdue: string;
  };
}

export async function getDashboardMetrics(actor: Actor): Promise<DashboardMetrics> {
  const company = await getCompany(actor);
  const today = todayISO();
  const mtdFrom = `${today.slice(0, 7)}-01` as ISODate;
  const ytdFrom = fiscalYearStart(today, company.fiscalYearStartMonth);

  const [mtdPL, ytdPL, tb, ar, ap] = await Promise.all([
    getProfitAndLoss(actor, { from: mtdFrom, to: today, compare: "NONE" }).catch(() => null),
    getProfitAndLoss(actor, { from: ytdFrom, to: today, compare: "NONE" }).catch(() => null),
    getTrialBalance(actor, today).catch(() => null),
    getArAgeing(actor, today).catch(() => null),
    getApAgeing(actor, today).catch(() => null),
  ]);

  const mtdIncome = mtdPL?.income.totals[0] ?? "0.00";
  const mtdExpenses = mtdPL?.expenses.totals[0] ?? "0.00";
  const mtdNet = mtdPL?.netIncome[0] ?? "0.00";

  const ytdIncome = ytdPL?.income.totals[0] ?? "0.00";
  const ytdExpenses = ytdPL?.expenses.totals[0] ?? "0.00";
  const ytdNet = ytdPL?.netIncome[0] ?? "0.00";

  const bankAccounts: DashboardMetrics["cashAndBank"] = [];
  let totalCashDec = ZERO;

  if (tb) {
    for (const r of tb.rows) {
      const typeLower = r.accountType.toLowerCase();
      const isBankOrCash =
        typeLower.includes("bank") ||
        typeLower.includes("cash") ||
        r.code.startsWith("10") ||
        r.name.toLowerCase().includes("bank") ||
        r.name.toLowerCase().includes("cash");

      if (r.accountClass === "ASSET" && isBankOrCash && r.code !== "1200") {
        const debit = r.debit ? parseAmount(r.debit, { maxDecimals: 4 }) : ZERO;
        const credit = r.credit ? parseAmount(r.credit, { maxDecimals: 4 }) : ZERO;
        const bal = debit.minus(credit);
        totalCashDec = totalCashDec.plus(bal);
        bankAccounts.push({
          id: r.accountId,
          code: r.code,
          name: r.name,
          balance: bal.toFixed(2),
        });
      }
    }
  }

  let arTotal = "0.00";
  let arOverdue = "0.00";
  if (ar) {
    arTotal = ar.total;
    const overdueDec = ar.totals.slice(1).reduce((acc, t) => acc.plus(parseAmount(t, { maxDecimals: 4 })), ZERO);
    arOverdue = overdueDec.toFixed(2);
  }

  let apTotal = "0.00";
  let apOverdue = "0.00";
  if (ap) {
    apTotal = ap.total;
    const overdueDec = ap.totals.slice(1).reduce((acc, t) => acc.plus(parseAmount(t, { maxDecimals: 4 })), ZERO);
    apOverdue = overdueDec.toFixed(2);
  }

  return {
    mtd: {
      income: mtdIncome,
      expenses: mtdExpenses,
      netProfit: mtdNet,
    },
    ytd: {
      income: ytdIncome,
      expenses: ytdExpenses,
      netProfit: ytdNet,
    },
    cashAndBank: bankAccounts,
    totalCash: totalCashDec.toFixed(2),
    receivables: {
      total: arTotal,
      overdue: arOverdue,
    },
    payables: {
      total: apTotal,
      overdue: apOverdue,
    },
  };
}
