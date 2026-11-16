import ExcelJS from "exceljs";
import { fiscalYearStart, type ISODate } from "@/ledger/dates";
import { assertCan, type Actor } from "@/lib/rbac";
import { getReportNotes } from "@/modules/reports/notes";
import { getCompany } from "@/modules/companies/service";
import { getGeneralLedger } from "../general-ledger";
import { getCashFlows } from "../ifrs/cash-flows";
import { getFinancialPosition } from "../ifrs/financial-position";
import { getIfrsProfitOrLoss } from "../ifrs/profit-or-loss";
import { getApAgeing } from "../payables";
import { getArAgeing } from "../receivables";
import { getTrialBalance } from "../trial-balance";
import type { Basis } from "../engine/ledger-lines";
import { createStyledReportWorksheet } from "./excel";

const MONEY_FORMAT = "#,##0.00;(#,##0.00);\"-\"";

function num(val: string | number | undefined | null): number {
  if (typeof val === "number") return val;
  if (!val || val === "-") return 0;
  const n = parseFloat(String(val).replace(/,/g, "").trim());
  return isNaN(n) ? 0 : n;
}

export async function generateAuditorPack(
  actor: Actor,
  params: { asOf: ISODate; from?: ISODate; basis?: Basis },
): Promise<Buffer> {
  assertCan(actor, "reports.export");
  const company = await getCompany(actor);
  const asOf = params.asOf;
  const from = params.from || fiscalYearStart(asOf, company.fiscalYearStartMonth);
  const basis = params.basis || "ACCRUAL";

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "FinexERP";
  workbook.created = new Date();

  // 1. Index Sheet
  const indexWs = workbook.addWorksheet("Audit Index", { views: [{ showGridLines: true }] });
  indexWs.getColumn(1).width = 5;
  indexWs.getColumn(2).width = 35;
  indexWs.getColumn(3).width = 45;

  const titleRow = indexWs.addRow(["", "STATUTORY AUDIT & FINANCIAL REPORTING PACK"]);
  titleRow.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF1E3A8A" } };
  indexWs.addRow(["", `Company: ${company.name}`]).font = { bold: true };
  indexWs.addRow(["", `Reporting Period: ${from} to ${asOf}`]);
  indexWs.addRow(["", `Statutory Framework: IFRS / Bangladesh Companies Act 1994 (Sec. 181-185)`]);
  indexWs.addRow(["", `Accounting Method: ${basis === "CASH" ? "Cash basis (Management view)" : "Accrual basis"}`]);
  indexWs.addRow(["", `Generated: ${new Date().toISOString().replace("T", " ").slice(0, 19)} UTC`]);
  indexWs.addRow([]);

  const tocHeader = indexWs.addRow(["", "Section", "Worksheet Name"]);
  tocHeader.font = { bold: true };
  tocHeader.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    c.border = { bottom: { style: "medium", color: { argb: "FF9CA3AF" } } };
  });

  const sections = [
    ["1", "Trial Balance", "01. Trial Balance"],
    ["2", "Statement of Financial Position (IAS 1)", "02. Financial Position"],
    ["3", "Statement of Profit or Loss & OCI (IAS 1)", "03. Profit or Loss"],
    ["4", "Statement of Cash Flows (IAS 7)", "04. Cash Flows"],
    ["5", "General Ledger Detail", "05. General Ledger"],
    ["6", "Accounts Receivable Schedule", "06. AR Schedule"],
    ["7", "Accounts Payable Schedule", "07. AP Schedule"],
    ["8", "Accounting Policies & Notes", "08. Policies & Notes"],
  ];
  for (const s of sections) {
    indexWs.addRow(["", s[1], s[2]]);
  }

  // 2. Trial Balance
  const tb = await getTrialBalance(actor, asOf, basis);
  const tbWs = createStyledReportWorksheet(workbook, "01. Trial Balance", {
    companyName: company.name,
    reportTitle: "Trial Balance",
    periodLabel: `As at ${asOf}`,
    basisLabel: `Basis: ${basis}`,
  });
  const tbCols = ["Account Code", "Account Name", "Type", "Debit", "Credit"];
  const tbHeader = tbWs.addRow(tbCols);
  tbHeader.font = { bold: true };
  tbHeader.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    if (i >= 4) c.alignment = { horizontal: "right" };
  });

  for (const r of tb.rows) {
    const row = tbWs.addRow([r.code, r.name, r.accountType, num(r.debit), num(r.credit)]);
    row.getCell(4).numFmt = MONEY_FORMAT;
    row.getCell(5).numFmt = MONEY_FORMAT;
  }
  const tbTotal = tbWs.addRow(["", "Total", "", num(tb.totalDebit), num(tb.totalCredit)]);
  tbTotal.font = { bold: true };
  tbTotal.getCell(4).numFmt = MONEY_FORMAT;
  tbTotal.getCell(5).numFmt = MONEY_FORMAT;
  tbTotal.eachCell((c) => {
    c.border = { top: { style: "thin" }, bottom: { style: "double" } };
  });
  tbWs.getColumn(1).width = 14;
  tbWs.getColumn(2).width = 35;
  tbWs.getColumn(3).width = 18;
  tbWs.getColumn(4).width = 18;
  tbWs.getColumn(5).width = 18;

  // 3. Statement of Financial Position (SFP)
  const sfp = await getFinancialPosition(actor, { asOf, compare: "PRIOR_YEAR" });
  const sfpWs = createStyledReportWorksheet(workbook, "02. Financial Position", {
    companyName: company.name,
    reportTitle: "Statement of Financial Position",
    periodLabel: `As at ${asOf}`,
    basisLabel: "IFRS Accrual basis",
  });
  const sfpCols = ["Line Item", ...sfp.columns.map((c) => `As at ${c}`)];
  const sfpHeader = sfpWs.addRow(sfpCols);
  sfpHeader.font = { bold: true };
  sfpHeader.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    if (i > 1) c.alignment = { horizontal: "right" };
  });

  for (const r of sfp.rows) {
    if (r.kind === "heading") {
      const hRow = sfpWs.addRow([r.label]);
      hRow.font = { bold: true };
    } else {
      const isSub = r.kind === "subtotal";
      const isTotal = r.kind === "total";
      const row = sfpWs.addRow([
        isSub || isTotal ? r.label : `  ${r.label}`,
        ...r.amounts.map((a) => num(a)),
      ]);
      row.font = { bold: isSub || isTotal };
      row.eachCell((c, i) => {
        if (i > 1) {
          c.numFmt = MONEY_FORMAT;
          c.alignment = { horizontal: "right" };
        }
        if (isTotal) c.border = { top: { style: "thin" }, bottom: { style: "double" } };
        else if (isSub) c.border = { top: { style: "thin" }, bottom: { style: "thin" } };
      });
    }
  }
  sfpWs.getColumn(1).width = 45;
  sfpWs.getColumn(2).width = 18;
  sfpWs.getColumn(3).width = 18;

  // 4. Profit or Loss & OCI
  const pl = await getIfrsProfitOrLoss(actor, { from, to: asOf, compare: "PRIOR_YEAR" });
  const plWs = createStyledReportWorksheet(workbook, "03. Profit or Loss", {
    companyName: company.name,
    reportTitle: "Statement of Profit or Loss and Other Comprehensive Income",
    periodLabel: `For the period ${from} to ${asOf}`,
    basisLabel: "IFRS Accrual basis",
  });
  const plCols = ["Line Item", ...pl.columns.map((c) => `${c.from} to ${c.to}`)];
  const plHeader = plWs.addRow(plCols);
  plHeader.font = { bold: true };
  plHeader.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    if (i > 1) c.alignment = { horizontal: "right" };
  });

  for (const r of pl.rows) {
    if (r.kind === "heading") {
      const hRow = plWs.addRow([r.label]);
      hRow.font = { bold: true };
    } else {
      const isSub = r.kind === "subtotal";
      const isTotal = r.kind === "total";
      const row = plWs.addRow([
        isSub || isTotal ? r.label : `  ${r.label}`,
        ...r.amounts.map((a) => num(a)),
      ]);
      row.font = { bold: isSub || isTotal };
      row.eachCell((c, i) => {
        if (i > 1) {
          c.numFmt = MONEY_FORMAT;
          c.alignment = { horizontal: "right" };
        }
        if (isTotal) c.border = { top: { style: "thin" }, bottom: { style: "double" } };
        else if (isSub) c.border = { top: { style: "thin" }, bottom: { style: "thin" } };
      });
    }
  }
  plWs.getColumn(1).width = 45;
  plWs.getColumn(2).width = 20;
  plWs.getColumn(3).width = 20;

  // 5. Cash Flows
  const cf = await getCashFlows(actor, { from, to: asOf, method: "INDIRECT" });
  const cfWs = createStyledReportWorksheet(workbook, "04. Cash Flows", {
    companyName: company.name,
    reportTitle: "Statement of Cash Flows (IAS 7)",
    periodLabel: `For the period ${from} to ${asOf}`,
    basisLabel: "Indirect method",
  });
  const cfCols = ["Activity / Line Item", ...cf.columns.map((c) => `${c.from} to ${c.to}`)];
  const cfHeader = cfWs.addRow(cfCols);
  cfHeader.font = { bold: true };
  cfHeader.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    if (i > 1) c.alignment = { horizontal: "right" };
  });

  for (const r of cf.rows) {
    if (r.kind === "heading") {
      const hRow = cfWs.addRow([r.label]);
      hRow.font = { bold: true };
    } else {
      const isSub = r.kind === "subtotal";
      const isTotal = r.kind === "total";
      const row = cfWs.addRow([
        isSub || isTotal ? r.label : `  ${r.label}`,
        ...r.amounts.map((a) => num(a)),
      ]);
      row.font = { bold: isSub || isTotal };
      row.eachCell((c, i) => {
        if (i > 1) {
          c.numFmt = MONEY_FORMAT;
          c.alignment = { horizontal: "right" };
        }
        if (isTotal) c.border = { top: { style: "thin" }, bottom: { style: "double" } };
        else if (isSub) c.border = { top: { style: "thin" }, bottom: { style: "thin" } };
      });
    }
  }
  cfWs.getColumn(1).width = 48;
  cfWs.getColumn(2).width = 20;

  // 6. General Ledger
  const gl = await getGeneralLedger(actor, { from, to: asOf, basis });
  const glWs = createStyledReportWorksheet(workbook, "05. General Ledger", {
    companyName: company.name,
    reportTitle: "General Ledger",
    periodLabel: `From ${from} to ${asOf}`,
    basisLabel: `Basis: ${basis}`,
  });
  const glCols = ["Date", "Doc No", "Description", "Debit", "Credit", "Balance"];
  const glHeader = glWs.addRow(glCols);
  glHeader.font = { bold: true };
  glHeader.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    if (i >= 4) c.alignment = { horizontal: "right" };
  });

  for (const acc of gl.accounts) {
    const accRow = glWs.addRow([`${acc.code} ${acc.name} (Opening: ${acc.opening})`]);
    accRow.font = { bold: true, color: { argb: "FF1F2937" } };

    for (const l of acc.lines) {
      const row = glWs.addRow([
        l.date,
        l.docNo || (l.entryNo ? `JE #${l.entryNo}` : ""),
        l.description,
        num(l.debit),
        num(l.credit),
        num(l.balance),
      ]);
      row.getCell(4).numFmt = MONEY_FORMAT;
      row.getCell(5).numFmt = MONEY_FORMAT;
      row.getCell(6).numFmt = MONEY_FORMAT;
    }
    const cRow = glWs.addRow(["", "", "Closing Balance", "", "", num(acc.closing)]);
    cRow.font = { bold: true };
    cRow.getCell(6).numFmt = MONEY_FORMAT;
    cRow.getCell(6).border = { bottom: { style: "thin" } };
    glWs.addRow([]);
  }
  glWs.getColumn(1).width = 14;
  glWs.getColumn(2).width = 16;
  glWs.getColumn(3).width = 35;
  glWs.getColumn(4).width = 16;
  glWs.getColumn(5).width = 16;
  glWs.getColumn(6).width = 18;

  // 7. AR Schedule
  const ar = await getArAgeing(actor, asOf);
  const arWs = createStyledReportWorksheet(workbook, "06. AR Schedule", {
    companyName: company.name,
    reportTitle: "Accounts Receivable Ageing Schedule",
    periodLabel: `As at ${asOf}`,
  });
  const arCols = ["Customer", "Current", "1 – 30", "31 – 60", "61 – 90", "91+", "Total"];
  const arHeader = arWs.addRow(arCols);
  arHeader.font = { bold: true };
  arHeader.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    if (i > 1) c.alignment = { horizontal: "right" };
  });

  for (const row of ar.rows) {
    const r = arWs.addRow([
      row.customerName,
      ...row.buckets.map(num),
      num(row.total),
    ]);
    r.eachCell((c, i) => {
      if (i > 1) {
        c.numFmt = MONEY_FORMAT;
        c.alignment = { horizontal: "right" };
      }
    });
  }
  const arTotal = arWs.addRow(["Total Receivables", ...ar.totals.map(num), num(ar.total)]);
  arTotal.font = { bold: true };
  arTotal.eachCell((c, i) => {
    if (i > 1) {
      c.numFmt = MONEY_FORMAT;
      c.alignment = { horizontal: "right" };
    }
    c.border = { top: { style: "thin" }, bottom: { style: "double" } };
  });
  arWs.getColumn(1).width = 30;
  for (let i = 2; i <= 7; i++) arWs.getColumn(i).width = 15;

  // 8. AP Schedule
  const ap = await getApAgeing(actor, asOf);
  const apWs = createStyledReportWorksheet(workbook, "07. AP Schedule", {
    companyName: company.name,
    reportTitle: "Accounts Payable Ageing Schedule",
    periodLabel: `As at ${asOf}`,
  });
  const apCols = ["Vendor", "Current", "1 – 30", "31 – 60", "61 – 90", "91+", "Total"];
  const apHeader = apWs.addRow(apCols);
  apHeader.font = { bold: true };
  apHeader.eachCell((c, i) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    if (i > 1) c.alignment = { horizontal: "right" };
  });

  for (const row of ap.rows) {
    const r = apWs.addRow([
      row.vendorName,
      ...row.buckets.map(num),
      num(row.total),
    ]);
    r.eachCell((c, i) => {
      if (i > 1) {
        c.numFmt = MONEY_FORMAT;
        c.alignment = { horizontal: "right" };
      }
    });
  }
  const apTotal = apWs.addRow(["Total Payables", ...ap.totals.map(num), num(ap.total)]);
  apTotal.font = { bold: true };
  apTotal.eachCell((c, i) => {
    if (i > 1) {
      c.numFmt = MONEY_FORMAT;
      c.alignment = { horizontal: "right" };
    }
    c.border = { top: { style: "thin" }, bottom: { style: "double" } };
  });
  apWs.getColumn(1).width = 30;
  for (let i = 2; i <= 7; i++) apWs.getColumn(i).width = 15;

  // 9. Accounting Policies & Notes
  const notes = await getReportNotes(actor, asOf);
  const notesWs = createStyledReportWorksheet(workbook, "08. Policies & Notes", {
    companyName: company.name,
    reportTitle: "Accounting Policies & Statutory Notes",
    periodLabel: `Fiscal Year Ended ${asOf}`,
  });
  notesWs.getColumn(1).width = 30;
  notesWs.getColumn(2).width = 70;

  const nHeader = notesWs.addRow(["Category", "Title & Notes Content"]);
  nHeader.font = { bold: true };
  nHeader.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    c.border = { bottom: { style: "medium" } };
  });

  if (notes.length === 0) {
    notesWs.addRow(["General", "No explicit free-text notes saved for this fiscal year."]);
  } else {
    for (const n of notes) {
      const row = notesWs.addRow([n.kindLabel, `${n.title}\n\n${n.body}`]);
      row.getCell(2).alignment = { wrapText: true };
    }
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
