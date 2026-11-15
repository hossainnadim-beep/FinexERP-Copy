import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { verifyAccountingEquation } from "@/ledger/integrity";
import { formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";

export const metadata = { title: "Data integrity" };

export default async function DataIntegrityPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ asOf?: string }>;
}) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "integrity.view");
  const company = await getCompany(actor);
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test((await searchParams).asOf ?? "") ? (await searchParams).asOf! : todayISO();
  const result = await verifyAccountingEquation(actor.companyId, asOf);

  return (
    <>
      <PageHeader
        title="Data integrity"
        description="Checks that the books balance: Assets = Liabilities + Equity, total debits = total credits, every entry balances, and every document is linked to its ledger entry. The same check runs before every report."
      >
        <form className="flex items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">
            As at
            <Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" />
          </label>
          <Button type="submit" variant="outline" size="sm">Run check</Button>
        </form>
      </PageHeader>
      <p className="mb-3 text-sm text-muted-foreground">Checked as at {formatISODate(asOf, company.dateFormat)}.</p>
      <IntegrityPanel result={result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} />
    </>
  );
}
