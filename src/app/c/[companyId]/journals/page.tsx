import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listJournals } from "@/modules/journals/service";

export const metadata = { title: "Journal entries" };

export default async function JournalsPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "journals.view");
  const [company, journals] = await Promise.all([getCompany(actor), listJournals(actor)]);
  const base = `/c/${companyId}/journals`;

  return (
    <>
      <PageHeader title="Journal entries" description="Manual journals. Posted journals are never deleted: they are edited by reversal, or voided.">
        {can(actor.role, "journals.manage") ? (
          <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New journal</Link>
        ) : null}
      </PageHeader>
      {journals.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No journal entries yet.</p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">Date</TableHead>
                <TableHead className="w-28">Journal no.</TableHead>
                <TableHead>Memo</TableHead>
                <TableHead className="text-right">Amount ({company.homeCurrency})</TableHead>
                <TableHead className="w-24">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {journals.map((j) => (
                <TableRow key={j.id} className={j.status === "VOID" ? "text-muted-foreground" : ""} data-testid={`journal-${j.docNo}`}>
                  <TableCell>{formatISODate(j.date, company.dateFormat)}</TableCell>
                  <TableCell>
                    <Link href={`${base}/${j.id}`} className="font-medium hover:underline">{j.docNo}</Link>
                  </TableCell>
                  <TableCell className="whitespace-normal">{j.memo}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatAmount(j.total, company.numberFormat)}</TableCell>
                  <TableCell>
                    <Badge variant={j.status === "VOID" ? "outline" : "secondary"}>{j.status === "VOID" ? "Void" : "Posted"}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
