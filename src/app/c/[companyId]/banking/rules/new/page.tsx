import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listVendors } from "@/modules/purchases/vendors";
import { loadBankingFormData } from "../../form-data";
import { RuleForm } from "../rule-form";

export const metadata = { title: "New bank rule" };

export default async function NewRulePage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.rules");
  const [data, vendors] = await Promise.all([loadBankingFormData(actor), listVendors(actor, {})]);
  return (
    <>
      <PageHeader title="New bank rule" />
      <RuleForm
        companyId={companyId} ruleId={null} statementAccounts={data.statementAccounts} lineAccounts={data.lineAccounts} vendors={vendors.map((v) => ({ id: v.id, name: v.name }))}
        initial={{ name: "", priority: "", isActive: true, direction: "MONEY_OUT", accountId: "", matchAll: true, action: "EXPENSE", autoAdd: false, vendorId: "", transferAccountId: "", memo: "",
          conditions: [{ field: "DESCRIPTION", op: "CONTAINS", value: "", value2: "" }], lines: [{ accountId: "", percent: "100", description: "" }] }}
      />
    </>
  );
}
