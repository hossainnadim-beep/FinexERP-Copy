import { PageHeader } from "@/components/page-header";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listFeatures } from "@/modules/features/service";
import { getWithholdingCategory } from "@/modules/tax/withholding/categories";
import { CategoryActiveToggle, CategoryForm, WithholdingRateForm } from "../../withholding-forms";

export const metadata = { title: "Withholding category" };
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function CategoryPage({ params }: { params: Promise<{ companyId: string; categoryId: string }> }) {
  const { companyId, categoryId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");
  const [cat, features] = await Promise.all([getWithholdingCategory(actor, categoryId), listFeatures(actor)]);
  const featureOn = !!features.find((f) => f.code === (cat.kind === "VDS" ? "VDS" : "WITHHOLDING"))?.enabled;
  const canManage = can(actor.role, "tax.manage") && featureOn;
  return (
    <>
      <PageHeader title={`${cat.kind === "VDS" ? "VDS" : "TDS / AIT"} — ${cat.name}`} />
      {canManage ? (
        <div className="grid gap-8">
          <CategoryForm companyId={companyId} categoryId={cat.id} kinds={[{ value: cat.kind, label: cat.kind }]} initial={{ kind: cat.kind, name: cat.name, base: cat.base, legalRef: cat.legalRef ?? "" }} />
          <CategoryActiveToggle companyId={companyId} categoryId={cat.id} isActive={cat.isActive} />
        </div>
      ) : null}
      <section className="mt-8 max-w-5xl">
        <h2 className="mb-3 text-base font-medium">Rates</h2>
        <div className="grid gap-4">
          {cat.rates.length === 0 ? <p className="text-sm text-muted-foreground">No rates yet. A payment cannot use this category until a rate is in force on its date.</p> : null}
          {cat.rates.map((r) =>
            canManage ? (
              <div key={r.id} className="rounded-lg border bg-card p-3">
                <WithholdingRateForm companyId={companyId} categoryId={cat.id} rateId={r.id}
                  initial={{ rate: r.rate.toFixed(), rateNoReturn: r.rateNoReturn?.toFixed() ?? "", threshold: r.threshold?.toFixed() ?? "", effectiveFrom: iso(r.effectiveFrom), effectiveTo: iso(r.effectiveTo), legalRef: r.legalRef ?? "" }} />
              </div>
            ) : (
              <div key={r.id} className="text-sm">{r.rate.toFixed()}% from {iso(r.effectiveFrom)}{r.effectiveTo ? ` to ${iso(r.effectiveTo)}` : ""}</div>
            ),
          )}
          {canManage ? (
            <div className="rounded-lg border border-dashed bg-card p-3">
              <h3 className="mb-2 text-sm font-medium">Add a rate</h3>
              <WithholdingRateForm key={cat.rates.length} companyId={companyId} categoryId={cat.id} rateId={null}
                initial={{ rate: "", rateNoReturn: "", threshold: "", effectiveFrom: "", effectiveTo: "", legalRef: "" }} />
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}
