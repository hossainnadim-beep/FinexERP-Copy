import Link from "next/link";
import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { BasisSelect, CashBasisNote } from "@/components/reports/statement";
import { SaveReport } from "@/components/reports/save-report";
import { ExportButton } from "@/components/reports/export-button";
import { can } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { BASIS_LABEL, parseBasis } from "@/reports/engine/ledger-lines";
import { getTrialBalance, type TrialBalance } from "@/reports/trial-balance";

export const metadata = { title: "Trial Balance" };

export default async function TrialBalancePage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ asOf?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const asOf = sp.asOf || todayISO();
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const basis = parseBasis(sp.basis, company.accountingMethod);

  let tb: TrialBalance | null = null;
  let failure: IntegrityError | null = null;
  let error: string | null = null;
  try {
    tb = await getTrialBalance(actor, asOf, basis);
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }
  const money = (v: string) => (v ? formatAmount(v, company.numberFormat) : "");
  const glLink = (accountId: string) =>
    `/c/${companyId}/reports/general-ledger?from=${tb!.fiscalYearStart}&to=${asOf}&account=${accountId}&basis=${basis}`;

  return (
    <>
      <PageHeader title="Trial Balance">
        <form className="flex items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            As at
            <Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" />
          </label>
          <BasisSelect basis={basis} />
          <Button type="submit" variant="outline" size="sm">Run report</Button>
          <ExportButton companyId={companyId} report="trial-balance" queryString={new URLSearchParams({ asOf, basis }).toString()} />
        </form>
      </PageHeader>

      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {failure ? (
        <IntegrityPanel result={failure.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The Trial Balance" />
      ) : null}
      {tb ? (
        <div className="max-w-4xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Trial Balance" period={`As at ${formatISODate(tb.asOf, company.dateFormat)}`} basis={BASIS_LABEL[tb.basis]} />
          {tb.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No transactions up to this date.</p>
          ) : (
            <table className="w-full text-sm" data-testid="trial-balance">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="w-20 py-2">Code</th>
                  <th className="py-2">Account</th>
                  <th className="w-40 py-2 text-right">Debit ({company.homeCurrency})</th>
                  <th className="w-40 py-2 text-right">Credit ({company.homeCurrency})</th>
                </tr>
              </thead>
              <tbody>
                {tb.rows.map((r) => (
                  <tr key={r.accountId} className="border-b" data-testid={`tb-${r.code || r.name}`}>
                    <td className="py-1.5 font-mono text-xs">{r.code}</td>
                    <td className="py-1.5">
                      <Link href={glLink(r.accountId)} className="hover:underline">{r.name}</Link>
                      {r.abnormal ? (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900" title="The balance is on the opposite side to this account's normal balance">
                          Abnormal balance
                        </span>
                      ) : null}
                      {r.includesPriorYearEarnings ? (
                        <span className="ml-2 text-xs text-muted-foreground">includes prior years&apos; profit of {money(tb!.priorYearEarnings)}</span>
                      ) : null}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{money(r.debit)}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(r.credit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  <td />
                  <td className="py-2">Total</td>
                  <td className="py-2 text-right tabular-nums" data-testid="tb-total-debit">{money(tb.totalDebit)}</td>
                  <td className="py-2 text-right tabular-nums" data-testid="tb-total-credit">{money(tb.totalCredit)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            Income and expense accounts show the fiscal year from {formatISODate(tb.fiscalYearStart, company.dateFormat)}. Earlier years are closed to Retained Earnings automatically. Click an account to open its General Ledger.
          </p>
          <CashBasisNote basis={tb.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="trial-balance" query={new URLSearchParams({ asOf, basis }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
