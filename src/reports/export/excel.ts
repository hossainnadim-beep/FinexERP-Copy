import ExcelJS from "exceljs";

export interface ExcelExportOptions {
  companyName: string;
  reportTitle: string;
  periodLabel?: string;
  basisLabel?: string;
  notes?: string[];
}

export interface ExcelStatementGroup {
  title: string;
  rows: {
    code?: string;
    name: string;
    amounts: (string | number)[];
    depth?: number;
    abnormal?: boolean;
    isBold?: boolean;
  }[];
  totalLabel?: string;
  totalAmounts?: (string | number)[];
}

export interface ExcelTableColumn {
  header: string;
  key?: string;
  width?: number;
  align?: "left" | "center" | "right";
  isNumeric?: boolean;
}

const MONEY_FORMAT = "#,##0.00;(#,##0.00);\"-\"";

function parseNum(val: string | number): number | string {
  if (typeof val === "number") return val;
  if (!val || val.trim() === "" || val === "-") return 0;
  const cleaned = val.replace(/,/g, "").trim();
  if (cleaned.endsWith("%")) return cleaned;
  const n = parseFloat(cleaned);
  return isNaN(n) ? val : n;
}

/**
 * Creates a standard pre-styled worksheet with report headers (Company, Title, Period, Basis).
 */
export function createStyledReportWorksheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  options: ExcelExportOptions,
) {
  const ws = workbook.addWorksheet(sheetName.substring(0, 31), {
    views: [{ showGridLines: true }],
  });

  // Company Name
  const row1 = ws.addRow([options.companyName]);
  row1.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF1F2937" } };

  // Report Title
  const row2 = ws.addRow([options.reportTitle]);
  row2.font = { name: "Calibri", size: 12, bold: true, color: { argb: "FF374151" } };

  // Period / Date
  if (options.periodLabel) {
    const row3 = ws.addRow([options.periodLabel]);
    row3.font = { name: "Calibri", size: 10, italic: true, color: { argb: "FF6B7280" } };
  }

  // Accounting Method (Basis)
  if (options.basisLabel) {
    const row4 = ws.addRow([options.basisLabel]);
    row4.font = { name: "Calibri", size: 9, color: { argb: "FF9CA3AF" } };
  }

  // Blank row before table
  ws.addRow([]);

  return ws;
}

/**
 * Exports financial statements (P&L, Balance Sheet, IFRS statements) to Excel.
 */
