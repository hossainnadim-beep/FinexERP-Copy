import Link from "next/link";
import { notFound } from "next/navigation";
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
import { getChallan } from "@/modules/tax/challans/service";
import { listCertificates } from "@/modules/tax/withholding/certificates";
import {
  ChallanForm,
  VoidChallanButton,
  LinkCertificatesForm,
  UnlinkCertificateButton,
} from "../forms";

export const metadata = { title: "Treasury Challan Details" };

export default async function ChallanDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; challanId: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  const { companyId, challanId } = await params;
  const { edit } = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const [company, challan] = await Promise.all([
    getCompany(actor),
    getChallan(actor, challanId).catch(() => null),
  ]);

  if (!challan) notFound();

  const canManage = can(actor.role, "tax.manage");
  const isEditing = edit === "1" && canManage && challan.status !== "VOID";

  // Fetch unlinked certificates of matching tax kind to allow linking
  let availableCertificates: Array<{
    id: string;
    certificateNo: string | null;
    kind: string;
    direction: string;
    party: string;
    amount: string;
    date: string;
    targetDocNo: string;
  }> = [];

  if (canManage && challan.status !== "VOID") {
    const certKind = challan.taxType === "TDS" ? "TDS" : "VDS";
    const allCerts = await listCertificates(actor, { kind: certKind });
    // Keep outstanding or complete certificates that are not already linked to this challan
    const linkedIds = new Set(challan.certificates.map((c) => c.id));
    availableCertificates = allCerts
      .filter((c) => !linkedIds.has(c.id) && c.isCurrent && (!c.challanNo || c.challanNo === challan.challanNo))
      .map((c) => ({
        id: c.id,
        certificateNo: c.certificateNo,
        kind: c.kind,
        direction: c.direction,
        party: c.party,
        amount: `${formatAmount(c.amount, company.numberFormat)} ${company.homeCurrency}`,
        date: formatISODate(c.date, company.dateFormat),
        targetDocNo: c.target.docNo,
      }));
  }

  const base = `/c/${companyId}/tax/challans`;

  return (
    <>
      <PageHeader
        title={`Treasury Challan: ${challan.challanNo}`}
        description={`Economic code ${challan.economicCode} · Deposited on ${formatISODate(challan.challanDate, company.dateFormat)}`}
      >
        <Link href={base} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Back to list
        </Link>
        {canManage && challan.status !== "VOID" && !isEditing ? (
          <Link href={`${base}/${challan.id}?edit=1`} className={buttonVariants({ size: "sm" })}>
            Edit Challan
          </Link>
        ) : null}
        {canManage && challan.status !== "VOID" ? (
          <VoidChallanButton companyId={companyId} challanId={challan.id} challanNo={challan.challanNo} />
        ) : null}
      </PageHeader>

      {isEditing ? (
        <div className="rounded-lg border bg-card p-6">
          <h2 className="mb-4 text-base font-semibold">Edit Challan Details</h2>
          <ChallanForm
            companyId={companyId}
            challanId={challan.id}
            initial={{
              challanNo: challan.challanNo,
              challanDate: challan.challanDate,
              bankName: challan.bankName,
              branchName: challan.branchName || "",
              district: challan.district || "",
              economicCode: challan.economicCode,
              taxType: challan.taxType,
              taxPeriod: challan.taxPeriod,
              amount: challan.amount,
              description: challan.description || "",
            }}
          />
        </div>
      ) : (
        <div className="grid gap-6">
          {/* Main Challan Summary */}
          <div className="rounded-lg border bg-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
              <div>
                <span className="text-xs text-muted-foreground uppercase">Challan Deposit</span>
                <div className="text-3xl font-bold">
                  {formatAmount(challan.amount, company.numberFormat)} {company.homeCurrency}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-sm">
                  {challan.taxType}
                </Badge>
                <Badge
                  variant={
                    challan.status === "VERIFIED"
                      ? "default"
                      : challan.status === "VOID"
                      ? "destructive"
                      : "secondary"
                  }
                  className="text-sm"
                >
                  {challan.status}
                </Badge>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Tax Period</dt>
                <dd className="font-medium">{challan.taxPeriod}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Deposit Date</dt>
                <dd className="font-medium">{formatISODate(challan.challanDate, company.dateFormat)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Economic Code</dt>
                <dd className="font-mono font-medium">{challan.economicCode}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Bank</dt>
                <dd className="font-medium">{challan.bankName}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Branch / District</dt>
                <dd className="font-medium">
                  {[challan.branchName, challan.district].filter(Boolean).join(", ") || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">VAT Settlement Period</dt>
                <dd className="font-medium">
                  {challan.settlement ? (
                    <Link
                      href={`/c/${companyId}/tax/settlement`}
                      className="underline text-primary"
                    >
                      {challan.settlement.taxPeriod} ({challan.settlement.status})
                    </Link>
                  ) : (
                    "Unassigned to settlement"
                  )}
                </dd>
              </div>
            </dl>

            {challan.description ? (
              <div className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">Remarks:</span> {challan.description}
              </div>
            ) : null}
          </div>

          {/* Linked Certificates Section */}
          <div className="rounded-lg border bg-card p-6">
            <div className="flex items-center justify-between pb-4">
              <div>
                <h3 className="text-base font-semibold">
                  Linked Withholding Certificates ({challan.certificates.length})
                </h3>
                <p className="text-xs text-muted-foreground">
                  Withholding certificates (Mushak-6.6 VDS or TDS/AIT) covered by this Treasury deposit.
                </p>
              </div>
            </div>

            {challan.certificates.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                No withholding certificates linked to this challan yet.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Type</TableHead>
                    <TableHead>Certificate No</TableHead>
                    <TableHead>Party</TableHead>
                    <TableHead>Document</TableHead>
                    <TableHead className="text-right">Withheld Amount ({company.homeCurrency})</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {challan.certificates.map((cert) => (
                    <TableRow key={cert.id}>
                      <TableCell>
                        <Badge variant="outline">{cert.kind}</Badge>
                      </TableCell>
                      <TableCell className="font-medium">
                        {cert.certificateNo || "Pending number"}
                      </TableCell>
                      <TableCell>{cert.party}</TableCell>
                      <TableCell>{cert.target.docNo}</TableCell>
                      <TableCell className="text-right font-medium">
                        {formatAmount(cert.amount, company.numberFormat)}
                      </TableCell>
                      <TableCell className="text-right">
                        {canManage && challan.status !== "VOID" ? (
                          <UnlinkCertificateButton
                            companyId={companyId}
                            challanId={challan.id}
                            certificateId={cert.id}
                          />
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            {/* Link more certificates if available */}
            {canManage && challan.status !== "VOID" && availableCertificates.length > 0 ? (
              <div className="mt-6 border-t pt-4">
                <h4 className="mb-2 text-sm font-semibold">Link Outstanding Certificates</h4>
                <LinkCertificatesForm
                  companyId={companyId}
                  challanId={challan.id}
                  availableCertificates={availableCertificates}
                />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
