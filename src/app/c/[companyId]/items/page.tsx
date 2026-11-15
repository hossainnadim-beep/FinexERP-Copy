import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listItems } from "@/modules/sales/items";

export const metadata = { title: "Products and services" };

export default async function ItemsPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ inactive?: string }> }) {
  const { companyId } = await params;
  const showInactive = (await searchParams).inactive === "1";
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.view");
  const [company, items] = await Promise.all([getCompany(actor), listItems(actor, { includeInactive: showInactive })]);
  const canEdit = can(actor.role, "sales.manage");
  const base = `/c/${companyId}/items`;
  return (
    <>
      <PageHeader title="Products and services">
        <Link href={showInactive ? base : `${base}?inactive=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>{showInactive ? "Hide inactive" : "Show inactive"}</Link>
        {canEdit ? <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New item</Link> : null}
      </PageHeader>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No products or services yet.</p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>SKU</TableHead>
                <TableHead>Income account</TableHead><TableHead className="text-right">Rate ({company.homeCurrency})</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id} className={i.isActive ? "" : "text-muted-foreground"} data-testid={`item-${i.name}`}>
                  <TableCell>
                    {canEdit ? <Link href={`${base}/${i.id}`} className="font-medium hover:underline">{i.name}</Link> : <span className="font-medium">{i.name}</span>}
                    {!i.isActive ? <Badge variant="outline" className="ml-2">Inactive</Badge> : null}
                  </TableCell>
                  <TableCell>{i.type === "SERVICE" ? "Service" : "Non-inventory"}</TableCell>
                  <TableCell>{i.sku}</TableCell>
                  <TableCell>{i.incomeAccount.code} {i.incomeAccount.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{i.salesPrice ? formatAmount(i.salesPrice.toFixed(4), company.numberFormat, 2) : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
