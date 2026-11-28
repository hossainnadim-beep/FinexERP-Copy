import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAmount, formatISODate } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { computeMushak91Return } from "@/modules/tax/mushak/m91-engine";

export const metadata = { title: "Mushak 9.1 Monthly VAT Return" };

export default async function Mushak91Page({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const currentMonth = new Date().toISOString().slice(0, 7);
  const selectedPeriod = sp.period || currentMonth;

  const [company, data] = await Promise.all([
    getCompany(actor),
    computeMushak91Return(actor, selectedPeriod),
  ]);

  const p = data.parts;
  const base = `/c/${companyId}/tax/mushak/9-1`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Form Mushak-9.1: Value Added Tax Return"
        description="Value Added Tax and Supplementary Duty Rules, 2016 [See Sub-rule (1) of Rule 47] · মাসিক মূল্য সংযোজন কর দাখিলপত্র"
      >
        <Link href={`/c/${companyId}/tax/settlement?period=${selectedPeriod}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Settlement Workbench
        </Link>
        <button
          type="button"
          className={buttonVariants({ size: "sm" })}
          onClick={() => window.print()}
        >
          Print / Export Return
        </button>
      </PageHeader>

      {/* Period Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-4 print:hidden">
        <div>
          <div className="text-xs font-medium text-muted-foreground uppercase">Return Tax Period</div>
          <div className="text-xl font-bold">
            {selectedPeriod} ({formatISODate(data.periodRange.fromDate, company.dateFormat)} to {formatISODate(data.periodRange.toDate, company.dateFormat)})
          </div>
          <div className="text-xs text-muted-foreground">
            Filing Deadline: <span className="font-semibold text-foreground">{formatISODate(data.returnMeta.submissionDeadline, company.dateFormat)}</span>
          </div>
        </div>

        <form method="GET" action={base} className="flex items-center gap-2">
          <input
            type="month"
            name="period"
            defaultValue={selectedPeriod}
            className="rounded-md border bg-background px-3 py-1 text-sm shadow-sm"
          />
          <button type="submit" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Load Return
          </button>
        </form>
      </div>

      {/* Official Mushak 9.1 Canvas */}
      <div className="space-y-6 rounded-lg border bg-white p-6 text-black shadow-sm print:border-none print:p-0 print:shadow-none">
        {/* Form Title Header */}
        <div className="border-b pb-4 text-center">
          <div className="text-xs font-bold uppercase tracking-wider text-gray-700">
            Government of the People&apos;s Republic of Bangladesh
          </div>
          <div className="text-xs font-semibold text-gray-800">National Board of Revenue</div>
          <h2 className="mt-1 text-lg font-extrabold uppercase">Value Added Tax Return</h2>
          <div className="text-xs font-medium text-gray-600">
            [See Sub-rule (1) of Rule 47] · Form Mushak-9.1 (মূসক-৯.১)
          </div>
        </div>

        {/* Part 1: Taxpayer's Information */}
        <div className="rounded border p-4 text-xs">
          <div className="mb-2 font-bold uppercase text-gray-700">
            Part 1: Taxpayer Information (করদাতার তথ্য)
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <span className="text-gray-500">1. Taxpayer&apos;s BIN:</span>
              <div className="font-mono font-bold text-sm">{data.taxpayer.bin}</div>
            </div>
            <div>
              <span className="text-gray-500">2. Taxpayer&apos;s Name:</span>
              <div className="font-semibold">{data.taxpayer.name}</div>
            </div>
            <div>
              <span className="text-gray-500">3. Registered Address:</span>
              <div>{data.taxpayer.address}</div>
            </div>
            <div>
              <span className="text-gray-500">4. VAT Circle / Division:</span>
              <div className="font-semibold">{data.taxpayer.vatCircle}</div>
            </div>
          </div>
        </div>

        {/* Part 2: Return Submission Data */}
        <div className="rounded border p-4 text-xs">
          <div className="mb-2 font-bold uppercase text-gray-700">
            Part 2: Return Submission Data (দাখিলপত্র জমাদানের তথ্য)
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <span className="text-gray-500">5. Tax Period:</span>
              <div className="font-semibold">{data.taxPeriod}</div>
            </div>
            <div>
              <span className="text-gray-500">6. Type of Return:</span>
              <div className="font-semibold">Original (ধারা ৬৪ মোতাবেক মূল দাখিলপত্র)</div>
            </div>
            <div>
              <span className="text-gray-500">7. Any activity in this period?</span>
              <div className="font-semibold">Yes (কার্যক্রম সংঘটিত হয়েছে)</div>
            </div>
          </div>
        </div>

        {/* Part 3: Goods and Services Supplied (Output Tax) */}
        <div className="rounded border text-xs">
          <div className="border-b bg-gray-50 p-3 font-bold uppercase text-gray-800">
            Part 3: Supply of Goods and Services - Output Tax (পণ্য বা সেবা সরবরাহ - প্রদেয় কর)
          </div>
          <table className="w-full text-left">
            <thead className="border-b bg-gray-100 text-[0.7rem] uppercase text-gray-600">
              <tr>
                <th className="p-2 w-12 text-center">Box</th>
                <th className="p-2">Nature of Supply</th>
                <th className="p-2 text-right">Value (Exclusive)</th>
                <th className="p-2 text-right">Output VAT (প্রদেয় মূসক)</th>
              </tr>
            </thead>
            <tbody className="divide-y text-xs">
              <tr>
                <td className="p-2 text-center font-bold">1, 2</td>
                <td className="p-2">Zero-Rated Supplies (শূন্যহার বিশিষ্ট সরবরাহ)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.zeroRated.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">0.00</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">3, 4</td>
                <td className="p-2">Exempted Supplies (অব্যাহতিপ্রাপ্ত সরবরাহ)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.exempted.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">0.00</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">5, 6</td>
                <td className="p-2">Standard Rated Supplies 15% (আদর্শ হারের সরবরাহ)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.standardRate.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.standardRate.vat, company.numberFormat)}</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">7, 8</td>
                <td className="p-2">Reduced Rated Supplies (হ্রাসকৃত হারের সরবরাহ)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.reducedRate.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.reducedRate.vat, company.numberFormat)}</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">9, 10</td>
                <td className="p-2">Specific / Fixed Rated Supplies (নির্দিষ্ট পরিমাণ করের সরবরাহ)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.specificRate.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.specificRate.vat, company.numberFormat)}</td>
              </tr>
            </tbody>
            <tfoot className="border-t bg-gray-50 font-bold">
              <tr>
                <td className="p-2 text-center">13, 14</td>
                <td className="p-2 uppercase">Total Supply Value &amp; Output VAT (সর্বমোট সরবরাহ ও প্রদেয় মূসক)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part3_supplies.total.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono text-sm">{formatAmount(p.part3_supplies.total.vat, company.numberFormat)} {company.homeCurrency}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Part 4: Supplementary Duty */}
        <div className="rounded border text-xs">
          <div className="border-b bg-gray-50 p-3 font-bold uppercase text-gray-800">
            Part 4: Supplementary Duty (সম্পূরক শুল্ক)
          </div>
          <table className="w-full text-left">
            <tbody className="divide-y text-xs">
              <tr>
                <td className="p-2 w-12 text-center font-bold">15, 16</td>
                <td className="p-2">Supplementary Duty on Supplies (সরবরাহের উপর সম্পূরক শুল্ক)</td>
                <td className="p-2 text-right font-mono font-medium">{formatAmount(p.part4_sd.sdOnSupplies, company.numberFormat)}</td>
              </tr>
              <tr className="bg-gray-50 font-bold">
                <td className="p-2 text-center">17</td>
                <td className="p-2 uppercase">Total Supplementary Duty (সর্বমোট সম্পূরক শুল্ক)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part4_sd.totalSd, company.numberFormat)} {company.homeCurrency}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Part 5: Purchase / Input Tax Rebate */}
        <div className="rounded border text-xs">
          <div className="border-b bg-gray-50 p-3 font-bold uppercase text-gray-800">
            Part 5: Purchases - Input Tax Rebate (ক্রয় - উপকরণ কর রেয়াত)
          </div>
          <table className="w-full text-left">
            <thead className="border-b bg-gray-100 text-[0.7rem] uppercase text-gray-600">
              <tr>
                <th className="p-2 w-12 text-center">Box</th>
                <th className="p-2">Nature of Purchase</th>
                <th className="p-2 text-right">Value (Exclusive)</th>
                <th className="p-2 text-right">Input Tax Rebate (রেয়াতযোগ্য মূসক)</th>
              </tr>
            </thead>
            <tbody className="divide-y text-xs">
              <tr>
                <td className="p-2 text-center font-bold">18, 19</td>
                <td className="p-2">Zero-Rated Purchases (শূন্যহারের ক্রয়)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.zeroRated.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">0.00</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">20, 21</td>
                <td className="p-2">Exempted Purchases (অব্যাহতিপ্রাপ্ত ক্রয়)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.exempted.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">0.00</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">22, 23</td>
                <td className="p-2">Standard Rated Local Purchases (আদর্শ হারের স্থানীয় ক্রয়)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.standardRate.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.standardRate.vat, company.numberFormat)}</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">24, 25</td>
                <td className="p-2">Other Rebatable Purchases (অন্যান্য রেয়াতযোগ্য ক্রয়)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.reducedRate.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.reducedRate.vat, company.numberFormat)}</td>
              </tr>
              <tr>
                <td className="p-2 text-center font-bold">28, 29</td>
                <td className="p-2">Non-Rebatable Purchases (রেয়াত অযোগ্য ক্রয়)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.nonRebatable.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono">0.00 (Non-rebatable)</td>
              </tr>
            </tbody>
            <tfoot className="border-t bg-gray-50 font-bold">
              <tr>
                <td className="p-2 text-center">30, 31</td>
                <td className="p-2 uppercase">Total Purchases &amp; Rebatable VAT (সর্বমোট ক্রয় ও রেয়াতযোগ্য মূসক)</td>
                <td className="p-2 text-right font-mono">{formatAmount(p.part5_purchases.total.value, company.numberFormat)}</td>
                <td className="p-2 text-right font-mono text-sm text-emerald-700">{formatAmount(p.part5_purchases.total.rebatableVat, company.numberFormat)} {company.homeCurrency}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Part 6 & 7: Adjustments */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Part 6: Increasing Adjustments */}
          <div className="rounded border text-xs">
            <div className="border-b bg-gray-50 p-3 font-bold uppercase text-gray-800">
              Part 6: Increasing Adjustments (বৃদ্ধিজনিত সমন্বয়)
            </div>
            <table className="w-full text-left">
              <tbody className="divide-y text-xs">
                <tr>
                  <td className="p-2 w-8 text-center font-bold">32</td>
                  <td className="p-2">VDS Deducted from Suppliers (উৎসে কর্তিত মূসক)</td>
                  <td className="p-2 text-right font-mono font-medium">{formatAmount(p.part6_increasingAdjustments.vdsDeductedByUs, company.numberFormat)}</td>
                </tr>
                <tr>
                  <td className="p-2 w-8 text-center font-bold">33</td>
                  <td className="p-2">Other Increasing Adjustments (অন্যান্য সমন্বয়)</td>
                  <td className="p-2 text-right font-mono">{formatAmount(p.part6_increasingAdjustments.otherAdjustments, company.numberFormat)}</td>
                </tr>
                <tr className="bg-gray-50 font-bold">
                  <td className="p-2 text-center">34</td>
                  <td className="p-2 uppercase">Total Increasing Adjustments</td>
                  <td className="p-2 text-right font-mono text-amber-700">+{formatAmount(p.part6_increasingAdjustments.total, company.numberFormat)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Part 7: Decreasing Adjustments */}
          <div className="rounded border text-xs">
            <div className="border-b bg-gray-50 p-3 font-bold uppercase text-gray-800">
              Part 7: Decreasing Adjustments (হ্রাসজনিত সমন্বয়)
            </div>
            <table className="w-full text-left">
              <tbody className="divide-y text-xs">
                <tr>
                  <td className="p-2 w-8 text-center font-bold">35</td>
                  <td className="p-2">VDS Deducted by Customers (ক্রেতা কর্তৃক কর্তিত মূসক)</td>
                  <td className="p-2 text-right font-mono font-medium">{formatAmount(p.part7_decreasingAdjustments.vdsDeductedByCustomers, company.numberFormat)}</td>
                </tr>
                <tr>
                  <td className="p-2 w-8 text-center font-bold">36</td>
                  <td className="p-2">Advance Tax (AT) at Import (আমদানিতে পরিশোধিত আগাম কর)</td>
                  <td className="p-2 text-right font-mono">{formatAmount(p.part7_decreasingAdjustments.advanceTaxAtImport, company.numberFormat)}</td>
                </tr>
                <tr>
                  <td className="p-2 w-8 text-center font-bold">37</td>
                  <td className="p-2">Prior Month Closing Credit (পূর্ববর্তী মাসের সমাপনী জের)</td>
                  <td className="p-2 text-right font-mono">{formatAmount(p.part7_decreasingAdjustments.priorClosingCredit, company.numberFormat)}</td>
                </tr>
                <tr className="bg-gray-50 font-bold">
                  <td className="p-2 text-center">38</td>
                  <td className="p-2 uppercase">Total Decreasing Adjustments</td>
                  <td className="p-2 text-right font-mono text-emerald-700">-{formatAmount(p.part7_decreasingAdjustments.total, company.numberFormat)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Part 8 & 9: Net Tax Calculation & Closing Balance */}
        <div className="rounded border bg-gray-50 p-4 text-xs">
          <div className="mb-2 font-bold uppercase text-gray-800">
            Part 8 &amp; 9: Net Tax Calculation &amp; Payment (নিট কর নির্ধারণ ও পরিশোধ)
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded bg-white p-3 border">
              <span className="text-gray-500 font-medium">Box 39: Net VAT Payable</span>
              <div className="mt-1 font-mono font-bold text-base text-amber-700">
                {formatAmount(p.part8_netTaxPayable.netVatPayable, company.numberFormat)} {company.homeCurrency}
              </div>
            </div>
            <div className="rounded bg-white p-3 border">
              <span className="text-gray-500 font-medium">Box 40: Net SD Payable</span>
              <div className="mt-1 font-mono font-bold text-base">
                {formatAmount(p.part8_netTaxPayable.netSdPayable, company.numberFormat)} {company.homeCurrency}
              </div>
            </div>
            <div className="rounded bg-white p-3 border">
              <span className="text-gray-500 font-medium">Box 43: Closing Tax Credit</span>
              <div className="mt-1 font-mono font-bold text-base text-blue-700">
                {formatAmount(p.part9_closingBalance.closingTaxCredit, company.numberFormat)} {company.homeCurrency}
              </div>
            </div>
            <div className="rounded bg-white p-3 border">
              <span className="text-gray-500 font-medium">Box 46: Balance Due After Challans</span>
              <div className="mt-1 font-mono font-bold text-base text-red-600">
                {formatAmount(p.part10_treasuryChallans.remainingBalanceDue, company.numberFormat)} {company.homeCurrency}
              </div>
            </div>
          </div>
        </div>

        {/* Part 10: Treasury Challan Deposits */}
        <div className="rounded border text-xs">
          <div className="border-b bg-gray-50 p-3 font-bold uppercase text-gray-800">
            Part 10: Treasury Challans Recorded for Period (ট্রেজারি চালানের বিবরণ)
          </div>
          {p.part10_treasuryChallans.challans.length === 0 ? (
            <p className="p-4 text-muted-foreground text-center">No Treasury Challans deposited for this tax period.</p>
          ) : (
            <table className="w-full text-left">
              <thead className="border-b bg-gray-100 text-[0.7rem] uppercase text-gray-600">
                <tr>
                  <th className="p-2">Challan No</th>
                  <th className="p-2">Deposit Date</th>
                  <th className="p-2">Bank &amp; Branch</th>
                  <th className="p-2 text-right">Amount ({company.homeCurrency})</th>
                </tr>
              </thead>
              <tbody className="divide-y text-xs">
                {p.part10_treasuryChallans.challans.map((ch) => (
                  <tr key={ch.challanNo}>
                    <td className="p-2 font-mono font-medium">{ch.challanNo}</td>
                    <td className="p-2">{formatISODate(ch.date, company.dateFormat)}</td>
                    <td className="p-2">{ch.bank}</td>
                    <td className="p-2 text-right font-mono font-medium">{formatAmount(ch.amount, company.numberFormat)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Part 12: Taxpayer's Declaration */}
        <div className="mt-8 rounded border p-4 text-xs">
          <div className="font-bold uppercase text-gray-800 mb-2">
            Part 12: Declaration (করদাতার অঙ্গীকার)
          </div>
          <p className="italic text-gray-600 mb-8">
            I hereby declare that to the best of my knowledge and belief, the information provided in this return and its schedules is true, complete, and accurate in accordance with the Value Added Tax and Supplementary Duty Act, 2012.
          </p>

          <div className="grid grid-cols-2 pt-4">
            <div>
              <div className="w-48 border-t border-black pt-1 text-center font-semibold">
                Authorized Signatory
              </div>
              <div className="text-center text-[0.65rem] text-gray-500">Name &amp; Designation</div>
            </div>
            <div className="text-right">
              <div className="ml-auto w-48 border-t border-black pt-1 text-center font-semibold">
                Date &amp; Official Seal
              </div>
              <div className="text-center text-[0.65rem] text-gray-500">FinexERP Generated Return</div>
            </div>
          </div>
        </div>
      </div>

      {/* Drill-Down Audit Logs - Hidden in Print */}
      <div className="rounded-lg border bg-card p-6 print:hidden space-y-6">
        <h3 className="text-base font-semibold">Transaction Drill-Down Verification</h3>
        <p className="text-xs text-muted-foreground">
          Source documents included in this monthly return calculation.
        </p>

        {/* Sales Invoices */}
        <div>
          <h4 className="text-sm font-semibold mb-2">
            Sales Invoices ({data.transactions.salesInvoices.length})
          </h4>
          <div className="max-h-48 overflow-y-auto rounded border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Net Value</TableHead>
                  <TableHead className="text-right">Output VAT</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.transactions.salesInvoices.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell className="font-medium">
                      <Link href={`/c/${companyId}/tax/mushak/6-3/${inv.id}`} className="underline">
                        {inv.docNo}
                      </Link>
                    </TableCell>
                    <TableCell>{inv.date}</TableCell>
                    <TableCell>{inv.party}</TableCell>
                    <TableCell className="text-right font-mono">{formatAmount(inv.net, company.numberFormat)}</TableCell>
                    <TableCell className="text-right font-mono">{formatAmount(inv.vat, company.numberFormat)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>

        {/* Purchase Bills */}
        <div>
          <h4 className="text-sm font-semibold mb-2">
            Purchase Bills ({data.transactions.purchaseBills.length})
          </h4>
          <div className="max-h-48 overflow-y-auto rounded border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bill No</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead className="text-right">Net Value</TableHead>
                  <TableHead className="text-right">VAT</TableHead>
                  <TableHead>Rebate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.transactions.purchaseBills.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">{b.docNo}</TableCell>
                    <TableCell>{b.date}</TableCell>
                    <TableCell>{b.party}</TableCell>
                    <TableCell className="text-right font-mono">{formatAmount(b.net, company.numberFormat)}</TableCell>
                    <TableCell className="text-right font-mono">{formatAmount(b.vat, company.numberFormat)}</TableCell>
                    <TableCell>
                      <Badge variant={b.isRebatable ? "default" : "secondary"}>
                        {b.isRebatable ? "Rebatable" : "No"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </div>
    </div>
  );
}
