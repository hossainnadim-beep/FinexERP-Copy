import Link from "next/link";
import { NativeSelect } from "@/components/form";
import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { BasisSelect, CashBasisNote } from "@/components/reports/statement";
import { SaveReport } from "@/components/reports/save-report";
import { can } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fiscalYearStart } from "@/ledger/dates";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";
import { DOC_LABEL } from "@/modules/sales/common";
import { BASIS_LABEL, parseBasis } from "@/reports/engine/ledger-lines";
import { getGeneralLedger, type GeneralLedger } from "@/reports/general-ledger";

export const metadata = { title: "General Ledger" };

export default async function GeneralLedgerPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; account?: string; basis?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const [company, accounts] = await Promise.all([getCompany(actor), listAccounts(actor, { includeInactive: true })]);
  const basis = parseBasis(sp.basis, company.accountingMethod);
  const to = sp.to || todayISO();
  let from = sp.from || "";
  if (!from) {
    try {
      from = fiscalYearStart(to, company.fiscalYearStartMonth);
    } catch {
      from = to;
    }
  }

  let gl: GeneralLedger | null = null;
  let failure: IntegrityError | null = null;
  let error: string | null = null;
  try {
    gl = await getGeneralLedger(actor, { from, to, accountId: sp.account || null, basis });
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }
  const money = (v: string) => (v ? formatAmount(v, company.numberFormat) : "");
  /** Debit-positive balance shown as an amount with Dr / Cr. */
  const balance = (v: string) => (v === "0.00" ? "0.00" : `${formatAmount(v.replace("-", ""), company.numberFormat)} ${v.startsWith("-") ? "Cr" : "Dr"}`);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);
  const PURCHASE_TYPES = ["BILL", "BILL_PAYMENT", "EXPENSE", "CHEQUE", "VENDOR_CREDIT"];
  const docHref = (type: string, id: string) =>
    type === "JOURNAL" ? `/c/${companyId}/journals/${id}`
    : type === "BANK_DEPOSIT" ? `/c/${companyId}/banking/deposits/${id}`
    : type === "TRANSFER" ? `/c/${companyId}/banking/transfers/${id}`
    : `/c/${companyId}/${PURCHASE_TYPES.includes(type) ? "purchases" : "sales"}/${id}`;

  return (
    <>
      <PageHeader title="General Ledger">
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" name="from" defaultValue={from} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" name="to" defaultValue={to} className="h-8 w-40" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Account
            <NativeSelect name="account" defaultValue={sp.account ?? ""} className="w-56">
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.code} {a.name}</option>
              ))}
            </NativeSelect>
          </label>
          <BasisSelect basis={basis} />
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>

      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {failure ? (
        <IntegrityPanel result={failure.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The General Ledger" />
      ) : null}
      {gl ? (
        <div className="rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="General Ledger" period={`${date(gl.from)} to ${date(gl.to)}`} basis={BASIS_LABEL[gl.basis]} />
          {gl.accounts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No transactions in this period.</p>
          ) : (
            <div className="grid gap-6">
              {gl.accounts.map((a) => (
                <section key={a.accountId} data-testid={`gl-${a.code}`}>
                  <h3 className="mb-1 font-medium">
                    <span className="font-mono text-xs text-muted-foreground">{a.code}</span> {a.name}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{a.accountType}</span>
                  </h3>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-muted-foreground">
                        <th className="w-24 py-1.5">Date</th>
                        <th className="w-28 py-1.5">Reference</th>
                        <th className="py-1.5">Description</th>
                        <th className="w-32 py-1.5 text-right">Debit</th>
                        <th className="w-32 py-1.5 text-right">Credit</th>
                        <th className="w-40 py-1.5 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b text-muted-foreground">
                        <td className="py-1">{date(gl!.from)}</td>
                        <td />
                        <td className="py-1">Opening balance</td>
                        <td />
                        <td />
                        <td className="py-1 text-right tabular-nums" data-testid="gl-opening">{balance(a.opening)}</td>
                      </tr>
                      {a.lines.map((l, i) => (
                        <tr key={i} className={`border-b ${l.yearEndClose ? "bg-muted/40 italic" : ""}`}>
                          <td className="py-1">{date(l.date)}</td>
                          <td className="py-1">
                            {l.documentId ? (
                              <Link
                                href={docHref(l.documentType ?? "JOURNAL", l.documentId)}
                                className="underline-offset-4 hover:underline"
                              >
                                {DOC_LABEL[l.documentType ?? "JOURNAL"]} {l.docNo}
                              </Link>
                            ) : (
                              <span className="text-xs text-muted-foreground">Automatic</span>
                            )}
                          </td>
                          <td className="py-1 whitespace-normal">
                            {l.yearEndClose ? l.description.replace(/\d{4}-\d{2}-\d{2}/, (iso) => date(iso)) : l.description}
                            {l.isReversal ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">Reversal</span> : null}
                            {l.entryNo ? <span className="ml-2 text-xs text-muted-foreground">entry {l.entryNo}</span> : null}
                          </td>
                          <td className="py-1 text-right tabular-nums">{money(l.debit)}</td>
                          <td className="py-1 text-right tabular-nums">{money(l.credit)}</td>
                          <td className="py-1 text-right tabular-nums">{balance(l.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="font-medium">
                        <td />
                        <td />
                        <td className="py-1.5">Closing balance</td>
                        <td className="py-1.5 text-right tabular-nums">{money(a.totalDebit)}</td>
                        <td className="py-1.5 text-right tabular-nums">{money(a.totalCredit)}</td>
                        <td className="py-1.5 text-right tabular-nums" data-testid="gl-closing">{balance(a.closing)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </section>
              ))}
            </div>
          )}
          <CashBasisNote basis={gl.basis} />
        </div>
      ) : null}
      <SaveReport companyId={companyId} reportKey="general-ledger" query={new URLSearchParams({ from, to, basis, account: sp.account ?? "" }).toString()} canShare={can(actor.role, "reports.manage")} />
    </>
  );
}
