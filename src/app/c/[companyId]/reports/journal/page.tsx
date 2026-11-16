import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { ReportProblems, runReport } from "@/components/reports/ifrs";
import { DocumentLink, PeriodForm } from "@/components/reports/list";
import { SaveReport } from "@/components/reports/save-report";
import { ExportButton } from "@/components/reports/export-button";
import { CashBasisNote } from "@/components/reports/statement";
import { fiscalYearStart } from "@/ledger/dates";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { BASIS_LABEL, parseBasis } from "@/reports/engine/ledger-lines";
import { getJournalReport } from "@/reports/management/lists";

export const metadata = { title: "Journal" };

export default async function JournalReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const basis = parseBasis(sp.basis, company.accountingMethod);
  const to = sp.to || todayISO();
  const from = sp.from || fiscalYearStart(to, company.fiscalYearStartMonth);

  const outcome = await runReport(() => getJournalReport(actor, { from, to, basis }));
  const report = outcome.data;
  const money = (v: string) => (v ? formatAmount(v, company.numberFormat) : "");
  const date = (iso: string) => formatISODate(iso, company.dateFormat);

  return (
    <>
      <PageHeader title="Journal">
        <PeriodForm from={from} to={to} basis={basis} />
        <ExportButton companyId={companyId} report="journal" queryString={new URLSearchParams({ from, to, basis }).toString()} />
      </PageHeader>
      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Journal" money={money} />
      {report ? (
        <div className="max-w-5xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Journal" period={`${date(report.from)} to ${date(report.to)}`} basis={BASIS_LABEL[report.basis]} />
          {report.entries.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No transactions in this period.</p>
          ) : (
            <table className="w-full text-sm" data-testid="journal-report">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="w-24 py-1.5">Date</th>
                  <th className="w-36 py-1.5">Transaction</th>
                  <th className="w-40 py-1.5">Name</th>
                  <th className="py-1.5">Account</th>
                  <th className="w-32 py-1.5 text-right">Debit</th>
                  <th className="w-32 py-1.5 text-right">Credit</th>
                </tr>
              </thead>
              {report.entries.map((e) => (
                <tbody key={e.key} className="border-b" data-testid={`journal-entry-${e.entryNo ?? "cash"}`}>
                  {e.lines.map((l, i) => (
                    <tr key={i} className={e.cashBasisAdjustment ? "bg-muted/40 italic" : ""}>
                      <td className="py-1 align-top">{i === 0 ? date(e.date) : ""}</td>
                      <td className="py-1 align-top">
                        {i === 0 ? (
                          <>
                            <DocumentLink companyId={companyId} type={e.documentType} id={e.documentId} docNo={e.docNo} />
                            {e.isReversal ? <span className="ml-1 text-xs text-muted-foreground">(reversal)</span> : null}
                            {e.cashBasisAdjustment ? <span className="ml-1 text-xs text-muted-foreground">(cash basis)</span> : null}
                          </>
                        ) : null}
                      </td>
                      <td className="py-1 align-top">{l.partyName ?? ""}</td>
                      <td className="py-1">
                        {l.accountCode ? <span className="mr-2 font-mono text-xs text-muted-foreground">{l.accountCode}</span> : null}
                        {l.accountName}
                        {l.description ? <span className="ml-2 text-xs text-muted-foreground">{l.description}</span> : null}
                      </td>
                      <td className="py-1 text-right tabular-nums">{money(l.debit)}</td>
                      <td className="py-1 text-right tabular-nums">{money(l.credit)}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  <td colSpan={4} className="py-2">Total</td>
                  <td className="py-2 text-right tabular-nums" data-testid="journal-total-debit">{money(report.totalDebit)}</td>
                  <td className="py-2 text-right tabular-nums" data-testid="journal-total-credit">{money(report.totalCredit)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          <CashBasisNote basis={report.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="journal" query={new URLSearchParams({ from, to, basis }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
