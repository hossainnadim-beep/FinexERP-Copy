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
import { customerBalances, getCustomer, listPaymentTerms } from "@/modules/sales/customers";
import { listSalesDocuments } from "@/modules/sales/queries";
import { statusLabel } from "../../sales/labels";
import { CustomerForm } from "../customer-form";

export const metadata = { title: "Customer" };

export default async function CustomerPage({ params }: { params: Promise<{ companyId: string; customerId: string }> }) {
  const { companyId, customerId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.view");
  const c = await getCustomer(actor, customerId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const [company, terms, docs, balances] = await Promise.all([getCompany(actor), listPaymentTerms(actor), listSalesDocuments(actor, { customerId }), customerBalances(actor)]);
  const canEdit = can(actor.role, "sales.manage");
  const today = new Date().toISOString().slice(0, 10);
  const sales = `/c/${companyId}/sales`;
  return (
    <>
      <PageHeader title={c.name} description={`Open balance ${formatAmount(balances.get(c.id) ?? "0.00", company.numberFormat)} ${company.homeCurrency}`}>
        {canEdit && c.isActive ? (
          <>
            <Link href={`${sales}/new/invoice?customer=${c.id}`} className={buttonVariants({ size: "sm" })}>New invoice</Link>
            <Link href={`${sales}/new/payment?customer=${c.id}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Receive payment</Link>
          </>
        ) : null}
        <Link href={`/c/${companyId}/customers/${c.id}/statement`} className={buttonVariants({ size: "sm", variant: "outline" })}>Statement</Link>
      </PageHeader>
      <CustomerForm
        companyId={companyId}
        customerId={c.id}
        canEdit={canEdit}
        isActive={c.isActive}
        terms={terms}
        initial={{
          name: c.name, email: c.email ?? "", phone: c.phone ?? "", billingAddress: c.billingAddress ?? "", notes: c.notes ?? "",
          termsId: c.termsId ?? "", currency: c.currency ?? "BDT", bin: c.bin ?? "", tin: c.tin ?? "",
          isVatRegistered: c.isVatRegistered === null ? "" : c.isVatRegistered ? "yes" : "no",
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
                <td className="px-3 py-1.5"><Link className="hover:underline" href={`${sales}/${d.id}`}>{d.typeLabel} {d.docNo}</Link></td>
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
