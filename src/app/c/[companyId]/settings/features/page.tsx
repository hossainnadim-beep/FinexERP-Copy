import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { can } from "@/lib/rbac";
import { formatDate } from "@/lib/format";
import { requireActor } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listFeatures } from "@/modules/features/service";
import { FeatureSwitch } from "./feature-switch";

export const metadata = { title: "Tax features" };

export default async function FeaturesPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  const [company, features] = await Promise.all([getCompany(actor), listFeatures(actor)]);
  const canManage = can(actor.role, "features.manage");
  const today = new Date().toISOString().slice(0, 10);
  const nameOf = (code: string) => features.find((f) => f.code === code)?.name ?? code;

  return (
    <>
      <PageHeader
        title="Tax features"
        description="All tax features are optional and off by default. A company can keep complete books with every switch off."
      />
      <div className="mb-4 max-w-3xl rounded-lg border border-amber-500/40 bg-amber-50 p-3 text-sm text-amber-900">
        Tax codes and rates can be set up now; calculation on invoices and bills is still being built in Phase 6. Until then, switching a feature on only creates its ledger
        accounts. Switching on never changes transactions already posted; switching off keeps the accounts and history.
      </div>
      {features.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          This company&apos;s country pack has no optional tax features.
        </p>
      ) : (
        <ul className="grid max-w-3xl gap-3">
          {features.map((f) => (
            <li key={f.code} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-4" data-testid={`feature-${f.code}`}>
              <div className="max-w-md">
                <div className="flex items-center gap-2 font-medium">
                  {f.name}
                  <Badge variant={f.enabled ? "default" : "outline"}>{f.enabled ? "On" : "Off"}</Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{f.description}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {f.requires.length ? `Needs: ${f.requires.map(nameOf).join(", ")}. ` : ""}
                  {f.enabled && f.enabledFrom ? `On from ${formatDate(f.enabledFrom, company.dateFormat)}.` : ""}
                  {!f.enabled && f.disabledFrom ? `Off from ${formatDate(f.disabledFrom, company.dateFormat)}.` : ""}
                </p>
              </div>
              {canManage ? (
                <FeatureSwitch key={String(f.enabled)} companyId={companyId} code={f.code} name={f.name} enabled={f.enabled} today={today} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {!canManage ? <p className="mt-4 text-sm text-muted-foreground">Only an Admin can change these switches.</p> : null}
    </>
  );
}
