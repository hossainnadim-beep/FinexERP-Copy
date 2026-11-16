import { chromium } from "playwright";

export interface PdfReportOptions {
  companyName: string;
  reportTitle: string;
  periodLabel?: string;
  basisLabel?: string;
  landscape?: boolean;
}

/**
 * Builds standard clean printable HTML for financial statements and reports.
 */
export function buildReportHtml(options: PdfReportOptions, contentHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${options.reportTitle} - ${options.companyName}</title>
  <style>
    @page {
      size: ${options.landscape ? "A4 landscape" : "A4 portrait"};
      margin: 15mm 12mm 15mm 12mm;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #111827;
      background: #ffffff;
      margin: 0;
      padding: 0;
      font-size: 11px;
      line-height: 1.4;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .header {
      margin-bottom: 20px;
      border-bottom: 2px solid #e5e7eb;
      padding-bottom: 12px;
    }
    .company-name {
      font-size: 18px;
      font-weight: 700;
      color: #1f2937;
      margin: 0 0 4px 0;
    }
    .report-title {
      font-size: 14px;
      font-weight: 600;
      color: #374151;
      margin: 0 0 4px 0;
    }
    .meta-line {
      font-size: 11px;
      color: #6b7280;
      margin: 0 0 2px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 20px;
    }
    th {
      background-color: #f3f4f6;
      color: #111827;
      font-weight: 600;
      text-align: left;
      padding: 6px 8px;
      border-top: 1px solid #e5e7eb;
      border-bottom: 2px solid #9ca3af;
      font-size: 10px;
    }
    td {
      padding: 5px 8px;
      border-bottom: 1px dashed #e5e7eb;
      font-size: 10.5px;
    }
    .text-right {
      text-align: right;
    }
    .font-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .subtotal-row td {
      border-top: 1px solid #d1d5db;
      border-bottom: 1px solid #d1d5db;
      font-weight: 600;
    }
    .total-row td {
      border-top: 1px solid #111827;
      border-bottom: 3px double #111827;
      font-weight: 700;
    }
    .heading-row td {
      font-weight: 700;
      font-size: 11.5px;
      padding-top: 12px;
      padding-bottom: 4px;
      border-bottom: none;
    }
    .footer {
      margin-top: 30px;
      font-size: 9px;
      color: #9ca3af;
      text-align: center;
      border-top: 1px solid #f3f4f6;
      padding-top: 8px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="company-name">${options.companyName}</div>
    <div class="report-title">${options.reportTitle}</div>
    ${options.periodLabel ? `<div class="meta-line">${options.periodLabel}</div>` : ""}
    ${options.basisLabel ? `<div class="meta-line">${options.basisLabel}</div>` : ""}
  </div>
  ${contentHtml}
  <div class="footer">
    FinexERP &bull; Generated on ${new Date().toISOString().replace("T", " ").slice(0, 19)} UTC
  </div>
</body>
</html>`;
}

/**
 * Generates a PDF buffer from HTML using headless Chromium via Playwright.
 */
export async function generatePdf(
  html: string,
  options?: { landscape?: boolean },
): Promise<Buffer> {
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    const pdfBuffer = await page.pdf({
      format: "A4",
      landscape: options?.landscape ?? false,
      printBackground: true,
      margin: {
        top: "15mm",
        bottom: "15mm",
        left: "12mm",
        right: "12mm",
      },
    });
    return Buffer.from(pdfBuffer);
  } finally {
    await browser.close();
  }
}
