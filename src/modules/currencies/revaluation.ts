import { z } from "zod";
import { withCompany, type Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { currencyDecimals, Decimal, parseAmount, roundTo, sum, ZERO } from "@/ledger/money";
import { postTransaction, type ClosingOverrideInput, type PostingLine } from "@/ledger/postTransaction";
import { nextSequence } from "@/ledger/sequences";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { systemAccountId } from "@/modules/sales/common";
import { getExchangeRate, setExchangeRate } from "./rates";

export interface RevaluationItem {
  type: "BANK" | "AR" | "AP";
  documentId?: string;
  docNo?: string;
  partyId?: string;
  partyName?: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  currency: string;
  foreignBalance: Decimal;
  carryingRate: Decimal;
  carryingHomeBalance: Decimal;
  closingRate: Decimal;
  revaluedHomeBalance: Decimal;
  unrealizedGainLoss: Decimal;
}

export interface RevaluationPreview {
  asOfDate: string;
  homeCurrency: string;
  items: RevaluationItem[];
  totalUnrealizedGain: Decimal;
  totalUnrealizedLoss: Decimal;
  netUnrealizedGainLoss: Decimal;
}

export const revaluationSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date YYYY-MM-DD"),
  /** Map of foreign currency -> closing exchange rate to home currency */
  closingRates: z.record(z.string(), z.string().trim().min(1, "Rate required")),
  memo: z.string().trim().max(1000).optional(),
  closingOverride: z.object({ password: z.string(), reason: z.string() }).nullish(),
});
export type RevaluationInput = z.input<typeof revaluationSchema>;

/**
 * Calculates unrealized FX gains/losses for all foreign currency monetary items as of a given date.
 */
