import { z } from "zod";
import { Decimal } from "@prisma/client/runtime/client";
import { withCompany } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit } from "@/modules/audit/service";
import { createJournal } from "@/modules/journals/service";
import type { SettlementStatus } from "@/generated/prisma/client";

export interface PeriodSettlementSummary {
  taxPeriod: string;
  fromDate: string;
  toDate: string;
  outputVat: string;
  outputSd: string;
  inputRebatableVat: string;
  increasingAdjustment: string;
  decreasingAdjustment: string;
  priorTaxCredit: string;
  netVatPayable: string;
  closingTaxCredit: string;
  totalChallansDeposited: string;
  status: SettlementStatus;
  settlementId?: string;
  journalEntryId?: string | null;
  notes?: string | null;
  challans: Array<{
    id: string;
    challanNo: string;
    challanDate: string;
    taxType: string;
    amount: string;
    bankName: string;
  }>;
}

export function getMonthDateRange(taxPeriod: string): { fromDate: string; toDate: string; dateFrom: Date; dateTo: Date } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(taxPeriod);
  if (!match) throw validation("Tax period must be in YYYY-MM format (e.g. 2026-11)");

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);

  const dateFrom = new Date(Date.UTC(year, month - 1, 1));
  const dateTo = new Date(Date.UTC(year, month, 0)); // last day of month

  const fromDate = dateFrom.toISOString().slice(0, 10);
  const toDate = dateTo.toISOString().slice(0, 10);

  return { fromDate, toDate, dateFrom, dateTo };
}

