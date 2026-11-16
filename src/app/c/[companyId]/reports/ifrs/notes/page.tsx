import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { bracketed, CompareSelect, IFRS_BASIS, IfrsRows, IfrsTable, ReportProblems, runReport } from "@/components/reports/ifrs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fiscalYearStart } from "@/ledger/dates";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { can } from "@/lib/rbac";
import { getCompany } from "@/modules/companies/service";
import { getReportNotes } from "@/modules/reports/notes";
import { NotesSection } from "@/components/reports/notes-section";
import { type Compare } from "@/reports/engine/periods";
import type { StatementRow } from "@/reports/engine/presentation";
import { getFinancialPosition } from "@/reports/ifrs/financial-position";
import { getIfrsProfitOrLoss } from "@/reports/ifrs/profit-or-loss";

export const metadata = { title: "Notes to the financial statements" };

export default async function IfrsNotesPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; compare?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const to = sp.to || todayISO();
  const from = sp.from || fiscalYearStart(to, company.fiscalYearStartMonth);
  const compare: Compare = sp.compare === "NONE" || sp.compare === "PRIOR_PERIOD" ? sp.compare : "PRIOR_YEAR";

  const notes = await getReportNotes(actor, to);
  const canManage = can(actor.role, "reports.manage");

  const outcome = await runReport(async () => ({
    pl: await getIfrsProfitOrLoss(actor, { from, to, compare }),
    // The position columns follow the period ends of the profit or loss columns.
    sfp: await getFinancialPosition(actor, { asOf: to, compare: compare === "PRIOR_PERIOD" ? "NONE" : compare }),
  }));
  const data = outcome.data;
  const plain = (v: string) => formatAmount(v, company.numberFormat);
  const money = bracketed(plain);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);
  const glHref = (accountId: string) => `/c/${companyId}/reports/general-ledger?from=${from}&to=${to}&account=${accountId}&basis=ACCRUAL`;

  /** One note per statement line: the accounts behind it, each opening its General Ledger (J4). */
  const breakdown = (rows: StatementRow[], columns: string[]) =>
    rows.filter((r) => r.kind === "line" && r.accounts.length > 0).map((r) => (
      <section key={r.key} id={r.key} className="scroll-mt-4" data-testid={`note-${r.key}`}>
        <h4 className="mb-1 font-medium">{r.label}</h4>
        <IfrsTable testId={`note-table-${r.key}`} columns={columns}>
          {r.accounts.map((a) => (
            <tr key={a.accountId || a.name} className="border-b border-dashed">
              <td className="py-1 pl-4">
                <span className="mr-2 font-mono text-xs text-muted-foreground">{a.code}</span>
                {a.accountId ? <Link href={glHref(a.accountId)} className="hover:underline">{a.name}</Link> : <span className="italic">{a.name}</span>}
                {a.abnormal ? <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">Abnormal balance</span> : null}
              </td>
              {a.amounts.map((v, i) => (
                <td key={i} className="w-44 py-1 text-right tabular-nums">{money(v)}</td>
              ))}
            </tr>
          ))}
          <IfrsRows rows={[{ ...r, kind: "subtotal", label: `Total ${r.label.toLowerCase()}`, accounts: [] }]} money={money} />
        </IfrsTable>
      </section>
    ));

  const plColumns = data?.pl.columns.map((c) => `${date(c.from)} – ${date(c.to)}`) ?? [];
  const sfpColumns = data?.sfp.columns.map((c) => date(c)) ?? [];

  return (
    <>
      <PageHeader title="Notes to the financial statements">
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" name="from" defaultValue={from} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" name="to" defaultValue={to} className="h-8 w-40" />
          </label>
          <CompareSelect compare={compare} />
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>

      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The notes" money={plain} />
      {data ? (
        <div className="grid max-w-4xl gap-6">
          <NotesSection companyId={companyId} fiscalYearEnd={to} notes={notes} canManage={canManage} />
          <div className="rounded-lg border bg-card p-5">
            <ReportHeader company={company.name} title="Expenses by nature" period={`For the period ${date(from)} to ${date(to)}`} basis={IFRS_BASIS} />
            <IfrsTable testId="note-expenses-by-nature" columns={plColumns}>
              <IfrsRows rows={data.pl.expensesByNature} money={money} />
            </IfrsTable>
            <p className="mt-4 text-xs text-muted-foreground">
              Cost of sales, distribution costs, administrative expenses and other expenses, analysed by nature (IAS 1). The total agrees with those lines in the Statement of Profit or Loss.
            </p>
          </div>
          <div className="grid gap-5 rounded-lg border bg-card p-5">
            <ReportHeader company={company.name} title="Statement of Profit or Loss: analysis of line items" period={`For the period ${date(from)} to ${date(to)}`} basis={IFRS_BASIS} />
            {breakdown([...data.pl.rows, ...data.pl.ociRows], plColumns)}
          </div>
          <div className="grid gap-5 rounded-lg border bg-card p-5">
            <ReportHeader company={company.name} title="Statement of Financial Position: analysis of line items" period={`As at ${date(to)}`} basis={IFRS_BASIS} />
            {breakdown(data.sfp.rows, sfpColumns)}
          </div>
        </div>
      ) : null}
    </>
  );
}
