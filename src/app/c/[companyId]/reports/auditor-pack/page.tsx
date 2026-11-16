import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/form";
import { fiscalYearStart } from "@/ledger/dates";
import { todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { getReportNotes } from "@/modules/reports/notes";

export const metadata = { title: "Auditor Export Pack" };

export default async function AuditorPackPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ asOf?: string; from?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");

  const company = await getCompany(actor);
  const asOf = sp.asOf || todayISO();
  const from = sp.from || fiscalYearStart(asOf, company.fiscalYearStartMonth);
  const basis = sp.basis === "CASH" ? "CASH" : "ACCRUAL";

  const notes = await getReportNotes(actor, asOf);
  const downloadUrl = `/c/${companyId}/reports/auditor-pack/export?asOf=${asOf}&from=${from}&basis=${basis}`;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Auditor Export Pack"
        description="Comprehensive statutory audit working papers and financial statements pack complying with Bangladesh Companies Act 1994 (Sections 181–185) and IFRS."
      >
        <Link href={downloadUrl} target="_blank" rel="noopener noreferrer">
          <Button data-testid="download-auditor-pack-btn" className="bg-emerald-600 hover:bg-emerald-700 text-white">
            Download Auditor Pack (.xlsx)
          </Button>
        </Link>
      </PageHeader>

      <div className="rounded-lg border bg-card p-5">
        <h3 className="text-sm font-semibold mb-3">Audit Period & Parameters</h3>
        <form className="flex flex-wrap items-end gap-3" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" name="from" defaultValue={from} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            As of / Year-end
            <Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Accounting Method
            <NativeSelect name="basis" defaultValue={basis} className="w-28">
              <option value="ACCRUAL">Accrual</option>
              <option value="CASH">Cash</option>
            </NativeSelect>
          </label>
          <Button type="submit" variant="outline" size="sm">Update View</Button>
        </form>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-lg border bg-card p-5">
          <h3 className="text-sm font-semibold mb-2">Included Schedules & Worksheets</h3>
          <ul className="text-xs space-y-2 text-muted-foreground list-disc pl-4">
            <li><strong className="text-foreground">01. Trial Balance:</strong> Balanced ledger accounts as at year-end.</li>
            <li><strong className="text-foreground">02. Financial Position:</strong> Current & non-current assets and liabilities (IAS 1).</li>
            <li><strong className="text-foreground">03. Profit or Loss & OCI:</strong> Revenues, operating results, and comprehensive income.</li>
            <li><strong className="text-foreground">04. Cash Flows:</strong> Operating, investing, and financing cash flows (IAS 7).</li>
            <li><strong className="text-foreground">05. General Ledger:</strong> Complete audit trail of all transactions and running balances.</li>
            <li><strong className="text-foreground">06. AR Schedule:</strong> Open receivables with aging analysis.</li>
            <li><strong className="text-foreground">07. AP Schedule:</strong> Open payables with vendor aging breakdown.</li>
            <li><strong className="text-foreground">08. Policies & Notes:</strong> Board-approved accounting policies and statutory notes.</li>
          </ul>
        </div>

        <div className="rounded-lg border bg-card p-5">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold">Accounting Policies & Notes</h3>
            <Link href={`/c/${companyId}/reports/ifrs/notes`} className="text-xs text-emerald-600 hover:underline">
              Manage Notes &rarr;
            </Link>
          </div>
          {notes.length === 0 ? (
            <p className="text-xs text-muted-foreground mt-2">
              No free-text notes recorded for fiscal year ended {asOf}. You can add accounting policies and general notes in the Notes manager.
            </p>
          ) : (
            <div className="space-y-3 mt-3">
              {notes.map((n) => (
                <div key={n.id} className="text-xs border-l-2 border-emerald-500 pl-3 py-1">
                  <div className="font-medium text-foreground">{n.title}</div>
                  <div className="text-muted-foreground text-[11px] truncate">{n.body}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