export function getPreviousTaxPeriod(taxPeriod: string): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(taxPeriod);
  if (!match) return "";
  let year = parseInt(match[1], 10);
  let month = parseInt(match[2], 10) - 1;
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, "0")}`;
}

export async function calculatePeriodSettlement(actor: Actor, taxPeriod: string): Promise<PeriodSettlementSummary> {
  assertCan(actor, "tax.view");
  const { fromDate, toDate, dateFrom, dateTo } = getMonthDateRange(taxPeriod);
  const prevPeriod = getPreviousTaxPeriod(taxPeriod);

  return withCompany(actor.companyId, async (tx) => {
    // 1. Output VAT & SD
    const outputTaxLines = await tx.documentTaxLine.findMany({
      where: {
        companyId: actor.companyId,
        direction: "OUTPUT",
        taxDate: { gte: dateFrom, lte: dateTo },
        document: { status: { not: "VOID" } },
      },
    });

    let outputVat = new Decimal(0);
    let outputSd = new Decimal(0);
    for (const line of outputTaxLines) {
      const lineAmt = line.amount.mul(line.sign);
      if (line.component === "VAT") {
        outputVat = outputVat.plus(lineAmt);
      } else if (line.component === "SD") {
        outputSd = outputSd.plus(lineAmt);
      }
    }
    if (outputVat.isNegative()) outputVat = new Decimal(0);
    if (outputSd.isNegative()) outputSd = new Decimal(0);

    // 2. Input Rebatable VAT
    const inputTaxLines = await tx.documentTaxLine.findMany({
      where: {
        companyId: actor.companyId,
        direction: "INPUT",
        component: "VAT",
        isRebatable: true,
        taxDate: { gte: dateFrom, lte: dateTo },
        document: { status: { not: "VOID" } },
      },
    });

    let inputRebatableVat = new Decimal(0);
    for (const line of inputTaxLines) {
      inputRebatableVat = inputRebatableVat.plus(line.amount.mul(line.sign));
    }
    if (inputRebatableVat.isNegative()) inputRebatableVat = new Decimal(0);

    // 3. Increasing Adjustments: VDS deducted by us from suppliers
    const vdsDeductedByUs = await tx.withholding.findMany({
      where: {
        companyId: actor.companyId,
        kind: "VDS",
        direction: "DEDUCTED_BY_US",
        isCurrent: true,
        taxDate: { gte: dateFrom, lte: dateTo },
      },
    });
    let increasingAdjustment = new Decimal(0);
    for (const w of vdsDeductedByUs) {
      increasingAdjustment = increasingAdjustment.plus(w.amount);
    }

    // 4. Decreasing Adjustments: VDS deducted from us by customers + prior period tax credit
    const vdsDeductedFromUs = await tx.withholding.findMany({
      where: {
        companyId: actor.companyId,
        kind: "VDS",
        direction: "DEDUCTED_FROM_US",
        isCurrent: true,
        taxDate: { gte: dateFrom, lte: dateTo },
      },
    });
    let decreasingAdjustment = new Decimal(0);
    for (const w of vdsDeductedFromUs) {
      decreasingAdjustment = decreasingAdjustment.plus(w.amount);
    }

    // Check prior period closing tax credit
    let priorTaxCredit = new Decimal(0);
    if (prevPeriod) {
      const prevSettlement = await tx.taxPeriodSettlement.findUnique({
        where: {
          companyId_taxPeriod: {
            companyId: actor.companyId,
            taxPeriod: prevPeriod,
          },
        },
      });
      if (prevSettlement && prevSettlement.closingTaxCredit.greaterThan(0)) {
        priorTaxCredit = prevSettlement.closingTaxCredit;
        decreasingAdjustment = decreasingAdjustment.plus(priorTaxCredit);
      }
    }

    // 5. Net Tax Calculation
    // Net = Output VAT + Output SD + Increasing - Input Rebatable - Decreasing
    const totalOutputAndIncreasing = outputVat.plus(outputSd).plus(increasingAdjustment);
    const totalInputAndDecreasing = inputRebatableVat.plus(decreasingAdjustment);
    const diff = totalOutputAndIncreasing.minus(totalInputAndDecreasing);

    let netVatPayable = new Decimal(0);
    let closingTaxCredit = new Decimal(0);

    if (diff.greaterThan(0)) {
      netVatPayable = diff;
      closingTaxCredit = new Decimal(0);
    } else {
      netVatPayable = new Decimal(0);
      closingTaxCredit = diff.abs();
    }

    // 6. Treasury Challans for this period
    const challans = await tx.treasuryChallan.findMany({
      where: {
        companyId: actor.companyId,
        taxPeriod,
        taxType: { in: ["VAT", "VDS"] },
        status: { not: "VOID" },
      },
      orderBy: { challanDate: "asc" },
    });

    let totalChallans = new Decimal(0);
    for (const ch of challans) {
      totalChallans = totalChallans.plus(ch.amount);
    }

    // 7. Check if existing settlement record exists
    const existing = await tx.taxPeriodSettlement.findUnique({
      where: {
        companyId_taxPeriod: {
          companyId: actor.companyId,
          taxPeriod,
        },
      },
    });

    return {
      taxPeriod,
      fromDate,
      toDate,
      outputVat: outputVat.toFixed(2),
      outputSd: outputSd.toFixed(2),
      inputRebatableVat: inputRebatableVat.toFixed(2),
      increasingAdjustment: increasingAdjustment.toFixed(2),
      decreasingAdjustment: decreasingAdjustment.toFixed(2),
      priorTaxCredit: priorTaxCredit.toFixed(2),
      netVatPayable: netVatPayable.toFixed(2),
      closingTaxCredit: closingTaxCredit.toFixed(2),
      totalChallansDeposited: totalChallans.toFixed(2),
      status: existing ? existing.status : "DRAFT",
      settlementId: existing?.id,
      journalEntryId: existing?.journalEntryId,
      notes: existing?.notes,
      challans: challans.map((ch) => ({
        id: ch.id,
        challanNo: ch.challanNo,
        challanDate: toISODate(ch.challanDate),
        taxType: ch.taxType,
        amount: ch.amount.toFixed(2),
        bankName: ch.bankName,
      })),
    };
  });
}

export async function saveDraftSettlement(actor: Actor, taxPeriod: string, notes?: string | null) {
  assertCan(actor, "tax.manage");
  const summary = await calculatePeriodSettlement(actor, taxPeriod);
  const { dateFrom, dateTo } = getMonthDateRange(taxPeriod);

  return withCompany(actor.companyId, async (tx) => {
    const existing = await tx.taxPeriodSettlement.findUnique({
      where: {
        companyId_taxPeriod: {
          companyId: actor.companyId,
          taxPeriod,
        },
      },
    });

    if (existing && existing.status !== "DRAFT") {
      throw validation(`Settlement for period ${taxPeriod} is already ${existing.status} and cannot be overwritten.`);
    }

    const data = {
      companyId: actor.companyId,
      taxPeriod,
      fromDate: dateFrom,
      toDate: dateTo,
      outputVat: new Decimal(summary.outputVat),
      outputSd: new Decimal(summary.outputSd),
      inputRebatableVat: new Decimal(summary.inputRebatableVat),
      increasingAdjustment: new Decimal(summary.increasingAdjustment),
      decreasingAdjustment: new Decimal(summary.decreasingAdjustment),
      netVatPayable: new Decimal(summary.netVatPayable),
      closingTaxCredit: new Decimal(summary.closingTaxCredit),
      notes: notes || null,
      status: "DRAFT" as SettlementStatus,
    };

    const settlement = await tx.taxPeriodSettlement.upsert({
      where: {
        companyId_taxPeriod: {
          companyId: actor.companyId,
          taxPeriod,
        },
      },
      create: data,
      update: data,
    });

    // Link challans for this period to this settlement
    await tx.treasuryChallan.updateMany({
      where: {
        companyId: actor.companyId,
        taxPeriod,
        taxType: { in: ["VAT", "VDS"] },
      },
      data: {
        settlementId: settlement.id,
      },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "tax_settlement.save_draft",
      entityType: "tax_period_settlement",
      entityId: settlement.id,
      summary: `Saved draft VAT settlement for period ${taxPeriod}`,
    });

    return settlement;
  });
}

export async function finalizePeriodSettlement(actor: Actor, taxPeriod: string, notes?: string | null) {
  assertCan(actor, "tax.manage");
  const summary = await calculatePeriodSettlement(actor, taxPeriod);
  const { toDate, dateFrom, dateTo } = getMonthDateRange(taxPeriod);

  return withCompany(actor.companyId, async (tx) => {
    const existing = await tx.taxPeriodSettlement.findUnique({
      where: {
        companyId_taxPeriod: {
          companyId: actor.companyId,
          taxPeriod,
        },
      },
    });

    if (existing && existing.status !== "DRAFT") {
      throw validation(`Settlement for period ${taxPeriod} is already ${existing.status}.`);
    }

    // Find accounts for posting
    const [vatOutputAcc, vatInputAcc, vatCurrentAcc] = await Promise.all([
      tx.account.findFirst({ where: { companyId: actor.companyId, systemRole: "VAT_OUTPUT_PAYABLE" } }),
      tx.account.findFirst({ where: { companyId: actor.companyId, systemRole: "VAT_INPUT_RECEIVABLE" } }),
      tx.account.findFirst({ where: { companyId: actor.companyId, systemRole: "VAT_CURRENT_ACCOUNT" } }),
    ]);

    let journalEntryId: string | null = null;

    // Post settlement journal entry if accounts exist and amounts are positive
    const outVat = new Decimal(summary.outputVat);
    const inVat = new Decimal(summary.inputRebatableVat);

    if (vatOutputAcc && vatInputAcc && (outVat.greaterThan(0) || inVat.greaterThan(0))) {
      const clearingAccId = vatCurrentAcc ? vatCurrentAcc.id : vatOutputAcc.id;

      // Journal lines to clear Output VAT and Input VAT to VAT Current Account:
      // Dr Output VAT Payable (outVat)
      // Cr Input VAT Receivable (inVat)
      // Balancing line to VAT Current Account
      const lines: Array<{ accountId: string; debit?: string; credit?: string; description?: string }> = [];

      if (outVat.greaterThan(0)) {
        lines.push({
          accountId: vatOutputAcc.id,
          debit: outVat.toFixed(2),
          description: `VAT Period Settlement ${taxPeriod} - Clear Output VAT`,
        });
      }

      if (inVat.greaterThan(0)) {
        lines.push({
          accountId: vatInputAcc.id,
          credit: inVat.toFixed(2),
          description: `VAT Period Settlement ${taxPeriod} - Clear Input VAT Rebate`,
        });
      }

      const netDifference = outVat.minus(inVat);
      if (netDifference.greaterThan(0)) {
        // Output > Input: Credit VAT Current Account
        lines.push({
          accountId: clearingAccId,
          credit: netDifference.toFixed(2),
          description: `VAT Period Settlement ${taxPeriod} - Net Tax Payable to Current Account`,
        });
      } else if (netDifference.lessThan(0)) {
        // Input > Output: Debit VAT Current Account
        lines.push({
          accountId: clearingAccId,
          debit: netDifference.abs().toFixed(2),
          description: `VAT Period Settlement ${taxPeriod} - Closing Tax Credit to Current Account`,
        });
      }

      if (lines.length >= 2) {
        const journal = await createJournal(actor, {
          date: toDate,
          memo: `VAT Period Settlement for ${taxPeriod}`,
          lines,
        });
        journalEntryId = journal.entryId;
      }
    }

    // Determine final status
    const netPayable = new Decimal(summary.netVatPayable);
    const totalChallans = new Decimal(summary.totalChallansDeposited);
    const isSettled = netPayable.isZero() || totalChallans.greaterThanOrEqualTo(netPayable);
    const finalStatus: SettlementStatus = isSettled ? "SETTLED" : "FINALIZED";

    const settlement = await tx.taxPeriodSettlement.upsert({
      where: {
        companyId_taxPeriod: {
          companyId: actor.companyId,
          taxPeriod,
        },
      },
      create: {
        companyId: actor.companyId,
        taxPeriod,
        fromDate: dateFrom,
        toDate: dateTo,
        outputVat: new Decimal(summary.outputVat),
        outputSd: new Decimal(summary.outputSd),
        inputRebatableVat: new Decimal(summary.inputRebatableVat),
        increasingAdjustment: new Decimal(summary.increasingAdjustment),
        decreasingAdjustment: new Decimal(summary.decreasingAdjustment),
        netVatPayable: netPayable,
        closingTaxCredit: new Decimal(summary.closingTaxCredit),
        status: finalStatus,
        journalEntryId,
        notes: notes || null,
      },
      update: {
        outputVat: new Decimal(summary.outputVat),
        outputSd: new Decimal(summary.outputSd),
        inputRebatableVat: new Decimal(summary.inputRebatableVat),
        increasingAdjustment: new Decimal(summary.increasingAdjustment),
        decreasingAdjustment: new Decimal(summary.decreasingAdjustment),
        netVatPayable: netPayable,
        closingTaxCredit: new Decimal(summary.closingTaxCredit),
        status: finalStatus,
        journalEntryId,
        notes: notes || null,
      },
    });

    // Link challans
    await tx.treasuryChallan.updateMany({
      where: {
        companyId: actor.companyId,
        taxPeriod,
        taxType: { in: ["VAT", "VDS"] },
      },
      data: {
        settlementId: settlement.id,
      },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "tax_settlement.finalize",
      entityType: "tax_period_settlement",
      entityId: settlement.id,
      summary: `Finalized VAT settlement for period ${taxPeriod} (${finalStatus})`,
      newValue: {
        taxPeriod,
        netVatPayable: summary.netVatPayable,
        closingTaxCredit: summary.closingTaxCredit,
        status: finalStatus,
        journalEntryId,
      },
    });

    return settlement;
  });
}

export async function listSettlements(actor: Actor) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const list = await tx.taxPeriodSettlement.findMany({
      where: { companyId: actor.companyId },
      include: {
        challans: {
          select: { id: true, amount: true, status: true },
        },
      },
      orderBy: { taxPeriod: "desc" },
    });

    return list.map((s) => ({
      id: s.id,
      taxPeriod: s.taxPeriod,
      fromDate: toISODate(s.fromDate),
      toDate: toISODate(s.toDate),
      outputVat: s.outputVat.toFixed(2),
      outputSd: s.outputSd.toFixed(2),
      inputRebatableVat: s.inputRebatableVat.toFixed(2),
      increasingAdjustment: s.increasingAdjustment.toFixed(2),
      decreasingAdjustment: s.decreasingAdjustment.toFixed(2),
      netVatPayable: s.netVatPayable.toFixed(2),
      closingTaxCredit: s.closingTaxCredit.toFixed(2),
      status: s.status,
      challansCount: s.challans.length,
      challansTotal: s.challans
        .filter((c) => c.status !== "VOID")
        .reduce((sum, c) => sum + Number(c.amount), 0)
        .toFixed(2),
      journalEntryId: s.journalEntryId,
      notes: s.notes,
    }));
  });
}
