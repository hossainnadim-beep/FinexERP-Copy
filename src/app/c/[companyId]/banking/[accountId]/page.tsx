import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { AppError } from "@/lib/errors";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { cn } from "@/lib/utils";
import { listBankTransactions, type FeedTab } from "@/modules/banking/transactions";
import { listUndepositedFunds } from "@/modules/banking/deposits";
import { listVendors } from "@/modules/purchases/vendors";
import { loadBankingFormData } from "../form-data";
import { FeedTable } from "./feed-table";
import { ApplyRulesButton } from "./apply-rules-button";

export const metadata = { title: "Bank feed" };

const TABS: [FeedTab, string][] = [["review", "For review"], ["done", "Categorised / matched"], ["excluded", "Excluded"]];

export default async function BankFeedPage({ params, searchParams }: { params: Promise<{ companyId: string; accountId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { companyId, accountId } = await params;
  const t = (await searchParams).tab;
  const tab: FeedTab = t === "done" || t === "excluded" ? t : "review";
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.view");
  const feed = await listBankTransactions(actor, accountId, tab).catch((e) => {
    if (e instanceof AppError && e.code === "VALIDATION") notFound();
    throw e;
  });
  const canManage = can(actor.role, "banking.manage");
  const data = await loadBankingFormData(actor);
  const company = data.company;
  const [undeposited, vendors] = await Promise.all([
    tab === "review" && canManage && feed.account.type === "BANK" ? listUndepositedFunds(actor) : Promise.resolve([]),
    tab === "review" && canManage ? listVendors(actor, {}) : Promise.resolve([]),
  ]);
  const base = `/c/${companyId}/banking`;
  return (
    <>
      <PageHeader title={`Bank feed: ${feed.account.code} ${feed.account.name}`} description="Imported statement lines. They never post by themselves.">
        {can(actor.role, "banking.manage") ? <Link href={`${base}/import?account=${accountId}`} className={buttonVariants({ size: "sm" })}>Import statement</Link> : null}
        {canManage && tab === "review" ? <ApplyRulesButton companyId={companyId} accountId={accountId} /> : null}
        {can(actor.role, "banking.reconcile") ? <Link href={`${base}/reconcile/${accountId}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Reconcile</Link> : null}
      </PageHeader>
      <nav className="mb-3 flex flex-wrap gap-1" aria-label="Feed tabs">
        {TABS.map(([value, label]) => (
          <Link key={value} href={`${base}/${accountId}?tab=${value}`}
            className={cn("rounded-md px-2.5 py-1 text-sm", tab === value ? "bg-emerald-700 text-white" : "text-muted-foreground hover:bg-muted")}>
            {label} <Badge variant="secondary" className="ml-1">{feed.counts[value]}</Badge>
          </Link>
        ))}
      </nav>
      {feed.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground" data-testid="feed-empty">Nothing here.</p>
      ) : (
        <FeedTable
          companyId={companyId} accountId={accountId} isBank={feed.account.type === "BANK"} tab={tab} rows={feed.rows} canManage={canManage}
          numberFormat={company.numberFormat} dateFormat={company.dateFormat}
          lineAccounts={data.lineAccounts} vendors={vendors.map((v) => ({ id: v.id, name: v.name }))}
          otherAccounts={data.statementAccounts.filter((a) => a.id !== accountId)}
          undeposited={undeposited.map((u) => ({ id: u.id, typeLabel: u.typeLabel, docNo: u.docNo, date: u.date, party: u.party, amount: u.amount }))}
          closingDate={data.closingDate}
        />
      )}
    </>
  );
}
