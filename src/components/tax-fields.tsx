"use client";

import { useEffect, useState } from "react";
import { previewTaxAction } from "@/app/c/[companyId]/tax/preview-action";
import { formatAmount, type NumberFormat } from "@/lib/format";
import type { TaxPreview } from "@/modules/tax/apply";
import type { TaxFormData } from "@/modules/tax/form-data";

export type { TaxFormData };

interface PreviewLine {
  taxCodeId?: string;
  quantity?: string;
  unitPrice?: string;
  amount?: string;
  rebatable?: boolean;
}

/** Debounced call to the server's tax engine so the form shows exactly what will be posted. */
export function useTaxPreview(p: {
  companyId: string; enabled: boolean; side: "SALES" | "PURCHASES"; date: string; priceMode: string; lines: PreviewLine[];
}): TaxPreview | null {
  const [preview, setPreview] = useState<{ key: string; value: TaxPreview } | null>(null);
  const coded = p.enabled && p.lines.some((l) => l.taxCodeId);
  const key = JSON.stringify([p.side, p.date, p.priceMode, p.lines]);
  useEffect(() => {
    if (!coded || !p.date) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const value = await previewTaxAction(p.companyId, {
        side: p.side, date: p.date, priceMode: (p.priceMode || null) as "EXCLUSIVE" | "INCLUSIVE" | null,
        lines: p.lines.map((l) => ({ ...l, taxCodeId: l.taxCodeId || null })),
      });
      if (!cancelled) setPreview({ key, value });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, coded, p.companyId]);
  return coded && preview?.key === key ? preview.value : null;
}

/** Subtotal / SD / VAT rows for the foot of a line table. Renders nothing when no tax applies. */
export function TaxSummaryRows({ preview, leadCols, trailCols, numberFormat }: {
  preview: TaxPreview | null; leadCols: number; trailCols: number; numberFormat: NumberFormat;
}) {
  if (!preview) return null;
  if (preview.error) {
    return (
      <tr className="border-t">
        <td colSpan={leadCols + 1 + trailCols} className="px-4 py-2 text-sm text-destructive" role="alert">{preview.error}</td>
      </tr>
    );
  }
  const f = (v: string) => formatAmount(v, numberFormat);
  const rows: [string, string, string][] = [["Subtotal (net of tax)", preview.totals.net, "tax-subtotal"]];
  if (Number(preview.totals.sd) > 0) rows.push(["Supplementary duty", preview.totals.sd, "tax-sd"]);
  rows.push(["VAT", preview.totals.vat, "tax-vat"]);
  return (
    <>
      {rows.map(([label, value, id]) => (
        <tr key={id} className="border-t text-sm">
          <td colSpan={leadCols} className="px-2 py-1.5 text-right text-muted-foreground">{label}</td>
          <td className="px-4 py-1.5 text-right tabular-nums" data-testid={id}>{f(value)}</td>
          <td colSpan={trailCols} />
        </tr>
      ))}
    </>
  );
}
