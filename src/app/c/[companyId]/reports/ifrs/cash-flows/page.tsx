import Link from "next/link";
import { NativeSelect } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { bracketed, CompareSelect, IfrsRows, IfrsTable, ReportProblems, runReport } from "@/components/reports/ifrs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fiscalYearStart } from "@/ledger/dates";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { type Compare } from "@/reports/engine/periods";
import type { StatementRow } from "@/reports/engine/presentation";
import { getCashFlows, type CashFlowMethod } from "@/reports/ifrs/cash-flows";

export const metadata = { title: "Statement of Cash Flows" };

export default async function CashFlowsPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; compare?: string; method?: string; detail?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const to = sp.to || todayISO();
  const from = sp.from || fiscalYearStart(to, company.fiscalYearStartMonth);
  const compare: Compare = sp.compare === "NONE" || sp.compare === "PRIOR_PERIOD" ? sp.compare : "PRIOR_YEAR";
  const method: CashFlowMethod = sp.method === "DIRECT" ? "DIRECT" : "INDIRECT";
  const detail = sp.detail === "1";

  const outcome = await runReport(() => getCashFlows(actor, { from, to, compare, method }));
  const cf = outcome.data;
  const plain = (v: string) => formatAmount(v, company.numberFormat);
  const money = bracketed(plain);
  const date = (iso: string) => formatISODate(iso, company.dateFormat);
  const glHref = (accountId: string) => `/c/${companyId}/reports/general-ledger?from=${from}&to=${to}&account=${accountId}&basis=ACCRUAL`;
  const span = (cf?.columns.length ?? 1) + 1;

  /** With "Show accounts", each line is followed by the accounts behind it, each opening its General Ledger (J4). */
  const withAccounts = (rows: StatementRow[]) =>
    rows.map((r) => (
      <IfrsRowsWithDetail key={r.key} row={r} money={money} glHref={glHref} detail={detail} span={span} />
    ));

  return (
    <>
      <PageHeader title="Statement of Cash Flows">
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
          <label className="grid gap-1 text-xs text-muted-foreground">
            Method
            <NativeSelect name="method" defaultValue={method} className="w-32">
              <option value="INDIRECT">Indirect</option>
              <option value="DIRECT">Direct</option>
            </NativeSelect>
          </label>
          <label className="flex h-8 items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" name="detail" value="1" defaultChecked={detail} />
            Show accounts
          </label>
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>

      <ReportProblems outcome={outcome} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} report="The Statement of Cash Flows" money={plain} />
      {cf ? (
        <div className="max-w-4xl rounded-lg border bg-card p-5">
          <ReportHeader
            company={company.name}
            title="Statement of Cash Flows"
            period={`For the period ${date(from)} to ${date(to)}`}
            basis={`IFRS (IAS 7) · ${cf.method === "INDIRECT" ? "Indirect method" : "Direct method"}`}
          />
          <IfrsTable testId="ifrs-cash-flows" columns={cf.columns.map((c) => `${date(c.from)} – ${date(c.to)} (${company.homeCurrency})`)}>
            {withAccounts(cf.rows)}
          </IfrsTable>
          <p className="mt-4 text-xs text-muted-foreground">
            Cash received is positive and cash paid is in brackets. Interest and dividends are presented according to the company&apos;s cash flow policy; income taxes are operating. An asset bought on a bill and paid later appears as an operating payment.
          </p>
        </div>
      ) : null}
    </>
  );
}

function IfrsRowsWithDetail({
  row, money, glHref, detail, span,
}: {
  row: StatementRow; money: (v: string) => string; glHref: (accountId: string) => string; detail: boolean; span: number;
}) {
  return (
    <>
      <IfrsRows rows={[row]} money={money} />
      {detail && row.kind === "line"
        ? row.accounts.map((a) => (
            <tr key={`${row.key}:${a.accountId}`} className="text-xs text-muted-foreground" data-testid={`cf-account-${row.key}-${a.code}`}>
              <td className="py-0.5 pl-10" colSpan={span - a.amounts.length}>
                <span className="mr-2 font-mono">{a.code}</span>
                <Link href={glHref(a.accountId)} className="hover:underline">{a.name}</Link>
              </td>
              {a.amounts.map((v, i) => (
                <td key={i} className="py-0.5 text-right tabular-nums">{money(v)}</td>
              ))}
            </tr>
          ))
        : null}
    </>
  );
}
