import { PageHeader } from "@/components/page-header";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getTaxCode } from "@/modules/tax/codes";
import { listFeatures } from "@/modules/features/service";
import { ActiveToggle, RateForm, TaxCodeForm } from "../forms";

export const metadata = { title: "Tax code" };
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function TaxCodePage({ params }: { params: Promise<{ companyId: string; codeId: string }> }) {
  const { companyId, codeId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");
  const [code, features] = await Promise.all([getTaxCode(actor, codeId), listFeatures(actor)]);
  const canManage = can(actor.role, "tax.manage") && !!features.find((f) => f.code === "VAT")?.enabled;
  const noRates = code.kind === "ZERO_RATED" || code.kind === "EXEMPT";
  return (
    <>
      <PageHeader title={`${code.code} — ${code.name}`} />
      {canManage ? (
        <div className="grid gap-8">
          <TaxCodeForm companyId={companyId} codeId={code.id} initial={{ code: code.code, name: code.name, kind: code.kind, scope: code.scope, isRebatableDefault: code.isRebatableDefault }} />
          <ActiveToggle companyId={companyId} codeId={code.id} isActive={code.isActive} />
        </div>
      ) : null}
      <section className="mt-8 max-w-5xl">
        <h2 className="mb-3 text-base font-medium">Rates</h2>
        {noRates ? (
          <p className="text-sm text-muted-foreground">A zero-rated or exempt code carries no rate. It is still reported on the VAT return.</p>
        ) : (
          <div className="grid gap-4">
            {code.rates.length === 0 ? <p className="text-sm text-muted-foreground">No rates yet. A document dated on any day cannot use this code until a rate is in force on that day.</p> : null}
            {code.rates.map((r) =>
              canManage ? (
                <div key={r.id} className="rounded-lg border bg-card p-3">
                  <RateForm companyId={companyId} codeId={code.id} rateId={r.id}
                    initial={{ component: r.component, basis: r.basis, rate: r.rate.toFixed(), effectiveFrom: iso(r.effectiveFrom), effectiveTo: iso(r.effectiveTo), legalRef: r.legalRef ?? "" }} />
                </div>
              ) : (
                <div key={r.id} className="text-sm">{r.component} {r.rate.toFixed()}{r.basis === "PERCENT" ? "%" : " per unit"} from {iso(r.effectiveFrom)}{r.effectiveTo ? ` to ${iso(r.effectiveTo)}` : ""}</div>
              ),
            )}
            {canManage ? (
              <div className="rounded-lg border border-dashed bg-card p-3">
                <h3 className="mb-2 text-sm font-medium">Add a rate</h3>
                <RateForm key={code.rates.length} companyId={companyId} codeId={code.id} rateId={null}
                  initial={{ component: "VAT", basis: "PERCENT", rate: "", effectiveFrom: "", effectiveTo: "", legalRef: "" }} />
              </div>
            ) : null}
          </div>
        )}
      </section>
    </>
  );
}