export async function exportStatementToExcel(
  options: ExcelExportOptions,
  columns: string[],
  groups: ExcelStatementGroup[],
  grandTotal?: { label: string; amounts: (string | number)[] },
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "FinexERP";
  workbook.created = new Date();

  const ws = createStyledReportWorksheet(workbook, options.reportTitle, options);

  // Table Header row
  const headerValues = ["Account / Line", ...columns];
  const headerRow = ws.addRow(headerValues);
  headerRow.height = 24;
  headerRow.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF111827" } };
  headerRow.alignment = { vertical: "middle" };
  headerRow.eachCell((cell, colNum) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF3F4F6" },
    };
    cell.border = {
      top: { style: "thin", color: { argb: "FFE5E7EB" } },
      bottom: { style: "medium", color: { argb: "FF9CA3AF" } },
    };
    if (colNum > 1) cell.alignment = { horizontal: "right", vertical: "middle" };
  });

  // Groups and Rows
  for (const group of groups) {
    // Group Title
    if (group.title) {
      const gRow = ws.addRow([group.title]);
      gRow.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF111827" } };
      gRow.height = 20;
    }

    // Detail rows
    for (const r of group.rows) {
      const indent = "  ".repeat(r.depth ?? 1);
      const nameCol = `${indent}${r.code ? `[${r.code}] ` : ""}${r.name}${r.abnormal ? " (Abnormal)" : ""}`;
      const numAmounts = r.amounts.map(parseNum);

      const dRow = ws.addRow([nameCol, ...numAmounts]);
      dRow.font = { name: "Calibri", size: 10, bold: !!r.isBold };
      dRow.height = 18;

      dRow.eachCell((cell, colNum) => {
        if (colNum > 1) {
          cell.alignment = { horizontal: "right" };
          if (typeof cell.value === "number") cell.numFmt = MONEY_FORMAT;
        }
      });
    }

    // Subtotal
    if (group.totalLabel && group.totalAmounts) {
      const subAmounts = group.totalAmounts.map(parseNum);
      const subRow = ws.addRow([`Total ${group.totalLabel}`, ...subAmounts]);
      subRow.font = { name: "Calibri", size: 10, bold: true };
      subRow.height = 20;
      subRow.eachCell((cell, colNum) => {
        cell.border = {
          top: { style: "thin", color: { argb: "FFD1D5DB" } },
          bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
        };
        if (colNum > 1) {
          cell.alignment = { horizontal: "right" };
          if (typeof cell.value === "number") cell.numFmt = MONEY_FORMAT;
        }
      });
    }

    ws.addRow([]); // Blank line between groups
  }

  // Grand Total
  if (grandTotal) {
    const totalAmounts = grandTotal.amounts.map(parseNum);
    const gRow = ws.addRow([grandTotal.label, ...totalAmounts]);
    gRow.font = { name: "Calibri", size: 11, bold: true };
    gRow.height = 22;
    gRow.eachCell((cell, colNum) => {
      cell.border = {
        top: { style: "thin", color: { argb: "FF111827" } },
        bottom: { style: "double", color: { argb: "FF111827" } },
      };
      if (colNum > 1) {
        cell.alignment = { horizontal: "right" };
        if (typeof cell.value === "number") cell.numFmt = MONEY_FORMAT;
      }
    });
  }

  // Optional Notes at bottom
  if (options.notes && options.notes.length > 0) {
    ws.addRow([]);
    for (const note of options.notes) {
      const nRow = ws.addRow([note]);
      nRow.font = { name: "Calibri", size: 9, italic: true, color: { argb: "FF6B7280" } };
    }
  }

  // Column auto-width adjustment
  ws.columns.forEach((column, i) => {
    if (i === 0) {
      column.width = 40;
    } else {
      column.width = 18;
    }
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/**
 * Generic tabular list export to Excel (for Journal, Transaction Detail, Trial Balance, Summaries).
 */
export async function exportTableToExcel(
  options: ExcelExportOptions,
  columns: ExcelTableColumn[],
  rows: (string | number | null | undefined)[][],
  totalsRow?: (string | number | null | undefined)[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "FinexERP";
  workbook.created = new Date();

  const ws = createStyledReportWorksheet(workbook, options.reportTitle, options);

  // Header row
  const headerValues = columns.map((c) => c.header);
  const headerRow = ws.addRow(headerValues);
  headerRow.height = 22;
  headerRow.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF111827" } };
  headerRow.eachCell((cell, colNum) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF3F4F6" },
    };
    cell.border = {
      top: { style: "thin", color: { argb: "FFE5E7EB" } },
      bottom: { style: "medium", color: { argb: "FF9CA3AF" } },
    };
    const colDef = columns[colNum - 1];
    cell.alignment = {
      horizontal: colDef?.align ?? (colDef?.isNumeric ? "right" : "left"),
      vertical: "middle",
    };
  });

  // Data rows
  for (const r of rows) {
    const formatted = r.map((val, idx) => {
      const colDef = columns[idx];
      return colDef?.isNumeric && val !== null && val !== undefined ? parseNum(val) : (val ?? "");
    });

    const dRow = ws.addRow(formatted);
    dRow.font = { name: "Calibri", size: 9 };
    dRow.height = 18;

    dRow.eachCell((cell, colNum) => {
      const colDef = columns[colNum - 1];
      if (colDef?.isNumeric) {
        cell.alignment = { horizontal: "right" };
        if (typeof cell.value === "number") cell.numFmt = MONEY_FORMAT;
      } else if (colDef?.align) {
        cell.alignment = { horizontal: colDef.align };
      }
      cell.border = {
        bottom: { style: "hair", color: { argb: "FFE5E7EB" } },
      };
    });
  }

  // Totals row
  if (totalsRow) {
    const formattedTotals = totalsRow.map((val, idx) => {
      const colDef = columns[idx];
      return colDef?.isNumeric && val !== null && val !== undefined ? parseNum(val) : (val ?? "");
    });

    const tRow = ws.addRow(formattedTotals);
    tRow.font = { name: "Calibri", size: 10, bold: true };
    tRow.height = 20;
    tRow.eachCell((cell, colNum) => {
      cell.border = {
        top: { style: "thin", color: { argb: "FF111827" } },
        bottom: { style: "double", color: { argb: "FF111827" } },
      };
      const colDef = columns[colNum - 1];
      if (colDef?.isNumeric) {
        cell.alignment = { horizontal: "right" };
        if (typeof cell.value === "number") cell.numFmt = MONEY_FORMAT;
      }
    });
  }

  // Auto-width columns
  columns.forEach((col, idx) => {
    ws.getColumn(idx + 1).width = col.width ?? 16;
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
