import { Decimal } from "@prisma/client/runtime/client";
import { withCompany } from "@/lib/db";
import { assertCan, type Actor } from "@/lib/rbac";
import { toISODate } from "@/ledger/dates";
import { getMonthDateRange, getPreviousTaxPeriod } from "../settlement/service";

export interface Mushak91Box {
  boxNo: number;
  labelEn: string;
  labelBn: string;
  value: string;
  tax?: string;
  drillDownCount: number;
}

export interface Mushak91Part {
  partNo: number;
  titleEn: string;
  titleBn: string;
  boxes: Mushak91Box[];
}

export interface Mushak91ReturnData {
  taxPeriod: string;
  periodRange: { fromDate: string; toDate: string };
  taxpayer: {
    name: string;
    bin: string;
    address: string;
    vatCircle: string;
    phone: string;
    email: string;
  };
  returnMeta: {
    typeOfReturn: "ORIGINAL" | "LATE" | "AMENDED";
    submissionDeadline: string;
  };
  parts: {
    part3_supplies: {
      zeroRated: { value: string; vat: string };
      exempted: { value: string; vat: string };
      standardRate: { value: string; vat: string };
      reducedRate: { value: string; vat: string };
      specificRate: { value: string; vat: string };
      total: { value: string; vat: string };
    };
    part4_sd: {
      sdOnSupplies: string;
      totalSd: string;
    };
    part5_purchases: {
      zeroRated: { value: string; vat: string };
      exempted: { value: string; vat: string };
      standardRate: { value: string; vat: string };
      reducedRate: { value: string; vat: string };
      nonRebatable: { value: string; vat: string };
      total: { value: string; vat: string; rebatableVat: string };
    };
    part6_increasingAdjustments: {
      vdsDeductedByUs: string;
      otherAdjustments: string;
      total: string;
    };
    part7_decreasingAdjustments: {
      vdsDeductedByCustomers: string;
      advanceTaxAtImport: string;
      priorClosingCredit: string;
      total: string;
    };
    part8_netTaxPayable: {
      netVatPayable: string;
      netSdPayable: string;
    };
    part9_closingBalance: {
      finalPayable: string;
      closingTaxCredit: string;
    };
    part10_treasuryChallans: {
      vatDeposited: string;
      sdDeposited: string;
      remainingBalanceDue: string;
      challans: Array<{
        challanNo: string;
        date: string;
        amount: string;
        bank: string;
      }>;
    };
  };
  transactions: {
    salesInvoices: Array<{ id: string; docNo: string; date: string; party: string; net: string; vat: string; sd: string }>;
    purchaseBills: Array<{ id: string; docNo: string; date: string; party: string; net: string; vat: string; isRebatable: boolean }>;
    vdsDeductions: Array<{ id: string; party: string; date: string; docNo: string; amount: string; direction: string }>;
  };
}

