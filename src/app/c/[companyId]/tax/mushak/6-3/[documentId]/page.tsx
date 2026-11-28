import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { formatISODate } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getMushak63Invoice } from "@/modules/tax/mushak/service";

export const metadata = { title: "Mushak 6.3 Tax Invoice" };

export default async function Mushak63InvoicePage({
  params,
}: {
  params: Promise<{ companyId: string; documentId: string }>;
}) {
  const { companyId, documentId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const data = await getMushak63Invoice(actor, documentId).catch(() => null);
  if (!data) notFound();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Controls Bar - Hidden on Print */}
      <div className="flex items-center justify-between rounded-lg border bg-card p-4 print:hidden">
        <div>
          <h2 className="text-sm font-semibold">Form Mushak-6.3: Tax Invoice (কর চালানপত্র)</h2>
          <p className="text-xs text-muted-foreground">Invoice #{data.invoice.docNo}</p>
        </div>
        <div className="flex gap-2">
          <Link
            href={`/c/${companyId}/sales/${documentId}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Back to Sales
          </Link>
          <button
            type="button"
            className={buttonVariants({ size: "sm" })}
            onClick={() => window.print()}
          >
            Print Mushak 6.3
          </button>
        </div>
      </div>

      {/* Official Mushak 6.3 Document Canvas */}
      <div className="rounded-lg border bg-white p-8 text-black shadow-sm print:border-none print:p-0 print:shadow-none">
        {/* Header */}
        <div className="text-center">
          <div className="text-xs font-bold tracking-wider uppercase">
            Government of the People&apos;s Republic of Bangladesh
          </div>
          <div className="text-xs font-semibold">National Board of Revenue</div>
          <div className="mt-2 text-base font-extrabold uppercase tracking-wide">
            Tax Invoice (কর চালানপত্র)
          </div>
          <div className="text-[0.75rem] italic text-gray-600">
            [See clauses (c) and (f) of Sub-rule (1) of Rule 40]
          </div>
        </div>

        {/* Company & Invoice Meta */}
        <div className="mt-6 grid grid-cols-2 gap-6 text-xs">
          <div className="space-y-1">
            <div>
              <span className="font-semibold">Registered Person&apos;s Name:</span> {data.company.name}
            </div>
            <div>
              <span className="font-semibold">BIN:</span> <span className="font-mono font-bold">{data.company.bin}</span>
            </div>
            <div>
              <span className="font-semibold">Address:</span> {data.company.address}
            </div>
            {data.company.vatCircle ? (
              <div>
                <span className="font-semibold">VAT Circle:</span> {data.company.vatCircle}
              </div>
            ) : null}
          </div>

          <div className="space-y-1 text-right">
            <div>
              <span className="font-semibold">Invoice No:</span> <span className="font-mono font-bold">{data.invoice.docNo}</span>
            </div>
            <div>
              <span className="font-semibold">Issue Date:</span> {formatISODate(data.invoice.date, "DD/MM/YYYY")}
            </div>
            <div>
              <span className="font-semibold">Issue Time:</span> {data.invoice.issueTime}
            </div>
            <div>
              <span className="font-semibold">Vehicle Type &amp; No:</span> {data.invoice.vehicleTypeAndNo}
            </div>
          </div>
        </div>

        {/* Buyer Information Box */}
        <div className="mt-4 rounded border p-3 text-xs">
          <div className="font-bold underline uppercase mb-1">Buyer / Purchaser Information</div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="font-semibold">Name:</span> {data.buyer.name}
            </div>
            <div>
              <span className="font-semibold">BIN / NID:</span> <span className="font-mono">{data.buyer.bin}</span>
            </div>
            <div>
              <span className="font-semibold">Address:</span> {data.buyer.address}
            </div>
            <div>
              <span className="font-semibold">Delivery Destination:</span> {data.buyer.destination}
            </div>
          </div>
        </div>

        {/* Lines Table */}
        <div className="mt-6 overflow-hidden rounded border">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-gray-50 text-[0.7rem] font-bold uppercase text-gray-700">
              <tr>
                <th className="p-2 text-center w-8">SL</th>
                <th className="p-2">Description of Goods / Services</th>
                <th className="p-2 text-right">Quantity</th>
                <th className="p-2 text-right">Unit Price</th>
                <th className="p-2 text-right">Total Value (Exclusive)</th>
                <th className="p-2 text-right">SD Rate</th>
                <th className="p-2 text-right">SD (BDT)</th>
                <th className="p-2 text-right">VAT Rate</th>
                <th className="p-2 text-right">VAT (BDT)</th>
                <th className="p-2 text-right font-bold">Total Price (Inclusive)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {data.lines.map((l) => (
                <tr key={l.lineNo}>
                  <td className="p-2 text-center">{l.lineNo}</td>
                  <td className="p-2">
                    <span className="font-medium">{l.description}</span>
                    {l.itemCode ? <div className="text-[0.65rem] text-gray-500 font-mono">Item: {l.itemCode}</div> : null}
                  </td>
                  <td className="p-2 text-right font-mono">{l.quantity}</td>
                  <td className="p-2 text-right font-mono">{l.unitPrice}</td>
                  <td className="p-2 text-right font-mono">{l.netAmount}</td>
                  <td className="p-2 text-right text-gray-600">{l.sdRate}</td>
                  <td className="p-2 text-right font-mono">{l.sdAmount}</td>
                  <td className="p-2 text-right text-gray-600">{l.vatRate}</td>
                  <td className="p-2 text-right font-mono">{l.vatAmount}</td>
                  <td className="p-2 text-right font-mono font-bold">{l.totalAmount}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t bg-gray-50 font-semibold text-xs">
              <tr>
                <td colSpan={4} className="p-2 text-right uppercase">Total:</td>
                <td className="p-2 text-right font-mono">{data.totals.net}</td>
                <td className="p-2"></td>
                <td className="p-2 text-right font-mono">{data.totals.sd}</td>
                <td className="p-2"></td>
                <td className="p-2 text-right font-mono">{data.totals.vat}</td>
                <td className="p-2 text-right font-mono font-bold text-sm">{data.totals.grandTotal} {data.totals.currency}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Footer Signature Block */}
        <div className="mt-16 grid grid-cols-2 pt-8 text-xs">
          <div>
            <div className="w-48 border-t border-black pt-1 text-center font-semibold">
              Authorized Signatory
            </div>
            <div className="text-center text-[0.65rem] text-gray-500">Name &amp; Designation</div>
          </div>
          <div className="text-right">
            <div className="ml-auto w-48 border-t border-black pt-1 text-center font-semibold">
              Official Stamp
            </div>
            <div className="text-center text-[0.65rem] text-gray-500">FinexERP Generated Mushak 6.3</div>
          </div>
        </div>
      </div>
    </div>
  );
}