export async function calculateFxRevaluation(
  tx: Tx,
  actor: Actor,
  asOfDate: string,
  closingRatesInput?: Record<string, string | number | Decimal>,
): Promise<RevaluationPreview> {
  const company = await tx.company.findUniqueOrThrow({
    where: { id: actor.companyId },
    select: { id: true, homeCurrency: true },
  });
  const home = company.homeCurrency;
  const homeDp = currencyDecimals(home);
  const targetDate = parseISODate(asOfDate);

  const resolvedClosingRates = new Map<string, Decimal>();
  if (closingRatesInput) {
    for (const [curr, r] of Object.entries(closingRatesInput)) {
      resolvedClosingRates.set(curr.toUpperCase(), parseAmount(String(r), { maxDecimals: 8, label: `Closing rate for ${curr}` }));
    }
  }

  const getClosingRate = async (curr: string): Promise<Decimal | null> => {
    const code = curr.toUpperCase();
    if (code === home) return new Decimal(1);
    if (resolvedClosingRates.has(code)) return resolvedClosingRates.get(code)!;
    const dbRate = await getExchangeRate(tx, actor.companyId, code, home, asOfDate);
    if (dbRate) {
      resolvedClosingRates.set(code, dbRate);
      return dbRate;
    }
    return null;
  };

  const items: RevaluationItem[] = [];

  // 1. Foreign Bank Accounts
  const foreignBankAccounts = await tx.account.findMany({
    where: {
      companyId: actor.companyId,
      currency: { not: home },
      isActive: true,
      accountTypeCode: { in: ["BANK", "OTHER_CURRENT_ASSET"] },
    },
    select: { id: true, code: true, name: true, currency: true },
  });

  for (const acc of foreignBankAccounts) {
    const lines = await tx.journalLine.findMany({
      where: {
        companyId: actor.companyId,
        accountId: acc.id,
        entryDate: { lte: targetDate },
      },
      select: { debit: true, credit: true, homeDebit: true, homeCredit: true },
    });

    const foreignBalance = sum(lines.map((l) => l.debit)).minus(sum(lines.map((l) => l.credit)));
    if (foreignBalance.isZero()) continue;

    const carryingHomeBalance = sum(lines.map((l) => l.homeDebit)).minus(sum(lines.map((l) => l.homeCredit)));
    const closingRate = await getClosingRate(acc.currency);
    if (!closingRate) continue;

    const revaluedHomeBalance = roundTo(foreignBalance.times(closingRate), homeDp);
    const unrealizedGainLoss = revaluedHomeBalance.minus(carryingHomeBalance);

    if (!unrealizedGainLoss.isZero()) {
      const carryingRate = carryingHomeBalance.dividedBy(foreignBalance).abs().toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
      items.push({
        type: "BANK",
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        currency: acc.currency,
        foreignBalance,
        carryingRate,
        carryingHomeBalance,
        closingRate,
        revaluedHomeBalance,
        unrealizedGainLoss,
      });
    }
  }

  // 2. Open Accounts Receivable (Invoices)
  const arAccount = await tx.account.findFirst({
    where: { companyId: actor.companyId, systemRole: "ACCOUNTS_RECEIVABLE" },
    select: { id: true, code: true, name: true },
  });

  if (arAccount) {
    const openInvoices = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: "INVOICE",
        status: "POSTED",
        docDate: { lte: targetDate },
        currency: { not: home },
        balance: { gt: 0 },
      },
      include: { customer: { select: { id: true, name: true } } },
    });

    for (const inv of openInvoices) {
      const closingRate = await getClosingRate(inv.currency);
      if (!closingRate) continue;

      const foreignBalance = new Decimal(inv.balance.toString());
      const carryingRate = new Decimal(inv.exchangeRate.toString());
      const carryingHomeBalance = roundTo(foreignBalance.times(carryingRate), homeDp);
      const revaluedHomeBalance = roundTo(foreignBalance.times(closingRate), homeDp);
      const unrealizedGainLoss = revaluedHomeBalance.minus(carryingHomeBalance);

      if (!unrealizedGainLoss.isZero()) {
        items.push({
          type: "AR",
          documentId: inv.id,
          docNo: inv.docNo,
          partyId: inv.customer?.id,
          partyName: inv.customer?.name,
          accountId: arAccount.id,
          accountCode: arAccount.code,
          accountName: arAccount.name,
          currency: inv.currency,
          foreignBalance,
          carryingRate,
          carryingHomeBalance,
          closingRate,
          revaluedHomeBalance,
          unrealizedGainLoss,
        });
      }
    }
  }

  // 3. Open Accounts Payable (Bills)
  const apAccount = await tx.account.findFirst({
    where: { companyId: actor.companyId, systemRole: "ACCOUNTS_PAYABLE" },
    select: { id: true, code: true, name: true },
  });

  if (apAccount) {
    const openBills = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: "BILL",
        status: "POSTED",
        docDate: { lte: targetDate },
        currency: { not: home },
        balance: { gt: 0 },
      },
      include: { vendor: { select: { id: true, name: true } } },
    });

    for (const bill of openBills) {
      const closingRate = await getClosingRate(bill.currency);
      if (!closingRate) continue;

      const foreignBalance = new Decimal(bill.balance.toString());
      const carryingRate = new Decimal(bill.exchangeRate.toString());
      const carryingHomeBalance = roundTo(foreignBalance.times(carryingRate), homeDp);
      const revaluedHomeBalance = roundTo(foreignBalance.times(closingRate), homeDp);
      // For liabilities: Carrying - Revalued (lower revalued liability = gain)
      const unrealizedGainLoss = carryingHomeBalance.minus(revaluedHomeBalance);

      if (!unrealizedGainLoss.isZero()) {
        items.push({
          type: "AP",
          documentId: bill.id,
          docNo: bill.docNo,
          partyId: bill.vendor?.id,
          partyName: bill.vendor?.name,
          accountId: apAccount.id,
          accountCode: apAccount.code,
          accountName: apAccount.name,
          currency: bill.currency,
          foreignBalance,
          carryingRate,
          carryingHomeBalance,
          closingRate,
          revaluedHomeBalance,
          unrealizedGainLoss,
        });
      }
    }
  }

  let totalUnrealizedGain = ZERO;
  let totalUnrealizedLoss = ZERO;

  for (const item of items) {
    if (item.unrealizedGainLoss.greaterThan(0)) {
      totalUnrealizedGain = totalUnrealizedGain.plus(item.unrealizedGainLoss);
    } else {
      totalUnrealizedLoss = totalUnrealizedLoss.plus(item.unrealizedGainLoss.abs());
    }
  }

  return {
    asOfDate,
    homeCurrency: home,
    items,
    totalUnrealizedGain,
    totalUnrealizedLoss,
    netUnrealizedGainLoss: totalUnrealizedGain.minus(totalUnrealizedLoss),
  };
}

/**
 * Posts the IAS 21 balance sheet revaluation journal entry and updates carrying rates of open items.
 */
