import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { bankingDashboard } from "@/modules/banking/queries";

export const metadata = { title: "Banking" };

export default async function BankingPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.view");
  const [company, data] = await Promise.all([getCompany(actor), bankingDashboard(actor)]);
  const base = `/c/${companyId}/banking`;
  const fmt = (v: string) => formatAmount(v, company.numberFormat);
  return (
    <>
      <PageHeader title="Banking" description="Bank and credit card accounts: import statements, match, reconcile and deposit.">
        {can(actor.role, "banking.manage") ? (
          <>
            <Link href={`${base}/deposits/new`} className={buttonVariants({ size: "sm" })}>Make deposit</Link>
            <Link href={`${base}/transfers/new`} className={buttonVariants({ size: "sm", variant: "outline" })}>Transfer</Link>
          </>
        ) : null}
      </PageHeader>
      <p className="mb-4 text-sm text-muted-foreground" data-testid="undeposited-funds">
        Undeposited Funds: <span className="font-medium text-foreground">{fmt(data.undepositedFunds)}</span> {company.homeCurrency}
      </p>
      {data.accounts.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No bank or credit card accounts yet. Add one in the Chart of Accounts.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2" data-testid="bank-cards">
          {data.accounts.map((a) => (
            <div key={a.id} className="rounded-lg border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{a.code} {a.name}</div>
                  <div className="text-xs text-muted-foreground">{a.type === "CREDIT_CARD" ? "Credit card (amount owed)" : "Bank"}</div>
                </div>
                {a.pending > 0 ? <Badge>{a.pending} for review</Badge> : null}
              </div>
              <div className="mt-3 text-2xl font-semibold tabular-nums">{fmt(a.bookBalance)}</div>
              <div className="text-xs text-muted-foreground">
                Book balance · {a.lastReconciled ? `reconciled to ${formatISODate(a.lastReconciled, company.dateFormat)}` : "never reconciled"}
                {a.reconciliationInProgress ? " · reconciliation in progress" : ""}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`${base}/${a.id}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Bank feed</Link>
                {can(actor.role, "banking.manage") ? <Link href={`${base}/import?account=${a.id}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Import</Link> : null}
                {can(actor.role, "banking.reconcile") ? <Link href={`${base}/reconcile/${a.id}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Reconcile</Link> : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
