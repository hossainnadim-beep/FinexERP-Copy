import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { formatAmount, formatISODate } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getMushak66Certificate } from "@/modules/tax/mushak/service";

export const metadata = { title: "Mushak 6.6 VDS Certificate" };

export default async function Mushak66CertificatePage({
  params,
}: {
  params: Promise<{ companyId: string; certificateId: string }>;
}) {
  const { companyId, certificateId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const data = await getMushak66Certificate(actor, certificateId).catch(() => null);
  if (!data) notFound();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Controls Bar */}
      <div className="flex items-center justify-between rounded-lg border bg-card p-4 print:hidden">
        <div>
          <h2 className="text-sm font-semibold">Form Mushak-6.6: VDS Certificate (উৎসে কর কর্তন সনদপত্র)</h2>
          <p className="text-xs text-muted-foreground">Certificate #{data.certificateNo}</p>
        </div>
        <div className="flex gap-2">
          <Link
            href={`/c/${companyId}/tax/certificates`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Back to Certificates
          </Link>
          <button
            type="button"
            className={buttonVariants({ size: "sm" })}
            onClick={() => window.print()}
          >
            Print Mushak 6.6
          </button>
        </div>
      </div>

      {/* Official Mushak 6.6 Certificate Canvas */}
      <div className="rounded-lg border bg-white p-8 text-black shadow-sm print:border-none print:p-0 print:shadow-none">
        {/* Header */}
        <div className="text-center">
          <div className="text-xs font-bold tracking-wider uppercase">
            Government of the People&apos;s Republic of Bangladesh
          </div>
          <div className="text-xs font-semibold">National Board of Revenue</div>
          <div className="mt-2 text-base font-extrabold uppercase tracking-wide">
            Certificate of Tax Deduction at Source (উৎসে কর কর্তন সনদপত্র)
          </div>
          <div className="text-[0.75rem] italic text-gray-600">
            [See clauses (c) and (f) of Sub-rule (1) of Rule 40 &amp; Rule 40(2)]
          </div>
        </div>

        {/* Certificate No and Issue Date */}
        <div className="mt-6 flex justify-between text-xs border-b pb-3">
          <div>
            <span className="font-semibold">Certificate No:</span>{" "}
            <span className="font-mono font-bold text-sm">{data.certificateNo}</span>
          </div>
          <div>
            <span className="font-semibold">Date of Issue:</span> {formatISODate(data.issueDate, "DD/MM/YYYY")}
          </div>
        </div>

        {/* Withholding Entity & Supplier Details */}
        <div className="mt-4 grid grid-cols-2 gap-6 text-xs">
          <div className="rounded border p-3">
            <div className="font-bold underline uppercase mb-1">Withholding Entity (Deductor)</div>
            <div className="space-y-1">
              <div><span className="font-semibold">Name:</span> {data.issuer.name}</div>
              <div><span className="font-semibold">BIN:</span> <span className="font-mono font-bold">{data.issuer.bin}</span></div>
              <div><span className="font-semibold">Address:</span> {data.issuer.address}</div>
            </div>
          </div>

          <div className="rounded border p-3">
            <div className="font-bold underline uppercase mb-1">Supplier (Deductee)</div>
            <div className="space-y-1">
              <div><span className="font-semibold">Name:</span> {data.supplier.name}</div>
              <div><span className="font-semibold">BIN / TIN:</span> <span className="font-mono font-bold">{data.supplier.bin}</span></div>
              <div><span className="font-semibold">Address:</span> {data.supplier.address}</div>
            </div>
          </div>
        </div>

        {/* Deduction Schedule Table */}
        <div className="mt-6 overflow-hidden rounded border">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-gray-50 text-[0.7rem] font-bold uppercase text-gray-700">
              <tr>
                <th className="p-2 text-center w-8">SL</th>
                <th className="p-2">Bill / Invoice No &amp; Date</th>
                <th className="p-2">Payment Date</th>
                <th className="p-2 text-right">Base Amount ({data.deduction.currency})</th>
                <th className="p-2 text-right">VDS Rate</th>
                <th className="p-2 text-right font-bold">Deducted VDS Amount ({data.deduction.currency})</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="p-2 text-center">1</td>
                <td className="p-2">
                  <div className="font-medium">{data.deduction.billNo}</div>
                  <div className="text-[0.65rem] text-gray-500">Date: {formatISODate(data.deduction.billDate, "DD/MM/YYYY")}</div>
                </td>
                <td className="p-2">{formatISODate(data.deduction.paymentDate, "DD/MM/YYYY")}</td>
                <td className="p-2 text-right font-mono">{formatAmount(data.deduction.baseAmount, "SOUTH_ASIAN")}</td>
                <td className="p-2 text-right font-mono">{data.deduction.rateApplied}</td>
                <td className="p-2 text-right font-mono font-bold">{formatAmount(data.deduction.withheldAmount, "SOUTH_ASIAN")}</td>
              </tr>
            </tbody>
            <tfoot className="border-t bg-gray-50 font-bold text-xs">
              <tr>
                <td colSpan={5} className="p-2 text-right uppercase">Total Withheld Amount:</td>
                <td className="p-2 text-right font-mono text-sm">
                  {formatAmount(data.deduction.withheldAmount, "SOUTH_ASIAN")} {data.deduction.currency}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Government Deposit / Treasury Challan Box */}
        <div className="mt-4 rounded border p-3 text-xs bg-gray-50">
          <div className="font-bold underline uppercase mb-1">Government Treasury Deposit Information</div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="font-semibold">Treasury Challan No:</span>{" "}
              <span className="font-mono font-medium">{data.challan.challanNo}</span>
            </div>
            <div>
              <span className="font-semibold">Challan Date:</span>{" "}
              {data.challan.challanDate !== "—" ? formatISODate(data.challan.challanDate, "DD/MM/YYYY") : "—"}
            </div>
            <div>
              <span className="font-semibold">Bank &amp; Branch:</span> {data.challan.bankName}
              {data.challan.branchName ? `, ${data.challan.branchName}` : ""}
            </div>
            <div>
              <span className="font-semibold">Economic Code:</span>{" "}
              <span className="font-mono">{data.challan.economicCode}</span>
            </div>
          </div>
        </div>

        {/* Signatures */}
        <div className="mt-16 grid grid-cols-2 pt-8 text-xs">
          <div>
            <div className="w-52 border-t border-black pt-1 text-center font-semibold">
              Authorized Officer Signature
            </div>
            <div className="text-center text-[0.65rem] text-gray-500">Name, Designation &amp; Phone</div>
          </div>
          <div className="text-right">
            <div className="ml-auto w-52 border-t border-black pt-1 text-center font-semibold">
              Official Seal / Stamp
            </div>
            <div className="text-center text-[0.65rem] text-gray-500">FinexERP Generated Mushak 6.6</div>
          </div>
        </div>
      </div>
    </div>
  );
}
