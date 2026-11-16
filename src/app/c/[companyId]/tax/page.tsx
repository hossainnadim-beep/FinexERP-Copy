import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listFeatures } from "@/modules/features/service";
import { listTaxCodes } from "@/modules/tax/codes";
import { getTaxSettings } from "@/modules/tax/settings";
import { TaxSettingsForm } from "./forms";

export const metadata = { title: "Tax codes and rates" };

const KIND: Record<string, string> = { STANDARD: "Standard", REDUCED: "Reduced", SPECIFIC: "Specific", ZERO_RATED: "Zero-rated", EXEMPT: "Exempt", IMPORT: "Import" };
const todayIso = () => new Date().toISOString().slice(0, 10);

export default async function TaxPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ inactive?: string }> }) {
  const { companyId } = await params;
  const showInactive = (await searchParams).inactive === "1";
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");
  const vat = (await listFeatures(actor)).find((f) => f.code === "VAT");
  const base = `/c/${companyId}/tax`;
  if (!vat?.enabledFrom) {
    return (
      <>
        <PageHeader title="Tax codes and rates" />
        <p className="max-w-xl rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          VAT is switched off, so there is nothing to set up. Tax is optional: switch on VAT in{" "}
          <Link className="underline" href={`/c/${companyId}/settings/features`}>Tax features</Link> if this company needs it.
        </p>
      </>
    );
  }
  const [codes, settings] = await Promise.all([listTaxCodes(actor, { includeInactive: showInactive }), getTaxSettings(actor)]);
  const canManage = can(actor.role, "tax.manage") && vat.enabled;
  const today = todayIso();
  const current = (c: (typeof codes)[number], comp: "VAT" | "SD") => {
    const r = c.rates.find((x) => x.component === comp && x.effectiveFrom.toISOString().slice(0, 10) <= today && (!x.effectiveTo || x.effectiveTo.toISOString().slice(0, 10) >= today));
    return r ? `${r.rate.toFixed()}${r.basis === "PERCENT" ? "%" : " / unit"}` : "—";
  };
  return (
    <>
      <PageHeader title="Tax codes and rates" description="Rates are entered by you with the date they start to apply. None are built in.">
        <Link href={showInactive ? base : `${base}?inactive=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>{showInactive ? "Hide inactive" : "Show inactive"}</Link>
        {canManage ? <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New tax code</Link> : null}
      </PageHeader>
      {!vat.enabled ? <p className="mb-4 text-sm text-muted-foreground">VAT is switched off. Existing codes stay viewable; new documents carry no tax.</p> : null}
      {codes.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No tax codes yet.</p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Kind</TableHead><TableHead>Used on</TableHead>
                <TableHead className="text-right">VAT today</TableHead><TableHead className="text-right">SD today</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {codes.map((c) => (
                <TableRow key={c.id} className={c.isActive ? "" : "text-muted-foreground"} data-testid={`tax-code-${c.code}`}>
                  <TableCell><Link href={`${base}/${c.id}`} className="font-medium hover:underline">{c.code}</Link>
                    {!c.isActive ? <Badge variant="outline" className="ml-2">Inactive</Badge> : null}</TableCell>
                  <TableCell>{c.name}</TableCell>
                  <TableCell>{KIND[c.kind]}</TableCell>
                  <TableCell>{c.scope === "BOTH" ? "Sales and purchases" : c.scope === "SALES" ? "Sales" : "Purchases"}</TableCell>
                  <TableCell className="text-right tabular-nums">{current(c, "VAT")}</TableCell>
                  <TableCell className="text-right tabular-nums">{current(c, "SD")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {canManage ? (
        <section className="mt-8">
          <h2 className="mb-3 text-base font-medium">Tax settings</h2>
          <TaxSettingsForm companyId={companyId} defaultPriceMode={settings.defaultPriceMode} />
        </section>
      ) : null}
    </>
  );
}
