import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { ChallanForm } from "../forms";

export const metadata = { title: "Record Treasury Challan" };

export default async function NewChallanPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.manage");

  return (
    <>
      <PageHeader
        title="Record Treasury Challan"
        description="Record a Bangladesh NBR deposit challan (VAT, VDS, TDS, or SD) with bank details and economic code."
      />
      <div className="rounded-lg border bg-card p-6">
        <ChallanForm companyId={companyId} />
      </div>
    </>
  );
}