export async function computeMushak91Return(actor: Actor, taxPeriod: string): Promise<Mushak91ReturnData> {
  assertCan(actor, "tax.view");
  const { fromDate, toDate, dateFrom, dateTo } = getMonthDateRange(taxPeriod);
  const prevPeriod = getPreviousTaxPeriod(taxPeriod);

  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId } });

    // 1. Fetch Sales Documents (Invoices, Credit Notes)
    const salesDocs = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: { in: ["INVOICE", "CREDIT_NOTE"] },
        docDate: { gte: dateFrom, lte: dateTo },
        status: { not: "VOID" },
      },
      include: {
        customer: true,
        taxLines: { include: { taxCode: true } },
      },
      orderBy: { docDate: "asc" },
    });

    // 2. Fetch Purchase Documents (Bills, Vendor Credits)
    const purchaseDocs = await tx.document.findMany({
      where: {
        companyId: actor.companyId,
        type: { in: ["BILL", "VENDOR_CREDIT"] },
        docDate: { gte: dateFrom, lte: dateTo },
        status: { not: "VOID" },
      },
      include: {
        vendor: true,
        taxLines: { include: { taxCode: true } },
      },
      orderBy: { docDate: "asc" },
    });

    // 3. Fetch Withholdings
    const withholdings = await tx.withholding.findMany({
      where: {
        companyId: actor.companyId,
        kind: "VDS",
        taxDate: { gte: dateFrom, lte: dateTo },
        isCurrent: true,
      },
      include: {
        vendor: true,
        customer: true,
        target: true,
      },
    });

    // 4. Fetch Treasury Challans
    const challans = await tx.treasuryChallan.findMany({
      where: {
        companyId: actor.companyId,
        taxPeriod,
        status: { not: "VOID" },
      },
      orderBy: { challanDate: "asc" },
    });

    // 5. Fetch Prior Period Settlement
    let priorClosingCredit = new Decimal(0);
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
        priorClosingCredit = prevSettlement.closingTaxCredit;
      }
    }

    // Process Sales Part 3 & 4
    let salesZeroVal = new Decimal(0);
    let salesExemptVal = new Decimal(0);
    let salesStdVal = new Decimal(0);
    let salesStdVat = new Decimal(0);
    let salesReducedVal = new Decimal(0);
    let salesReducedVat = new Decimal(0);
    let salesSpecificVal = new Decimal(0);
    let salesSpecificVat = new Decimal(0);
    let totalOutputSd = new Decimal(0);

    const salesTransactionList = [];

    for (const doc of salesDocs) {
      const sign = doc.type === "CREDIT_NOTE" ? -1 : 1;
      let docNet = new Decimal(0);
      let docVat = new Decimal(0);
      let docSd = new Decimal(0);

      for (const tl of doc.taxLines) {
        const lineSign = tl.sign * sign;
        const base = tl.baseAmount.mul(lineSign);
        const amt = tl.amount.mul(lineSign);

        if (tl.component === "SD") {
          totalOutputSd = totalOutputSd.plus(amt);
          docSd = docSd.plus(amt);
        } else if (tl.component === "VAT") {
          docNet = docNet.plus(base);
          docVat = docVat.plus(amt);

          const kind = tl.taxCode?.kind || "STANDARD";
          if (kind === "ZERO_RATED") {
            salesZeroVal = salesZeroVal.plus(base);
          } else if (kind === "EXEMPT") {
            salesExemptVal = salesExemptVal.plus(base);
          } else if (kind === "REDUCED") {
            salesReducedVal = salesReducedVal.plus(base);
            salesReducedVat = salesReducedVat.plus(amt);
          } else if (kind === "SPECIFIC") {
            salesSpecificVal = salesSpecificVal.plus(base);
            salesSpecificVat = salesSpecificVat.plus(amt);
          } else {
            salesStdVal = salesStdVal.plus(base);
            salesStdVat = salesStdVat.plus(amt);
          }
        }
      }

      salesTransactionList.push({
        id: doc.id,
        docNo: doc.docNo,
        date: toISODate(doc.docDate),
        party: doc.customer?.name || "Customer",
        net: docNet.toFixed(2),
        vat: docVat.toFixed(2),
        sd: docSd.toFixed(2),
      });
    }

    const totalSalesVal = salesZeroVal.plus(salesExemptVal).plus(salesStdVal).plus(salesReducedVal).plus(salesSpecificVal);
    const totalOutputVat = salesStdVat.plus(salesReducedVat).plus(salesSpecificVat);

    // Process Purchases Part 5
    let purchZeroVal = new Decimal(0);
    let purchExemptVal = new Decimal(0);
    let purchStdVal = new Decimal(0);
    let purchStdVat = new Decimal(0);
    let purchReducedVal = new Decimal(0);
    let purchReducedVat = new Decimal(0);
    let purchNonRebVal = new Decimal(0);
    let purchNonRebVat = new Decimal(0);

    const purchaseTransactionList = [];

    for (const doc of purchaseDocs) {
      const sign = doc.type === "VENDOR_CREDIT" ? -1 : 1;
      let docNet = new Decimal(0);
      let docVat = new Decimal(0);
      let isDocReb = true;

      for (const tl of doc.taxLines) {
        if (tl.component === "VAT") {
          const lineSign = tl.sign * sign;
          const base = tl.baseAmount.mul(lineSign);
          const amt = tl.amount.mul(lineSign);

          docNet = docNet.plus(base);
          docVat = docVat.plus(amt);
          isDocReb = tl.isRebatable;

          if (!tl.isRebatable) {
            purchNonRebVal = purchNonRebVal.plus(base);
            purchNonRebVat = purchNonRebVat.plus(amt);
          } else {
            const kind = tl.taxCode?.kind || "STANDARD";
            if (kind === "ZERO_RATED") {
              purchZeroVal = purchZeroVal.plus(base);
            } else if (kind === "EXEMPT") {
              purchExemptVal = purchExemptVal.plus(base);
            } else if (kind === "REDUCED") {
              purchReducedVal = purchReducedVal.plus(base);
              purchReducedVat = purchReducedVat.plus(amt);
            } else {
              purchStdVal = purchStdVal.plus(base);
              purchStdVat = purchStdVat.plus(amt);
            }
          }
        }
      }

      purchaseTransactionList.push({
        id: doc.id,
        docNo: doc.docNo,
        date: toISODate(doc.docDate),
        party: doc.vendor?.name || "Vendor",
        net: docNet.toFixed(2),
        vat: docVat.toFixed(2),
        isRebatable: isDocReb,
      });
    }

    const totalPurchVal = purchZeroVal.plus(purchExemptVal).plus(purchStdVal).plus(purchReducedVal).plus(purchNonRebVal);
    const totalPurchRebVat = purchStdVat.plus(purchReducedVat);
    const totalPurchVat = totalPurchRebVat.plus(purchNonRebVat);

    // Process Part 6 Increasing Adjustments
    let vdsDeductedByUs = new Decimal(0);
    let vdsDeductedFromUs = new Decimal(0);
    const vdsList = [];

    for (const w of withholdings) {
      if (w.direction === "DEDUCTED_BY_US") {
        vdsDeductedByUs = vdsDeductedByUs.plus(w.amount);
      } else {
        vdsDeductedFromUs = vdsDeductedFromUs.plus(w.amount);
      }
      vdsList.push({
        id: w.id,
        party: w.vendor?.name || w.customer?.name || "Party",
        date: toISODate(w.taxDate),
        docNo: w.target.docNo,
        amount: w.amount.toFixed(2),
        direction: w.direction,
      });
    }

    // Process Part 7 Decreasing Adjustments
    const totalDecreasing = vdsDeductedFromUs.plus(priorClosingCredit);

    // Process Part 8 Net Tax Payable
    // Net VAT = Output VAT + Increasing - Rebatable Input VAT - Decreasing
    const grossVatLiability = totalOutputVat.plus(vdsDeductedByUs);
    const grossVatCredit = totalPurchRebVat.plus(totalDecreasing);
    const netVatDiff = grossVatLiability.minus(grossVatCredit);

    let netVatPayable = new Decimal(0);
    let closingTaxCredit = new Decimal(0);
    if (netVatDiff.greaterThan(0)) {
      netVatPayable = netVatDiff;
      closingTaxCredit = new Decimal(0);
    } else {
      netVatPayable = new Decimal(0);
      closingTaxCredit = netVatDiff.abs();
    }

    // Process Part 10 Treasury Challans
    let vatDeposited = new Decimal(0);
    let sdDeposited = new Decimal(0);
    const challanList = [];

    for (const ch of challans) {
      if (ch.taxType === "SD") {
        sdDeposited = sdDeposited.plus(ch.amount);
      } else {
        vatDeposited = vatDeposited.plus(ch.amount);
      }
      challanList.push({
        challanNo: ch.challanNo,
        date: toISODate(ch.challanDate),
        amount: ch.amount.toFixed(2),
        bank: ch.bankName,
      });
    }

    const remainingBalanceDue = netVatPayable.greaterThan(vatDeposited)
      ? netVatPayable.minus(vatDeposited)
      : new Decimal(0);

    // Next month's 15th is standard submission deadline in Bangladesh (15 days after period close)
    const deadlineYear = parseInt(taxPeriod.slice(0, 4), 10);
    let deadlineMonth = parseInt(taxPeriod.slice(5, 7), 10) + 1;
    let finalDeadlineYear = deadlineYear;
    if (deadlineMonth > 12) {
      deadlineMonth = 1;
      finalDeadlineYear += 1;
    }
    const submissionDeadline = `${finalDeadlineYear}-${String(deadlineMonth).padStart(2, "0")}-15`;

    return {
      taxPeriod,
      periodRange: { fromDate, toDate },
      taxpayer: {
        name: company.name,
        bin: company.bin || "Not Registered",
        address: company.address || "Dhaka, Bangladesh",
        vatCircle: company.vatCircle || "Circle 1",
        phone: company.phone || "",
        email: company.email || "",
      },
      returnMeta: {
        typeOfReturn: "ORIGINAL",
        submissionDeadline,
      },
      parts: {
        part3_supplies: {
          zeroRated: { value: salesZeroVal.toFixed(2), vat: "0.00" },
          exempted: { value: salesExemptVal.toFixed(2), vat: "0.00" },
          standardRate: { value: salesStdVal.toFixed(2), vat: salesStdVat.toFixed(2) },
          reducedRate: { value: salesReducedVal.toFixed(2), vat: salesReducedVat.toFixed(2) },
          specificRate: { value: salesSpecificVal.toFixed(2), vat: salesSpecificVat.toFixed(2) },
          total: { value: totalSalesVal.toFixed(2), vat: totalOutputVat.toFixed(2) },
        },
        part4_sd: {
          sdOnSupplies: totalOutputSd.toFixed(2),
          totalSd: totalOutputSd.toFixed(2),
        },
        part5_purchases: {
          zeroRated: { value: purchZeroVal.toFixed(2), vat: "0.00" },
          exempted: { value: purchExemptVal.toFixed(2), vat: "0.00" },
          standardRate: { value: purchStdVal.toFixed(2), vat: purchStdVat.toFixed(2) },
          reducedRate: { value: purchReducedVal.toFixed(2), vat: purchReducedVat.toFixed(2) },
          nonRebatable: { value: purchNonRebVal.toFixed(2), vat: purchNonRebVat.toFixed(2) },
          total: { value: totalPurchVal.toFixed(2), vat: totalPurchVat.toFixed(2), rebatableVat: totalPurchRebVat.toFixed(2) },
        },
        part6_increasingAdjustments: {
          vdsDeductedByUs: vdsDeductedByUs.toFixed(2),
          otherAdjustments: "0.00",
          total: vdsDeductedByUs.toFixed(2),
        },
        part7_decreasingAdjustments: {
          vdsDeductedByCustomers: vdsDeductedFromUs.toFixed(2),
          advanceTaxAtImport: "0.00",
          priorClosingCredit: priorClosingCredit.toFixed(2),
          total: totalDecreasing.toFixed(2),
        },
        part8_netTaxPayable: {
          netVatPayable: netVatPayable.toFixed(2),
          netSdPayable: totalOutputSd.toFixed(2),
        },
        part9_closingBalance: {
          finalPayable: netVatPayable.toFixed(2),
          closingTaxCredit: closingTaxCredit.toFixed(2),
        },
        part10_treasuryChallans: {
          vatDeposited: vatDeposited.toFixed(2),
          sdDeposited: sdDeposited.toFixed(2),
          remainingBalanceDue: remainingBalanceDue.toFixed(2),
          challans: challanList,
        },
      },
      transactions: {
        salesInvoices: salesTransactionList,
        purchaseBills: purchaseTransactionList,
        vdsDeductions: vdsList,
      },
    };
  });
}
