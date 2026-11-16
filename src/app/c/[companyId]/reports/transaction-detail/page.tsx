import { NativeSelect } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { ReportProblems, runReport } from "@/components/reports/ifrs";
import { DocumentLink, PeriodForm } from "@/components/reports/list";
import { SaveReport } from "@/components/reports/save-report";
import { CashBasisNote } from "@/components/reports/statement";
import { fiscalYearStart } from "@/ledger/dates";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";
import { BASIS_LABEL, parseBasis } from "@/reports/engine/ledger-lines";
import { getTransactionDetail } from "@/reports/management/lists";

export const metadata = { title: "Transaction Detail by Account" };

export default async function TransactionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; basis?: string; account?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const [company, accounts] = await Promise.all([getCompany(actor), listAccounts(actor, { includeInactive: true })]);
  const basis = parseBasis(sp.basis, company.accountingMethod);
  const to = sp.to || todayISO();
  const from = sp.from || fiscalYearStart(to, company.fiscalYearStartMonth);
  const account = sp.account ?? "";

  const outcome = await runReport(() => getTransactionDetail(actor, { from, to, basis, accountId: account || null }));
  const report = outcome.data;
  const money = (v: string) => (v ? formatAmount(v, company.numberFormat) : "");
  const balance = (v: string) => (v === "0.00" ? "0.00" : `${formatAmount(v.replace("-", ""), company.numberFormat)} ${v.startsWith("-") ? "Cr" : "Dr"}`);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);

  return (
    <>
      <PageHeader title="Transaction Detail by Account">
        <PeriodForm from={from} to={to} basis={basis}>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Account
            <NativeSelect name="account" defaultValue={account} className="w-56">
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.code} {a.name}</option>
              ))}
            </NativeSelect>
          </label>
        </PeriodForm>
      </PageHeader>
      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Transaction Detail by Account" money={money} />
      {report ? (
        <div className="rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Transaction Detail by Account" period={`${date(report.from)} to ${date(report.to)}`} basis={BASIS_LABEL[report.basis]} />
          {report.accounts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No transactions in this period.</p>
          ) : (
            <div className="grid gap-6" data-testid="transaction-detail">
              {report.accounts.map((a) => (
                <section key={a.accountId} data-testid={`td-${a.code || a.name}`}>
                  <h3 className="mb-1 font-medium">
                    {a.code ? <span className="font-mono text-xs text-muted-foreground">{a.code}</span> : null} {a.name}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{a.accountType}</span>
                  </h3>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-muted-foreground">
                        <th className="w-24 py-1.5">Date</th>
                        <th className="w-36 py-1.5">Transaction</th>
                        <th className="w-40 py-1.5">Name</th>
                        <th className="py-1.5">Description</th>
                        <th className="w-32 py-1.5 text-right">Debit</th>
                        <th className="w-32 py-1.5 text-right">Credit</th>
                        <th className="w-40 py-1.5 text-right">Running total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.lines.map((l, i) => (
                        <tr key={i} className={`border-b ${l.cashBasisAdjustment ? "bg-muted/40 italic" : ""}`}>
                          <td className="py-1">{date(l.date)}</td>
                          <td className="py-1">
                            <DocumentLink companyId={companyId} type={l.documentType} id={l.documentId} docNo={l.docNo} />
                            {l.isReversal ? <span className="ml-1 text-xs text-muted-foreground">(reversal)</span> : null}
                          </td>
                          <td className="py-1">{l.partyName ?? ""}</td>
                          <td className="py-1 whitespace-normal">{l.description}</td>
                          <td className="py-1 text-right tabular-nums">{money(l.debit)}</td>
                          <td className="py-1 text-right tabular-nums">{money(l.credit)}</td>
                          <td className="py-1 text-right tabular-nums">{balance(l.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="font-medium">
                        <td colSpan={4} className="py-1.5">Total for {a.name}</td>
                        <td className="py-1.5 text-right tabular-nums">{money(a.totalDebit)}</td>
                        <td className="py-1.5 text-right tabular-nums">{money(a.totalCredit)}</td>
                        <td className="py-1.5 text-right tabular-nums" data-testid="td-net">{balance(a.net)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </section>
              ))}
            </div>
          )}
          <p className="mt-4 text-xs text-muted-foreground">Transactions of the period only; the running total starts at nil. Opening balances are in the General Ledger.</p>
          <CashBasisNote basis={report.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="transaction-detail" query={new URLSearchParams({ from, to, basis, account }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
