import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listVendors, vendorBalances } from "@/modules/purchases/vendors";

export const metadata = { title: "Vendors" };

export default async function VendorsPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ inactive?: string }> }) {
  const { companyId } = await params;
  const showInactive = (await searchParams).inactive === "1";
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "purchases.view");
  const [company, vendors, balances] = await Promise.all([getCompany(actor), listVendors(actor, { includeInactive: showInactive }), vendorBalances(actor)]);
  const base = `/c/${companyId}/vendors`;
  return (
    <>
      <PageHeader title="Vendors" description="Open balance is the amount owed to the vendor in Accounts Payable.">
        <Link href={showInactive ? base : `${base}?inactive=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>{showInactive ? "Hide inactive" : "Show inactive"}</Link>
        {can(actor.role, "purchases.manage") ? <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New vendor</Link> : null}
      </PageHeader>
      {vendors.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No vendors yet.</p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead className="text-right">Open balance ({company.homeCurrency})</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vendors.map((v) => (
                <TableRow key={v.id} className={v.isActive ? "" : "text-muted-foreground"} data-testid={`vendor-${v.name}`}>
                  <TableCell>
                    <Link href={`${base}/${v.id}`} className="font-medium hover:underline">{v.name}</Link>
                    {!v.isActive ? <Badge variant="outline" className="ml-2">Inactive</Badge> : null}
                  </TableCell>
                  <TableCell>{v.email}</TableCell>
                  <TableCell>{v.phone}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatAmount(balances.get(v.id) ?? "0.00", company.numberFormat)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
