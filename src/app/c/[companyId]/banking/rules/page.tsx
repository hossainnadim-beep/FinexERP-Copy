import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listRules } from "@/modules/banking/rules";

export const metadata = { title: "Bank rules" };
const ACTION: Record<string, string> = { EXPENSE: "Expense", DEPOSIT: "Deposit", TRANSFER: "Transfer" };
const DIR: Record<string, string> = { MONEY_IN: "Money in", MONEY_OUT: "Money out", ANY: "Either way" };

export default async function RulesPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ saved?: string; deleted?: string }> }) {
  const { companyId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.rules");
  const rules = await listRules(actor);
  const base = `/c/${companyId}/banking/rules`;
  return (
    <>
      <PageHeader title="Bank rules" description="Suggest — or automatically add — categories for imported bank lines. The first matching rule (lowest order) is used.">
        <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New rule</Link>
      </PageHeader>
      {flags.saved ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Rule saved.</p> : null}
      {flags.deleted ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Rule removed.</p> : null}
      {rules.length === 0 ? <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No rules yet.</p> : (
        <div className="rounded-lg border bg-card" data-testid="rules-table">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="w-16 px-3 py-2">Order</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Applies to</th><th className="px-3 py-2">Records as</th><th className="px-3 py-2">Mode</th><th className="px-3 py-2 text-right">Used</th></tr></thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="px-3 py-1.5">{r.priority}</td>
                  <td className="px-3 py-1.5"><Link className="underline" href={`${base}/${r.id}`}>{r.name}</Link>{!r.isActive ? <Badge variant="outline" className="ml-2">Off</Badge> : null}</td>
                  <td className="px-3 py-1.5">{DIR[r.direction]} · {r.account}</td>
                  <td className="px-3 py-1.5">{ACTION[r.action]}</td>
                  <td className="px-3 py-1.5">{r.autoAdd ? <Badge>Auto-add</Badge> : "Suggest"}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{r.used}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
