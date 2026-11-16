import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatAmount, type NumberFormat } from "@/lib/format";

/**
 * Payment voucher for a payment with deductions (CLAUDE.md L4): VDS and TDS/AIT shown
 * separately, each with its certificate status, then the cash that actually moved.
 */
export interface VoucherRow {
  id: string;
  kind: "VDS" | "TDS";
  targetDocNo: string;
  category: string;
  base: string;
  rate: string;
  amount: string;
  certificateStatus: string | null;
  certificateNo: string | null;
}

export function WithholdingVoucher({
  companyId, side, gross, cash, rows, numberFormat, currency,
}: {
  companyId: string; side: "PURCHASES" | "SALES"; gross: string; cash: string; rows: VoucherRow[]; numberFormat: NumberFormat; currency: string;
}) {
  if (rows.length === 0) return null;
  const f = (v: string) => formatAmount(v, numberFormat);
  const sum = (k: "VDS" | "TDS") => rows.filter((r) => r.kind === k).reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0) / 100;
  const vds = sum("VDS").toFixed(2);
  const tds = sum("TDS").toFixed(2);
  const kindName = (k: "VDS" | "TDS") => (k === "VDS" ? "VDS" : side === "PURCHASES" ? "TDS" : "AIT");
  const doc = side === "PURCHASES" ? "Bill" : "Invoice";
  return (
    <section className="mt-6 max-w-3xl rounded-lg border bg-card p-4 text-sm" data-testid="withholding-voucher">
      <h2 className="mb-2 text-base font-medium">Deductions at source</h2>
      <table className="w-full">
        <tbody>
          <tr><td className="py-1">Amount settled ({currency})</td><td className="py-1 text-right tabular-nums" data-testid="voucher-gross">{f(gross)}</td></tr>
          {Number(vds) > 0 ? <tr><td className="py-1">Less VDS</td><td className="py-1 text-right tabular-nums" data-testid="voucher-vds">{f(vds)}</td></tr> : null}
          {Number(tds) > 0 ? <tr><td className="py-1">Less {side === "PURCHASES" ? "TDS" : "AIT"}</td><td className="py-1 text-right tabular-nums" data-testid="voucher-tds">{f(tds)}</td></tr> : null}
          <tr className="border-t font-medium"><td className="py-1">{side === "PURCHASES" ? "Cash paid" : "Cash received"}</td><td className="py-1 text-right tabular-nums" data-testid="voucher-cash">{f(cash)}</td></tr>
        </tbody>
      </table>
      <table className="mt-4 w-full text-xs">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="py-1">Deduction</th><th>{doc}</th><th>Category</th><th className="text-right">Base</th><th className="text-right">Rate %</th><th className="text-right">Amount</th><th className="pl-3">Certificate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b last:border-0" data-testid={`deduction-${r.kind}-${r.targetDocNo}`}>
              <td className="py-1">{kindName(r.kind)}</td>
              <td>{r.targetDocNo}</td>
              <td>{r.category}</td>
              <td className="text-right tabular-nums">{Number(r.base) > 0 ? f(r.base) : ""}</td>
              <td className="text-right tabular-nums">{Number(r.base) > 0 ? r.rate : ""}</td>
              <td className="text-right tabular-nums">{f(r.amount)}</td>
              <td className="pl-3">
                <Badge variant={r.certificateStatus === "COMPLETE" ? "secondary" : "outline"}>
                  {r.certificateStatus === "COMPLETE" ? `Recorded ${r.certificateNo ?? ""}` : "Certificate outstanding"}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-muted-foreground">
        <Link className="underline" href={`/c/${companyId}/tax/certificates`}>Record certificates</Link> in Tax → Certificates. A payment with a recorded certificate cannot be edited or voided until the certificate is withdrawn.
      </p>
    </section>
  );
}
