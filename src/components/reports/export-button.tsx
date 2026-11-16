"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export interface ExportButtonProps {
  companyId: string;
  report: string;
  queryString?: string;
}

export function ExportButton({ companyId, report, queryString = "" }: ExportButtonProps) {
  const [isOpen, setIsOpen] = useState(false);

  const cleanQuery = queryString ? queryString.replace(/^\?/, "") : "";
  const excelUrl = `/c/${companyId}/reports/export?report=${encodeURIComponent(report)}&format=excel${cleanQuery ? `&${cleanQuery}` : ""}`;
  const pdfUrl = `/c/${companyId}/reports/export?report=${encodeURIComponent(report)}&format=pdf${cleanQuery ? `&${cleanQuery}` : ""}`;

  return (
    <div className="relative inline-block text-left">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="export-dropdown-btn"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-1.5 text-xs font-medium"
      >
        <span>Export</span>
        <svg
          className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </Button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setIsOpen(false)} />
          <div className="absolute right-0 z-30 mt-1 w-36 origin-top-right rounded-md border bg-popover p-1 shadow-md text-popover-foreground">
            <a
              href={excelUrl}
              download
              data-testid="export-excel-link"
              onClick={() => setIsOpen(false)}
              className="flex w-full items-center rounded-sm px-2.5 py-1.5 text-xs hover:bg-accent hover:text-accent-foreground"
            >
              <svg className="mr-2 h-4 w-4 text-emerald-600" fill="currentColor" viewBox="0 0 24 24">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zM6 4h7v5h5v11H6V4zm2 8h2v2H8v-2zm4 0h2v2h-2v-2zm-4 4h2v2H8v-2zm4 0h2v2h-2v-2z" />
              </svg>
              Excel (.xlsx)
            </a>
            <a
              href={pdfUrl}
              download
              data-testid="export-pdf-link"
              onClick={() => setIsOpen(false)}
              className="flex w-full items-center rounded-sm px-2.5 py-1.5 text-xs hover:bg-accent hover:text-accent-foreground"
            >
              <svg className="mr-2 h-4 w-4 text-rose-600" fill="currentColor" viewBox="0 0 24 24">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zM6 4h7v5h5v11H6V4zm3 9h2a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9v-3zm0 5h2a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9v-3z" />
              </svg>
              PDF (.pdf)
            </a>
          </div>
        </>
      )}
    </div>
  );
}
