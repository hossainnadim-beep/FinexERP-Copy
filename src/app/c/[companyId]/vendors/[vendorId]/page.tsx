import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listPurchaseDocuments } from "@/modules/purchases/queries";
import { getVendor, listVendorPaymentTerms, vendorBalances } from "@/modules/purchases/vendors";
import { loadWithholdingFormData } from "@/modules/tax/withholding/form-data";
import { statusLabel } from "../../purchases/labels";
import { VendorForm } from "../vendor-form";

export const metadata = { title: "Vendor" };

export default async function VendorPage({ params }: { params: Promise<{ companyId: string; vendorId: string }> }) {
  const { companyId, vendorId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "purchases.view");
  const v = await getVendor(actor, vendorId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const [company, terms, docs, balances] = await Promise.all([getCompany(actor), listVendorPaymentTerms(actor), listPurchaseDocuments(actor, { vendorId }), vendorBalances(actor)]);
  // Withholding fields appear only when a switch is on (L0.1); a category this vendor already uses stays listed.
  const usedCategories = [v.tdsCategoryId, v.vdsCategoryId].filter((id): id is string => !!id);
  const withholding = await loadWithholdingFormData(actor, false, usedCategories);
  const canEdit = can(actor.role, "purchases.manage");
  const today = new Date().toISOString().slice(0, 10);
  const purchases = `/c/${companyId}/purchases`;
  return (
    <>
      <PageHeader title={v.name} description={`Open balance ${formatAmount(balances.get(v.id) ?? "0.00", company.numberFormat)} ${company.homeCurrency}`}>
        {canEdit && v.isActive ? (
          <>
            <Link href={`${purchases}/new/bill?vendor=${v.id}`} className={buttonVariants({ size: "sm" })}>New bill</Link>
            <Link href={`${purchases}/new/pay-bills?vendor=${v.id}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Pay bills</Link>
          </>
        ) : null}
      </PageHeader>
      <VendorForm
        companyId={companyId}
        vendorId={v.id}
        canEdit={canEdit}
        isActive={v.isActive}
        terms={terms}
        withholding={withholding}
        initial={{
          name: v.name, email: v.email ?? "", phone: v.phone ?? "", address: v.address ?? "", notes: v.notes ?? "",
          termsId: v.termsId ?? "", currency: v.currency ?? "BDT", bin: v.bin ?? "", tin: v.tin ?? "",
          isVatRegistered: v.isVatRegistered === null ? "" : v.isVatRegistered ? "yes" : "no",
          tdsCategoryId: v.tdsCategoryId ?? "", vdsCategoryId: v.vdsCategoryId ?? "", hasReturnProof: v.hasReturnProof ? "yes" : "no",
        }}
      />
      <h2 className="mt-8 mb-2 text-base font-medium">Transactions</h2>
      {docs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No transactions yet.</p>
      ) : (
        <table className="w-full max-w-4xl rounded-lg border bg-card text-sm">
          <tbody>
            {docs.map((d) => (
              <tr key={d.id} className="border-b last:border-0">
                <td className="px-3 py-1.5">{formatISODate(d.date, company.dateFormat)}</td>
                <td className="px-3 py-1.5"><Link className="hover:underline" href={`${purchases}/${d.id}`}>{d.typeLabel} {d.docNo}</Link></td>
                <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(d.total, company.numberFormat)}</td>
                <td className="px-3 py-1.5"><Badge variant="secondary">{statusLabel(d, today)}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
