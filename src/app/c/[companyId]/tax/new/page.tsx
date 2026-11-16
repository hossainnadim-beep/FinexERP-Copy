import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { TaxCodeForm } from "../forms";

export const metadata = { title: "New tax code" };

export default async function NewTaxCodePage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.manage");
  return (
    <>
      <PageHeader title="New tax code" />
      <TaxCodeForm companyId={companyId} codeId={null} initial={{ code: "", name: "", kind: "STANDARD", scope: "BOTH", isRebatableDefault: true }} />
    </>
  );
}
