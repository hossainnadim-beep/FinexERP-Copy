import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listFeatures } from "@/modules/features/service";
import { CategoryForm } from "../../withholding-forms";

export const metadata = { title: "New withholding category" };

export default async function NewCategoryPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.manage");
  const features = await listFeatures(actor);
  const kinds = [
    ...(features.find((f) => f.code === "VDS")?.enabled ? [{ value: "VDS", label: "VDS (VAT deducted at source)" }] : []),
    ...(features.find((f) => f.code === "WITHHOLDING")?.enabled ? [{ value: "TDS", label: "TDS / AIT (income tax)" }] : []),
  ];
  return (
    <>
      <PageHeader title="New withholding category" />
      {kinds.length === 0 ? <p className="text-sm text-muted-foreground">Switch on VDS or income tax withholding first.</p> : (
        <CategoryForm companyId={companyId} categoryId={null} kinds={kinds} initial={{ kind: kinds[0].value, name: "", base: "NET_VALUE", legalRef: "" }} />
      )}
    </>
  );
}
