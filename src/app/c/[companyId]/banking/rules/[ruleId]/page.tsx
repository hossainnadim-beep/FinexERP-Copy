import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { AppError } from "@/lib/errors";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getRule } from "@/modules/banking/rules";
import { listVendors } from "@/modules/purchases/vendors";
import { loadBankingFormData } from "../../form-data";
import { RuleForm } from "../rule-form";

export const metadata = { title: "Bank rule" };

export default async function RulePage({ params }: { params: Promise<{ companyId: string; ruleId: string }> }) {
  const { companyId, ruleId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.rules");
  const r = await getRule(actor, ruleId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const [data, vendors] = await Promise.all([loadBankingFormData(actor, [...(r.accountId ? [r.accountId] : []), ...r.lines.map((l) => l.accountId)]), listVendors(actor, { includeInactive: true })]);
  return (
    <>
      <PageHeader title={`Bank rule: ${r.name}`} />
      <RuleForm
        companyId={companyId} ruleId={r.id} statementAccounts={data.statementAccounts} lineAccounts={data.lineAccounts} vendors={vendors.map((v) => ({ id: v.id, name: v.name }))}
        initial={{
          name: r.name, priority: String(r.priority), isActive: r.isActive, direction: r.direction, accountId: r.accountId ?? "", matchAll: r.matchAll, action: r.action,
          autoAdd: r.autoAdd, vendorId: r.vendorId ?? "", transferAccountId: r.transferAccountId ?? "", memo: r.memo ?? "",
          conditions: r.conditions.map((c) => ({ ...c })), lines: r.lines.length ? r.lines : [{ accountId: "", percent: "100", description: "" }],
        }}
      />
    </>
  );
}
