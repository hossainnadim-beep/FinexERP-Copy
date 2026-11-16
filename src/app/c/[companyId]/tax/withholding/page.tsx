import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listFeatures } from "@/modules/features/service";
import { listWithholdingCategories } from "@/modules/tax/withholding/categories";

export const metadata = { title: "Withholding categories" };

const BASE: Record<string, string> = { VAT_AMOUNT: "VAT on the bill", NET_VALUE: "Bill value excl. VAT", GROSS_PAYMENT: "Amount paid" };
const today = () => new Date().toISOString().slice(0, 10);

export default async function WithholdingPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ inactive?: string }> }) {
  const { companyId } = await params;
  const showInactive = (await searchParams).inactive === "1";
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");
  const features = await listFeatures(actor);
  const vds = features.find((f) => f.code === "VDS");
  const tds = features.find((f) => f.code === "WITHHOLDING");
  const base = `/c/${companyId}/tax/withholding`;
  if (!vds?.enabledFrom && !tds?.enabledFrom) {
    return (
      <>
        <PageHeader title="Withholding categories" />
        <p className="max-w-xl rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          VDS and income tax withholding are switched off, so there is nothing to set up. They are optional: switch them on in{" "}
          <Link className="underline" href={`/c/${companyId}/settings/features`}>Tax features</Link> if this company withholds tax at source.
        </p>
      </>
    );
  }
  const cats = await listWithholdingCategories(actor, { includeInactive: showInactive });
  const canManage = can(actor.role, "tax.manage") && (!!vds?.enabled || !!tds?.enabled);
  const t = today();
  const current = (c: (typeof cats)[number]) => {
    const r = c.rates.find((x) => x.effectiveFrom.toISOString().slice(0, 10) <= t && (!x.effectiveTo || x.effectiveTo.toISOString().slice(0, 10) >= t));
    return r ? `${r.rate.toFixed()}%` : "—";
  };
  return (
    <>
      <PageHeader title="Withholding categories" description="Categories and rates are entered by you with the date they start to apply. None are built in.">
        <Link href={showInactive ? base : `${base}?inactive=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>{showInactive ? "Hide inactive" : "Show inactive"}</Link>
        {canManage ? <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New category</Link> : null}
      </PageHeader>
      {cats.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No categories yet.</p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Name</TableHead><TableHead>Rate applies to</TableHead><TableHead className="text-right">Rate today</TableHead></TableRow></TableHeader>
            <TableBody>
              {cats.map((c) => (
                <TableRow key={c.id} className={c.isActive ? "" : "text-muted-foreground"} data-testid={`wh-category-${c.name}`}>
                  <TableCell>{c.kind === "VDS" ? "VDS" : "TDS / AIT"}</TableCell>
                  <TableCell><Link href={`${base}/${c.id}`} className="font-medium hover:underline">{c.name}</Link>{!c.isActive ? <Badge variant="outline" className="ml-2">Inactive</Badge> : null}</TableCell>
                  <TableCell>{BASE[c.base]}</TableCell>
                  <TableCell className="text-right tabular-nums">{current(c)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
