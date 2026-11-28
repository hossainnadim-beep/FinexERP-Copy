import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listChallans } from "@/modules/tax/challans/service";
import type { ChallanTaxType, ChallanStatus } from "@/generated/prisma/client";

export const metadata = { title: "Treasury Challans" };

export default async function TreasuryChallansPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ taxType?: string; period?: string; status?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const [company, challans] = await Promise.all([
    getCompany(actor),
    listChallans(actor, {
      taxType: sp.taxType ? (sp.taxType as ChallanTaxType) : undefined,
      taxPeriod: sp.period || undefined,
      status: sp.status ? (sp.status as ChallanStatus) : undefined,
    }),
  ]);

  const canManage = can(actor.role, "tax.manage");
  const base = `/c/${companyId}/tax/challans`;

  // Calculate totals
  const totalAmount = challans
    .filter((c) => c.status !== "VOID")
    .reduce((sum, c) => sum + Number(c.amount), 0);

  const vatVdsTotal = challans
    .filter((c) => c.status !== "VOID" && (c.taxType === "VAT" || c.taxType === "VDS"))
    .reduce((sum, c) => sum + Number(c.amount), 0);

  const tdsTotal = challans
    .filter((c) => c.status !== "VOID" && c.taxType === "TDS")
    .reduce((sum, c) => sum + Number(c.amount), 0);

  return (
    <>
      <PageHeader
        title="Treasury Challans"
        description="Record and track Bangladesh NBR Treasury Challans (VAT, VDS, TDS, SD deposits into Sonali Bank / Bangladesh Bank)."
      >
        {canManage ? (
          <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>
            Record Treasury Challan
          </Link>
        ) : null}
      </PageHeader>

      {/* Summary KPI Cards */}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Total Deposited</div>
          <div className="mt-1 text-2xl font-bold">
            {formatAmount(totalAmount.toFixed(2), company.numberFormat)} {company.homeCurrency}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">{challans.length} active challans</div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">VAT &amp; VDS Deposits</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600">
            {formatAmount(vatVdsTotal.toFixed(2), company.numberFormat)} {company.homeCurrency}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">Creditable against VAT Payable</div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">TDS / AIT Deposits</div>
          <div className="mt-1 text-2xl font-bold text-blue-600">
            {formatAmount(tdsTotal.toFixed(2), company.numberFormat)} {company.homeCurrency}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">Deposited income tax deductions</div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <Link
          href={base}
          className={buttonVariants({ variant: !sp.taxType ? "default" : "outline", size: "xs" })}
        >
          All Types
        </Link>
        <Link
          href={`${base}?taxType=VAT`}
          className={buttonVariants({ variant: sp.taxType === "VAT" ? "default" : "outline", size: "xs" })}
        >
          VAT
        </Link>
        <Link
          href={`${base}?taxType=VDS`}
          className={buttonVariants({ variant: sp.taxType === "VDS" ? "default" : "outline", size: "xs" })}
        >
          VDS
        </Link>
        <Link
          href={`${base}?taxType=TDS`}
          className={buttonVariants({ variant: sp.taxType === "TDS" ? "default" : "outline", size: "xs" })}
        >
          TDS
        </Link>
        <Link
          href={`${base}?taxType=SD`}
          className={buttonVariants({ variant: sp.taxType === "SD" ? "default" : "outline", size: "xs" })}
        >
          SD
        </Link>
      </div>

      {challans.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground" data-testid="no-challans">
          No treasury challans found. Click &quot;Record Treasury Challan&quot; to register a tax deposit.
        </p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Challan No</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Tax Period</TableHead>
                <TableHead>Economic Code</TableHead>
                <TableHead>Bank / Branch</TableHead>
                <TableHead className="text-right">Amount ({company.homeCurrency})</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Certificates</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {challans.map((c) => (
                <TableRow key={c.id} data-testid={`challan-row-${c.challanNo}`}>
                  <TableCell className="font-medium">
                    <Link href={`${base}/${c.id}`} className="underline hover:text-primary">
                      {c.challanNo}
                    </Link>
                  </TableCell>
                  <TableCell>{formatISODate(c.challanDate, company.dateFormat)}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{c.taxType}</Badge>
                  </TableCell>
                  <TableCell>{c.taxPeriod}</TableCell>
                  <TableCell className="font-mono text-xs">{c.economicCode}</TableCell>
                  <TableCell>
                    {c.bankName}
                    {c.branchName ? `, ${c.branchName}` : ""}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatAmount(c.amount, company.numberFormat)}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        c.status === "VERIFIED"
                          ? "default"
                          : c.status === "VOID"
                          ? "destructive"
                          : "secondary"
                      }
                    >
                      {c.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {c.linkedCertificatesCount > 0 ? (
                      <span className="font-medium text-emerald-600">{c.linkedCertificatesCount} linked</span>
                    ) : (
                      <span className="text-xs text-muted-foreground">0</span>
                    )}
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
