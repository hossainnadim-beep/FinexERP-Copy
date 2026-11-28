import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listPaymentTerms } from "@/modules/sales/customers";
import { CustomerForm } from "../customer-form";

export const metadata = { title: "New customer" };

export default async function NewCustomerPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.manage");
  const terms = await listPaymentTerms(actor);
  return (
    <>
      <PageHeader title="New customer" />
      <CustomerForm
        companyId={companyId}
        customerId={null}
        canEdit
        isActive
        terms={terms}
        initial={{ name: "", email: "", phone: "", billingAddress: "", notes: "", termsId: "", currency: "BDT", bin: "", tin: "", isVatRegistered: "" }}
      />
    </>
  );
}
