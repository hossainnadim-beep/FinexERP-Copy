import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listVendorPaymentTerms } from "@/modules/purchases/vendors";
import { VendorForm } from "../vendor-form";

export const metadata = { title: "New vendor" };

export default async function NewVendorPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "purchases.manage");
  const terms = await listVendorPaymentTerms(actor);
  return (
    <>
      <PageHeader title="New vendor" />
      <VendorForm
        companyId={companyId}
        vendorId={null}
        canEdit
        isActive
        terms={terms}
        initial={{ name: "", email: "", phone: "", address: "", notes: "", termsId: "", bin: "", tin: "", isVatRegistered: "" }}
      />
    </>
  );
}
