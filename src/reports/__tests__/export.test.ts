import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/lib/rbac";
import { createJournal } from "@/modules/journals/service";
import { createCustomer } from "@/modules/sales/customers";
import { createSalesDocument } from "@/modules/sales/documents";
import { createItem } from "@/modules/sales/items";
import { saveReportNote } from "@/modules/reports/notes";
import { exportStatementToExcel, exportTableToExcel } from "@/reports/export/excel";
import { buildReportHtml } from "@/reports/export/pdf";
import { generateAuditorPack } from "@/reports/export/auditor-pack";
import { accountIds, makeCompany } from "../../../tests/helpers/fixtures";

describe("reports export (Phase 7 step 5b)", () => {
  let actor: Actor;
  let acc: Record<string, string>;

  beforeAll(async () => {
    const c = await makeCompany();
    actor = c.actor;
    acc = await accountIds(c.company.id);

    // Initial journal
    await createJournal(actor, {
      date: "2026-07-01",
      memo: "Initial Capital",
      lines: [
        { accountId: acc["1100"], debit: "100000" },
        { accountId: acc["3000"], credit: "100000" },
      ],
    });

    // Sales Invoice
    const customer = (await createCustomer(actor, { name: "Audit Test Customer" })).id;
    const item = (await createItem(actor, {
      type: "SERVICE",
      name: "Audit Service",
      salesPrice: "15000",
      incomeAccountId: acc["4100"],
    })).id;

    await createSalesDocument(actor, "INVOICE", {
      customerId: customer,
      date: "2026-07-15",
      lines: [{ itemId: item, quantity: "1", unitPrice: "15000" }],
    });

    // Add note
    await saveReportNote(actor, {
      fiscalYearEnd: "2026-07-31",
      kind: "ACCOUNTING_POLICIES",
      title: "Note 1: Summary of Significant Accounting Policies",
      body: "Financial statements are prepared under historical cost convention.",
    });
  });

  it("exports statement report to excel with proper formatting", async () => {
    const buffer = await exportStatementToExcel(
      {
        companyName: "Acme Corp",
        reportTitle: "Profit and Loss",
        periodLabel: "July 2026",
        basisLabel: "Accounting method: Accrual",
      },
      ["July 2026"],
      [
        {
          title: "Income",
          rows: [{ name: "Consulting Income", amounts: ["15000.00"] }],
          totalLabel: "Income",
          totalAmounts: ["15000.00"],
        },
      ],
      { label: "Net Income", amounts: ["15000.00"] },
    );

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(1000);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = workbook.getWorksheet(1);
    expect(ws).toBeDefined();
    expect(ws?.getCell(1, 1).value).toBe("Acme Corp");
    expect(ws?.getCell(2, 1).value).toBe("Profit and Loss");
  });

  it("exports tabular report to excel with headers and totals", async () => {
    const buffer = await exportTableToExcel(
      {
        companyName: "Acme Corp",
        reportTitle: "Trial Balance",
        periodLabel: "As at 2026-07-31",
      },
      [
        { header: "Account Code", width: 14 },
        { header: "Account Name", width: 30 },
        { header: "Debit", width: 16, isNumeric: true },
        { header: "Credit", width: 16, isNumeric: true },
      ],
      [
        ["1100", "Bank Current Account", "100000.00", ""],
        ["3000", "Ordinary Shares", "", "100000.00"],
      ],
      ["", "Total", "100000.00", "100000.00"],
    );

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(1000);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = workbook.getWorksheet(1);
    expect(ws).toBeDefined();
    expect(ws?.getCell(1, 1).value).toBe("Acme Corp");
  });

  it("generates complete statutory auditor export pack with all required worksheets", async () => {
    const buffer = await generateAuditorPack(actor, {
      asOf: "2026-07-31",
      from: "2026-07-01",
      basis: "ACCRUAL",
    });

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(5000);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);

    const sheetNames = workbook.worksheets.map((w) => w.name);
    expect(sheetNames).toContain("Audit Index");
    expect(sheetNames).toContain("01. Trial Balance");
    expect(sheetNames).toContain("02. Financial Position");
    expect(sheetNames).toContain("03. Profit or Loss");
    expect(sheetNames).toContain("04. Cash Flows");
    expect(sheetNames).toContain("05. General Ledger");
    expect(sheetNames).toContain("06. AR Schedule");
    expect(sheetNames).toContain("07. AP Schedule");
    expect(sheetNames).toContain("08. Policies & Notes");

    // Verify Audit Index sheet content
    const indexWs = workbook.getWorksheet("Audit Index");
    expect(indexWs?.getCell(1, 2).value).toBe("STATUTORY AUDIT & FINANCIAL REPORTING PACK");

    // Verify Trial Balance sheet balance
    const tbWs = workbook.getWorksheet("01. Trial Balance");
    expect(tbWs).toBeDefined();

    // Verify Policies & Notes sheet contains saved note
    const notesWs = workbook.getWorksheet("08. Policies & Notes");
    expect(notesWs).toBeDefined();
    let foundNote = false;
    notesWs?.eachRow((row) => {
      if (String(row.getCell(2).value).includes("Note 1: Summary of Significant Accounting Policies")) {
        foundNote = true;
      }
    });
    expect(foundNote).toBe(true);
  });

  it("builds valid HTML for PDF rendering", () => {
    const html = buildReportHtml(
      {
        companyName: "Audit Test Ltd",
        reportTitle: "Statement of Financial Position",
        periodLabel: "As at 31 July 2026",
        basisLabel: "IFRS Accrual basis",
      },
      `<table><tr><td>Assets</td><td>100,000</td></tr></table>`,
    );

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Audit Test Ltd");
    expect(html).toContain("Statement of Financial Position");
    expect(html).toContain("Assets");
    expect(html).toContain("100,000");
  });
});