export async function postFxRevaluation(actor: Actor, input: RevaluationInput) {
  assertCan(actor, "closing.manage");
  const parsed = revaluationSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;

  return withCompany(actor.companyId, async (tx) => {
    // 1. Store closing rates in exchange_rates table for auditing
    const company = await tx.company.findUniqueOrThrow({
      where: { id: actor.companyId },
      select: { homeCurrency: true },
    });
    const home = company.homeCurrency;

    for (const [fromCurr, rateStr] of Object.entries(data.closingRates)) {
      if (fromCurr.toUpperCase() !== home) {
        await setExchangeRate(actor, {
          fromCurrency: fromCurr.toUpperCase(),
          toCurrency: home,
          rateDate: data.date,
          rate: rateStr,
          source: "IAS21_REVALUATION",
        });
      }
    }

    // 2. Compute items to revalue
    const preview = await calculateFxRevaluation(tx, actor, data.date, data.closingRates);
    if (preview.items.length === 0) {
      throw validation("No foreign currency monetary balances require revaluation as of this date.");
    }

    const fxAccountId = await systemAccountId(tx, actor.companyId, "FX_GAIN_LOSS");
    const postingLines: PostingLine[] = [];

    for (const item of preview.items) {
      const diff = item.unrealizedGainLoss;
      if (diff.isZero()) continue;

      if (item.type === "BANK") {
        if (diff.greaterThan(0)) {
          // Dr Bank (home-only), Cr 8100
          postingLines.push(
            { accountId: item.accountId, homeDebit: diff, description: `IAS 21 Revaluation: ${item.accountCode} ${item.accountName}` },
            { accountId: fxAccountId, homeCredit: diff, description: `Unrealized FX Gain: ${item.currency} Bank Revaluation` },
          );
        } else {
          // Cr Bank (home-only), Dr 8100
          const absDiff = diff.abs();
          postingLines.push(
            { accountId: item.accountId, homeCredit: absDiff, description: `IAS 21 Revaluation: ${item.accountCode} ${item.accountName}` },
            { accountId: fxAccountId, homeDebit: absDiff, description: `Unrealized FX Loss: ${item.currency} Bank Revaluation` },
          );
        }
      } else if (item.type === "AR") {
        if (diff.greaterThan(0)) {
          // Dr AR (home-only), Cr 8100
          postingLines.push(
            { accountId: item.accountId, homeDebit: diff, customerId: item.partyId, description: `IAS 21 Revaluation: Invoice ${item.docNo}` },
            { accountId: fxAccountId, homeCredit: diff, description: `Unrealized FX Gain: Invoice ${item.docNo}` },
          );
        } else {
          // Cr AR (home-only), Dr 8100
          const absDiff = diff.abs();
          postingLines.push(
            { accountId: item.accountId, homeCredit: absDiff, customerId: item.partyId, description: `IAS 21 Revaluation: Invoice ${item.docNo}` },
            { accountId: fxAccountId, homeDebit: absDiff, description: `Unrealized FX Loss: Invoice ${item.docNo}` },
          );
        }
      } else if (item.type === "AP") {
        if (diff.greaterThan(0)) {
          // Dr AP (home-only), Cr 8100
          postingLines.push(
            { accountId: item.accountId, homeDebit: diff, vendorId: item.partyId, description: `IAS 21 Revaluation: Bill ${item.docNo}` },
            { accountId: fxAccountId, homeCredit: diff, description: `Unrealized FX Gain: Bill ${item.docNo}` },
          );
        } else {
          // Cr AP (home-only), Dr 8100
          const absDiff = diff.abs();
          postingLines.push(
            { accountId: item.accountId, homeCredit: absDiff, vendorId: item.partyId, description: `IAS 21 Revaluation: Bill ${item.docNo}` },
            { accountId: fxAccountId, homeDebit: absDiff, description: `Unrealized FX Loss: Bill ${item.docNo}` },
          );
        }
      }
    }

    if (postingLines.length < 2) {
      throw validation("Revaluation resulted in no net adjustments.");
    }

    // 3. Create JOURNAL document
    const candidate = String(await nextSequence(tx, actor.companyId, "DOC_JOURNAL"));
    const doc = await tx.document.create({
      data: {
        companyId: actor.companyId,
        type: "JOURNAL",
        docNo: candidate,
        docDate: parseISODate(data.date),
        currency: home,
        exchangeRate: 1,
        memo: data.memo || `IAS 21 Balance Sheet FX Revaluation as of ${data.date}`,
        createdBy: actor.userId,
      },
    });

    const entry = await postTransaction(tx, {
      actor,
      source: { type: "JOURNAL", id: doc.id, version: 1 },
      date: data.date,
      currency: home,
      exchangeRate: new Decimal(1),
      memo: doc.memo,
      lines: postingLines,
      closingOverride: data.closingOverride,
    });

    await tx.document.update({
      where: { id: doc.id },
      data: { currentJournalEntryId: entry.id },
    });

    // 4. Update carrying exchange rate on open invoices and bills so future revaluations and settlements reflect the new rate
    for (const item of preview.items) {
      if (item.documentId) {
        await tx.document.update({
          where: { id: item.documentId },
          data: { exchangeRate: item.closingRate },
        });
      }
    }

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "revaluation.post",
      entityType: "document",
      entityId: doc.id,
      summary: `Posted IAS 21 Period-end FX Revaluation as of ${data.date} (entry ${entry.entryNo}): Net unrealized ${preview.netUnrealizedGainLoss.greaterThanOrEqualTo(0) ? "gain" : "loss"} ${preview.netUnrealizedGainLoss.abs().toFixed(2)} ${home}`,
      newValue: {
        asOfDate: data.date,
        entryNo: entry.entryNo,
        itemsCount: preview.items.length,
        totalGain: preview.totalUnrealizedGain.toFixed(2),
        totalLoss: preview.totalUnrealizedLoss.toFixed(2),
        net: preview.netUnrealizedGainLoss.toFixed(2),
      },
    });

    return {
      documentId: doc.id,
      docNo: candidate,
      entryNo: entry.entryNo,
      preview,
    };
  });
}
