import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { customerBalances, listCustomers } from "@/modules/sales/customers";

export const metadata = { title: "Customers" };

export default async function CustomersPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ inactive?: string }> }) {
  const { companyId } = await params;
  const showInactive = (await searchParams).inactive === "1";
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.view");
  const [company, customers, balances] = await Promise.all([getCompany(actor), listCustomers(actor, { includeInactive: showInactive }), customerBalances(actor)]);
  const base = `/c/${companyId}/customers`;
  return (
    <>
      <PageHeader title="Customers" description="Open balance is the customer's balance in Accounts Receivable.">
        <Link href={showInactive ? base : `${base}?inactive=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>{showInactive ? "Hide inactive" : "Show inactive"}</Link>
        {can(actor.role, "sales.manage") ? <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New customer</Link> : null}
      </PageHeader>
      {customers.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No customers yet.</p>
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
              {customers.map((c) => (
                <TableRow key={c.id} className={c.isActive ? "" : "text-muted-foreground"} data-testid={`customer-${c.name}`}>
                  <TableCell>
                    <Link href={`${base}/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                    {!c.isActive ? <Badge variant="outline" className="ml-2">Inactive</Badge> : null}
                  </TableCell>
                  <TableCell>{c.email}</TableCell>
                  <TableCell>{c.phone}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatAmount(balances.get(c.id) ?? "0.00", company.numberFormat)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
