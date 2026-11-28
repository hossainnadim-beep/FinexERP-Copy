import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listVendorPaymentTerms } from "@/modules/purchases/vendors";
import { loadWithholdingFormData } from "@/modules/tax/withholding/form-data";
import { VendorForm } from "../vendor-form";

export const metadata = { title: "New vendor" };

export default async function NewVendorPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "purchases.manage");
  // Withholding fields appear only when VDS or income tax withholding is switched on (L0.1).
  const [terms, withholding] = await Promise.all([listVendorPaymentTerms(actor), loadWithholdingFormData(actor)]);
  return (
    <>
      <PageHeader title="New vendor" />
      <VendorForm
        companyId={companyId}
        vendorId={null}
        canEdit
        isActive
        terms={terms}
        withholding={withholding}
        initial={{ name: "", email: "", phone: "", address: "", notes: "", termsId: "", currency: "BDT", bin: "", tin: "", isVatRegistered: "", tdsCategoryId: "", vdsCategoryId: "", hasReturnProof: "yes" }}
      />
    </>
  );
}
