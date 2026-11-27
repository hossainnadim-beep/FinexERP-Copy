import { NextRequest, NextResponse } from "next/server";
import { fiscalYearStart } from "@/ledger/dates";
import { todayISO } from "@/lib/format";
import { assertCan } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import type { Basis } from "@/reports/engine/ledger-lines";
import type { Compare } from "@/reports/engine/periods";
import { exportStatementToExcel, exportTableToExcel, type ExcelStatementGroup, type ExcelTableColumn } from "@/reports/export/excel";
import { buildReportHtml, generatePdf } from "@/reports/export/pdf";
import { getCashFlows } from "@/reports/ifrs/cash-flows";
import { getFinancialPosition } from "@/reports/ifrs/financial-position";
import { getBalanceSheet } from "@/reports/management/balance-sheet";
import { getExpensesByVendor, getJournalReport, getSalesByCustomer, getSalesByProduct } from "@/reports/management/lists";
import { getProfitAndLoss } from "@/reports/management/profit-and-loss";
import { getApAgeing } from "@/reports/payables";
import { getArAgeing } from "@/reports/receivables";
import { getTrialBalance } from "@/reports/trial-balance";
import { getBudgetVsActuals } from "@/reports/management/budget-vs-actuals";
import { listBudgets } from "@/modules/budgets/service";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  assertCan(actor, "reports.export");

  const company = await getCompany(actor);
  const searchParams = request.nextUrl.searchParams;

  const report = searchParams.get("report") || "profit-and-loss";
  const format = searchParams.get("format") || "excel";
  const to = searchParams.get("to") || searchParams.get("asOf") || todayISO();
  const from = searchParams.get("from") || fiscalYearStart(to, company.fiscalYearStartMonth);
  const basis: Basis = searchParams.get("basis") === "CASH" ? "CASH" : "ACCRUAL";
  const compare: Compare =
    searchParams.get("compare") === "NONE" || searchParams.get("compare") === "PRIOR_PERIOD"
      ? searchParams.get("compare") as Compare
      : "PRIOR_YEAR";

  const filename = `${report}-${to}`;
  let excelBuffer: Buffer | null = null;
  let htmlContent = "";
  let reportTitle = "";

  if (report === "profit-and-loss") {
    reportTitle = "Profit and Loss";
    const data = await getProfitAndLoss(actor, { from, to, basis, compare });
    const colLabels = data.columns.map((c) => `${c.from} to ${c.to}`);
    const plGroups = [data.income, data.costOfSales, data.expenses, data.otherIncome, data.otherExpenses];
    const groups: ExcelStatementGroup[] = plGroups.map((g) => ({
      title: g.label,
      rows: g.rows.map((r) => ({
        code: r.code,
        name: r.name,
        amounts: r.amounts,
        depth: r.depth,
        abnormal: r.abnormal,
      })),
      totalLabel: g.label,
      totalAmounts: g.totals,
    }));

    if (format === "excel") {
      excelBuffer = await exportStatementToExcel(
        {
          companyName: company.name,
          reportTitle,
          periodLabel: `For the period ${from} to ${to}`,
          basisLabel: `Accounting method: ${basis}`,
        },
        colLabels,
        groups,
        { label: "Net Income", amounts: data.netIncome },
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Account</th>${colLabels.map((c) => `<th class="text-right">${c}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${groups
              .map(
                (g) => `
              <tr class="heading-row"><td colspan="${colLabels.length + 1}">${g.title}</td></tr>
              ${g.rows
                .map(
                  (r) => `
                <tr>
                  <td style="padding-left: ${(r.depth ?? 0) * 16}px;">${r.code ? `<span class="font-mono">[${r.code}]</span> ` : ""}${r.name}</td>
                  ${r.amounts.map((a) => `<td class="text-right">${a}</td>`).join("")}
                </tr>`,
                )
                .join("")}
              <tr class="subtotal-row">
                <td>Total ${g.totalLabel}</td>
                ${(g.totalAmounts ?? []).map((a) => `<td class="text-right">${a}</td>`).join("")}
              </tr>`,
              )
              .join("")}
            <tr class="total-row">
              <td>Net Income</td>
              ${data.netIncome.map((a) => `<td class="text-right">${a}</td>`).join("")}
            </tr>
          </tbody>
        </table>`;
    }
  } else if (report === "balance-sheet") {
    reportTitle = "Balance Sheet";
    const data = await getBalanceSheet(actor, { asOf: to, basis, compare });
    const colLabels = data.columns.map((c) => `As at ${c}`);
    const bsGroups = [
      ...data.currentAssets,
      data.fixedAssets,
      data.otherAssets,
      ...data.currentLiabilities,
      data.longTermLiabilities,
      data.equity,
    ];
    const groups: ExcelStatementGroup[] = bsGroups.map((g) => ({
      title: g.label,
      rows: g.rows.map((r) => ({
        code: r.code,
        name: r.name,
        amounts: r.amounts,
        depth: r.depth,
        abnormal: r.abnormal,
      })),
      totalLabel: g.label,
      totalAmounts: g.totals,
    }));

    if (format === "excel") {
      excelBuffer = await exportStatementToExcel(
        {
          companyName: company.name,
          reportTitle,
          periodLabel: `As at ${to}`,
          basisLabel: `Accounting method: ${basis}`,
        },
        colLabels,
        groups,
        data.totalLiabilitiesAndEquity
          ? { label: "Total Liabilities and Equity", amounts: data.totalLiabilitiesAndEquity }
          : undefined,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Account</th>${colLabels.map((c) => `<th class="text-right">${c}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${groups
              .map(
                (g) => `
              <tr class="heading-row"><td colspan="${colLabels.length + 1}">${g.title}</td></tr>
              ${g.rows
                .map(
                  (r) => `
                <tr>
                  <td style="padding-left: ${(r.depth ?? 0) * 16}px;">${r.code ? `<span class="font-mono">[${r.code}]</span> ` : ""}${r.name}</td>
                  ${r.amounts.map((a) => `<td class="text-right">${a}</td>`).join("")}
                </tr>`,
                )
                .join("")}
              <tr class="subtotal-row">
                <td>Total ${g.totalLabel}</td>
                ${(g.totalAmounts ?? []).map((a) => `<td class="text-right">${a}</td>`).join("")}
              </tr>`,
              )
              .join("")}
          </tbody>
        </table>`;
    }
  } else if (report === "trial-balance") {
    reportTitle = "Trial Balance";
    const data = await getTrialBalance(actor, to, basis);
    const cols: ExcelTableColumn[] = [
      { header: "Account Code", width: 14 },
      { header: "Account Name", width: 36 },
      { header: "Type", width: 18 },
      { header: "Debit", width: 18, isNumeric: true },
      { header: "Credit", width: 18, isNumeric: true },
    ];
    const rows = data.rows.map((r) => [r.code, r.name, r.accountType, r.debit, r.credit]);
    const totals = ["", "Total", "", data.totalDebit, data.totalCredit];

    if (format === "excel") {
      excelBuffer = await exportTableToExcel(
        { companyName: company.name, reportTitle, periodLabel: `As at ${to}`, basisLabel: `Basis: ${basis}` },
        cols,
        rows,
        totals,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Code</th><th>Account Name</th><th>Type</th><th class="text-right">Debit</th><th class="text-right">Credit</th></tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td class="font-mono">${r[0]}</td>
                <td>${r[1]}</td>
                <td>${r[2]}</td>
                <td class="text-right">${r[3]}</td>
                <td class="text-right">${r[4]}</td>
              </tr>`,
              )
              .join("")}
            <tr class="total-row">
              <td colspan="3">Total</td>
              <td class="text-right">${data.totalDebit}</td>
              <td class="text-right">${data.totalCredit}</td>
            </tr>
          </tbody>
        </table>`;
    }
  } else if (report === "journal") {
    reportTitle = "Journal";
    const data = await getJournalReport(actor, { from, to, basis });
    const cols: ExcelTableColumn[] = [
      { header: "Date", width: 14 },
      { header: "Entry #", width: 12 },
      { header: "Doc #", width: 16 },
      { header: "Account", width: 32 },
      { header: "Party", width: 22 },
      { header: "Description", width: 36 },
      { header: "Debit", width: 16, isNumeric: true },
      { header: "Credit", width: 16, isNumeric: true },
    ];
    const rows: (string | number)[][] = [];
    for (const entry of data.entries) {
      for (const l of entry.lines) {
        rows.push([
          l.date,
          l.entryNo ? `#${l.entryNo}` : "",
          l.docNo || "",
          `${l.accountCode} ${l.accountName}`,
          l.partyName || "",
          l.description,
          l.debit,
          l.credit,
        ]);
      }
    }
    const totals = ["", "", "", "Total", "", "", data.totalDebit, data.totalCredit];

    if (format === "excel") {
      excelBuffer = await exportTableToExcel(
        { companyName: company.name, reportTitle, periodLabel: `${from} to ${to}`, basisLabel: `Basis: ${basis}` },
        cols,
        rows,
        totals,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Date</th><th>Entry #</th><th>Doc #</th><th>Account</th><th>Party</th><th>Description</th><th class="text-right">Debit</th><th class="text-right">Credit</th></tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td>${r[0]}</td>
                <td>${r[1]}</td>
                <td>${r[2]}</td>
                <td>${r[3]}</td>
                <td>${r[4]}</td>
                <td>${r[5]}</td>
                <td class="text-right">${r[6]}</td>
                <td class="text-right">${r[7]}</td>
              </tr>`,
              )
              .join("")}
            <tr class="total-row">
              <td colspan="6">Total</td>
              <td class="text-right">${data.totalDebit}</td>
              <td class="text-right">${data.totalCredit}</td>
            </tr>
          </tbody>
        </table>`;
    }
  } else if (report === "sales-by-customer") {
    reportTitle = "Sales by Customer Summary";
    const data = await getSalesByCustomer(actor, { from, to, basis });
    const cols: ExcelTableColumn[] = [
      { header: "Customer Name", width: 38 },
      { header: "Total Sales Amount", width: 22, isNumeric: true },
    ];
    const rows = data.rows.map((r) => [r.name, r.amount]);
    const totals = ["Total", data.total];

    if (format === "excel") {
      excelBuffer = await exportTableToExcel(
        { companyName: company.name, reportTitle, periodLabel: `${from} to ${to}`, basisLabel: `Basis: ${basis}` },
        cols,
        rows,
        totals,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Customer Name</th><th class="text-right">Total Sales Amount</th></tr>
          </thead>
          <tbody>
            ${rows.map((r) => `<tr><td>${r[0]}</td><td class="text-right">${r[1]}</td></tr>`).join("")}
            <tr class="total-row"><td>Total</td><td class="text-right">${data.total}</td></tr>
          </tbody>
        </table>`;
    }
  } else if (report === "sales-by-product") {
    reportTitle = "Sales by Product/Service Summary";
    const data = await getSalesByProduct(actor, { from, to, basis });
    const cols: ExcelTableColumn[] = [
      { header: "Product / Service", width: 34 },
      { header: "SKU", width: 16 },
      { header: "Type", width: 16 },
      { header: "Quantity", width: 14, isNumeric: true },
      { header: `Total (${company.homeCurrency})`, width: 18, isNumeric: true },
      { header: `Average Price (${company.homeCurrency})`, width: 18, isNumeric: true },
    ];
    const rows = data.rows.map((r) => [
      r.name,
      r.sku ?? "",
      r.type,
      r.quantity,
      r.amount,
      r.averagePrice,
    ]);
    const totals = ["Total", "", "", data.totalQuantity, data.totalAmount, ""];

    if (format === "excel") {
      excelBuffer = await exportTableToExcel(
        { companyName: company.name, reportTitle, periodLabel: `${from} to ${to}`, basisLabel: `Basis: ${basis}` },
        cols,
        rows,
        totals,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Product / Service</th><th>SKU</th><th>Type</th><th class="text-right">Quantity</th><th class="text-right">Total</th><th class="text-right">Average Price</th></tr>
          </thead>
          <tbody>
            ${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td class="text-right">${r[3]}</td><td class="text-right">${r[4]}</td><td class="text-right">${r[5]}</td></tr>`).join("")}
            <tr class="total-row"><td colspan="3">Total</td><td class="text-right">${data.totalQuantity}</td><td class="text-right">${data.totalAmount}</td><td></td></tr>
          </tbody>
        </table>`;
    }
  } else if (report === "expenses-by-vendor") {
    reportTitle = "Expenses by Vendor Summary";
    const data = await getExpensesByVendor(actor, { from, to, basis });
    const cols: ExcelTableColumn[] = [
      { header: "Vendor Name", width: 38 },
      { header: "Total Expense Amount", width: 22, isNumeric: true },
    ];
    const rows = data.rows.map((r) => [r.name, r.amount]);
    const totals = ["Total", data.total];

    if (format === "excel") {
      excelBuffer = await exportTableToExcel(
        { companyName: company.name, reportTitle, periodLabel: `${from} to ${to}`, basisLabel: `Basis: ${basis}` },
        cols,
        rows,
        totals,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Vendor Name</th><th class="text-right">Total Expense Amount</th></tr>
          </thead>
          <tbody>
            ${rows.map((r) => `<tr><td>${r[0]}</td><td class="text-right">${r[1]}</td></tr>`).join("")}
            <tr class="total-row"><td>Total</td><td class="text-right">${data.total}</td></tr>
          </tbody>
        </table>`;
    }
  } else if (report === "ar-ageing") {
    reportTitle = "Accounts Receivable Ageing";
    const data = await getArAgeing(actor, to);
    const cols: ExcelTableColumn[] = [
      { header: "Customer", width: 32 },
      { header: "Current", width: 16, isNumeric: true },
      { header: "1 – 30", width: 16, isNumeric: true },
      { header: "31 – 60", width: 16, isNumeric: true },
      { header: "61 – 90", width: 16, isNumeric: true },
      { header: "91 and over", width: 16, isNumeric: true },
      { header: "Total", width: 18, isNumeric: true },
    ];
    const rows = data.rows.map((r) => [r.customerName, ...r.buckets, r.total]);
    const totals = ["Total", ...data.totals, data.total];

    if (format === "excel") {
      excelBuffer = await exportTableToExcel(
        { companyName: company.name, reportTitle, periodLabel: `As at ${to}` },
        cols,
        rows,
        totals,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Customer</th><th class="text-right">Current</th><th class="text-right">1-30</th><th class="text-right">31-60</th><th class="text-right">61-90</th><th class="text-right">91+</th><th class="text-right">Total</th></tr>
          </thead>
          <tbody>
            ${rows.map((r) => `<tr><td>${r[0]}</td><td class="text-right">${r[1]}</td><td class="text-right">${r[2]}</td><td class="text-right">${r[3]}</td><td class="text-right">${r[4]}</td><td class="text-right">${r[5]}</td><td class="text-right font-medium">${r[6]}</td></tr>`).join("")}
            <tr class="total-row"><td>Total</td><td class="text-right">${data.totals[0]}</td><td class="text-right">${data.totals[1]}</td><td class="text-right">${data.totals[2]}</td><td class="text-right">${data.totals[3]}</td><td class="text-right">${data.totals[4]}</td><td class="text-right">${data.total}</td></tr>
          </tbody>
        </table>`;
    }
  } else if (report === "ap-ageing") {
    reportTitle = "Accounts Payable Ageing";
    const data = await getApAgeing(actor, to);
    const cols: ExcelTableColumn[] = [
      { header: "Vendor", width: 32 },
      { header: "Current", width: 16, isNumeric: true },
      { header: "1 – 30", width: 16, isNumeric: true },
      { header: "31 – 60", width: 16, isNumeric: true },
      { header: "61 – 90", width: 16, isNumeric: true },
      { header: "91 and over", width: 16, isNumeric: true },
      { header: "Total", width: 18, isNumeric: true },
    ];
    const rows = data.rows.map((r) => [r.vendorName, ...r.buckets, r.total]);
    const totals = ["Total", ...data.totals, data.total];

    if (format === "excel") {
      excelBuffer = await exportTableToExcel(
        { companyName: company.name, reportTitle, periodLabel: `As at ${to}` },
        cols,
        rows,
        totals,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Vendor</th><th class="text-right">Current</th><th class="text-right">1-30</th><th class="text-right">31-60</th><th class="text-right">61-90</th><th class="text-right">91+</th><th class="text-right">Total</th></tr>
          </thead>
          <tbody>
            ${rows.map((r) => `<tr><td>${r[0]}</td><td class="text-right">${r[1]}</td><td class="text-right">${r[2]}</td><td class="text-right">${r[3]}</td><td class="text-right">${r[4]}</td><td class="text-right">${r[5]}</td><td class="text-right font-medium">${r[6]}</td></tr>`).join("")}
            <tr class="total-row"><td>Total</td><td class="text-right">${data.totals[0]}</td><td class="text-right">${data.totals[1]}</td><td class="text-right">${data.totals[2]}</td><td class="text-right">${data.totals[3]}</td><td class="text-right">${data.totals[4]}</td><td class="text-right">${data.total}</td></tr>
          </tbody>
        </table>`;
    }
  } else if (report === "ifrs-financial-position") {
    reportTitle = "Statement of Financial Position";
    const data = await getFinancialPosition(actor, { asOf: to, compare });
    const colLabels = data.columns.map((c) => `As at ${c}`);
    const groups: ExcelStatementGroup[] = [
      {
        title: "Statement Lines",
        rows: data.rows.map((r) => ({
          name: r.label,
          amounts: r.amounts,
          isBold: r.kind === "total" || r.kind === "subtotal",
        })),
      },
    ];

    if (format === "excel") {
      excelBuffer = await exportStatementToExcel(
        { companyName: company.name, reportTitle, periodLabel: `As at ${to}`, basisLabel: "IFRS Accrual basis" },
        colLabels,
        groups,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Line Item</th>${colLabels.map((c) => `<th class="text-right">${c}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${data.rows.map((r) => `<tr class="${r.kind === 'heading' ? 'heading-row' : r.kind === 'total' ? 'total-row' : r.kind === 'subtotal' ? 'subtotal-row' : ''}"><td>${r.label}</td>${r.amounts.map((a) => `<td class="text-right">${a}</td>`).join("")}</tr>`).join("")}
          </tbody>
        </table>`;
    }
  } else if (report === "ifrs-cash-flows") {
    reportTitle = "Statement of Cash Flows";
    const data = await getCashFlows(actor, { from, to, method: "INDIRECT" });
    const colLabels = data.columns.map((c) => `${c.from} to ${c.to}`);
    const groups: ExcelStatementGroup[] = [
      {
        title: "Cash Flows",
        rows: data.rows.map((r) => ({
          name: r.label,
          amounts: r.amounts,
          isBold: r.kind === "total" || r.kind === "subtotal",
        })),
      },
    ];

    if (format === "excel") {
      excelBuffer = await exportStatementToExcel(
        { companyName: company.name, reportTitle, periodLabel: `${from} to ${to}`, basisLabel: "Indirect method" },
        colLabels,
        groups,
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Activity / Line Item</th>${colLabels.map((c) => `<th class="text-right">${c}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${data.rows.map((r) => `<tr class="${r.kind === 'heading' ? 'heading-row' : r.kind === 'total' ? 'total-row' : r.kind === 'subtotal' ? 'subtotal-row' : ''}"><td>${r.label}</td>${r.amounts.map((a) => `<td class="text-right">${a}</td>`).join("")}</tr>`).join("")}
          </tbody>
        </table>`;
    }
  } else if (report === "budget-vs-actuals") {
    reportTitle = "Budget vs Actuals";
    let bId = searchParams.get("budgetId");
    if (!bId) {
      const allBudgets = await listBudgets(actor);
      if (allBudgets.length === 0) {
        return NextResponse.json({ error: "No budgets found for this company." }, { status: 400 });
      }
      bId = allBudgets[0].id;
    }
    const data = await getBudgetVsActuals(actor, { budgetId: bId, from, to, basis });
    const colLabels = ["Actual", "Budget", "Variance", "% of Budget"];
    const groups: ExcelStatementGroup[] = [
      {
        title: data.income.label,
        rows: data.income.rows.map((r) => ({
          code: r.code,
          name: r.name,
          amounts: [r.actual, r.budget, r.variance, r.percentOfBudget],
          depth: r.depth,
        })),
        totalLabel: "Total Income",
        totalAmounts: [data.income.totalActual, data.income.totalBudget, data.income.totalVariance, data.income.totalPercentOfBudget],
      },
      {
        title: data.costOfSales.label,
        rows: data.costOfSales.rows.map((r) => ({
          code: r.code,
          name: r.name,
          amounts: [r.actual, r.budget, r.variance, r.percentOfBudget],
          depth: r.depth,
        })),
        totalLabel: "Total Cost of Sales",
        totalAmounts: [data.costOfSales.totalActual, data.costOfSales.totalBudget, data.costOfSales.totalVariance, data.costOfSales.totalPercentOfBudget],
      },
      {
        title: "",
        rows: [{
          name: "Gross Profit",
          amounts: [data.grossProfit.actual, data.grossProfit.budget, data.grossProfit.variance, data.grossProfit.percentOfBudget],
          isBold: true,
        }],
      },
      {
        title: data.expenses.label,
        rows: data.expenses.rows.map((r) => ({
          code: r.code,
          name: r.name,
          amounts: [r.actual, r.budget, r.variance, r.percentOfBudget],
          depth: r.depth,
        })),
        totalLabel: "Total Expenses",
        totalAmounts: [data.expenses.totalActual, data.expenses.totalBudget, data.expenses.totalVariance, data.expenses.totalPercentOfBudget],
      },
      {
        title: "",
        rows: [{
          name: "Net Operating Income",
          amounts: [data.netOperatingIncome.actual, data.netOperatingIncome.budget, data.netOperatingIncome.variance, data.netOperatingIncome.percentOfBudget],
          isBold: true,
        }],
      },
      {
        title: data.otherIncome.label,
        rows: data.otherIncome.rows.map((r) => ({
          code: r.code,
          name: r.name,
          amounts: [r.actual, r.budget, r.variance, r.percentOfBudget],
          depth: r.depth,
        })),
        totalLabel: "Total Other Income",
        totalAmounts: [data.otherIncome.totalActual, data.otherIncome.totalBudget, data.otherIncome.totalVariance, data.otherIncome.totalPercentOfBudget],
      },
      {
        title: data.otherExpenses.label,
        rows: data.otherExpenses.rows.map((r) => ({
          code: r.code,
          name: r.name,
          amounts: [r.actual, r.budget, r.variance, r.percentOfBudget],
          depth: r.depth,
        })),
        totalLabel: "Total Other Expenses",
        totalAmounts: [data.otherExpenses.totalActual, data.otherExpenses.totalBudget, data.otherExpenses.totalVariance, data.otherExpenses.totalPercentOfBudget],
      },
    ];

    if (format === "excel") {
      excelBuffer = await exportStatementToExcel(
        {
          companyName: company.name,
          reportTitle: `Budget vs Actuals: ${data.budgetName}`,
          periodLabel: `${from} to ${to}`,
          basisLabel: `Accounting method: ${basis}`,
        },
        colLabels,
        groups,
        {
          label: "Net Income",
          amounts: [data.netIncome.actual, data.netIncome.budget, data.netIncome.variance, data.netIncome.percentOfBudget],
        },
      );
    } else {
      htmlContent = `
        <table>
          <thead>
            <tr><th>Account</th>${colLabels.map((c) => `<th class="text-right">${c}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${groups
              .map(
                (g) => `
              ${g.title ? `<tr class="heading-row"><td colspan="5">${g.title}</td></tr>` : ""}
              ${g.rows
                .map(
                  (r) => `
                <tr class="${r.isBold ? "subtotal-row" : ""}">
                  <td style="padding-left: ${(r.depth ?? 0) * 16}px;">${r.code ? `<span class="font-mono">[${r.code}]</span> ` : ""}${r.name}</td>
                  ${r.amounts.map((a) => `<td class="text-right">${a}</td>`).join("")}
                </tr>`,
                )
                .join("")}
              ${
                g.totalLabel
                  ? `<tr class="total-row font-semibold"><td>${g.totalLabel}</td>${g.totalAmounts?.map((a) => `<td class="text-right">${a}</td>`).join("")}</tr>`
                  : ""
              }`,
              )
              .join("")}
            <tr class="total-row font-bold">
              <td>Net Income</td>
              <td class="text-right">${data.netIncome.actual}</td>
              <td class="text-right">${data.netIncome.budget}</td>
              <td class="text-right">${data.netIncome.variance}</td>
              <td class="text-right">${data.netIncome.percentOfBudget}</td>
            </tr>
          </tbody>
        </table>`;
    }
  } else {
    return NextResponse.json({ error: "Unsupported report type." }, { status: 400 });
  }

  if (format === "excel" && excelBuffer) {
    return new NextResponse(new Uint8Array(excelBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
      },
    });
  }

  // Format PDF
  const fullHtml = buildReportHtml(
    {
      companyName: company.name,
      reportTitle,
      periodLabel: `Period: ${from} to ${to}`,
      basisLabel: `Basis: ${basis}`,
      landscape: report === "journal" || report === "ar-ageing" || report === "ap-ageing",
    },
    htmlContent,
  );

  const pdfBuffer = await generatePdf(fullHtml, {
    landscape: report === "journal" || report === "ar-ageing" || report === "ap-ageing",
  });

  return new NextResponse(new Uint8Array(pdfBuffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}.pdf"`,
    },
  });
}
