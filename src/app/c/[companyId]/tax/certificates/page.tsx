import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listCertificates } from "@/modules/tax/withholding/certificates";
import { RecordCertificateForm, WithdrawCertificateForm } from "../withholding-forms";

export const metadata = { title: "Tax certificates" };

type Filter = "OUTSTANDING" | "COMPLETE" | "ALL";

export default async function CertificatesPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ status?: string; side?: string }> }) {
  const { companyId } = await params;
  const sp = await searchParams;
  const status: Filter = sp.status === "COMPLETE" ? "COMPLETE" : sp.status === "ALL" ? "ALL" : "OUTSTANDING";
  const direction = sp.side === "received" ? "DEDUCTED_FROM_US" : sp.side === "issued" ? "DEDUCTED_BY_US" : undefined;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");
  const [company, all] = await Promise.all([getCompany(actor), listCertificates(actor, { direction })]);
  const rows = all.filter((c) => c.isCurrent && (status === "ALL" ? c.status !== "VOID" : c.status === status));
  const canManage = can(actor.role, "tax.manage");
  const base = `/c/${companyId}/tax/certificates`;
  const link = (s: Filter, side?: string) => `${base}?status=${s}${side ? `&side=${side}` : ""}`;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <PageHeader title="Tax certificates" description="VDS (Mushak-6.6) and TDS/AIT certificates: issued by us for what we withheld, received from customers for what they withheld from us.">
        {(["OUTSTANDING", "COMPLETE", "ALL"] as Filter[]).map((s) => (
          <Link key={s} href={link(s, sp.side)} className={buttonVariants({ variant: status === s ? "default" : "outline", size: "sm" })}>
            {s === "OUTSTANDING" ? "Outstanding" : s === "COMPLETE" ? "Recorded" : "All"}
          </Link>
        ))}
      </PageHeader>
      <div className="mb-3 flex gap-2 text-sm">
        <Link className="underline" href={link(status)}>Both</Link>
        <Link className="underline" href={link(status, "issued")}>Issued by us</Link>
        <Link className="underline" href={link(status, "received")}>Received from customers</Link>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground" data-testid="no-certificates">No certificates here.</p>
      ) : (
        <ul className="grid gap-3">
          {rows.map((c) => (
            <li key={c.id} className="rounded-lg border bg-card p-4 text-sm" data-testid={`certificate-${c.kind}-${c.target.docNo}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <b>{c.kind === "VDS" ? "VDS" : c.direction === "DEDUCTED_BY_US" ? "TDS" : "AIT"}</b>{" "}
                  {c.direction === "DEDUCTED_BY_US" ? "withheld from" : "withheld by"} <b>{c.party}</b> — {formatAmount(c.amount, company.numberFormat)} {company.homeCurrency}
                  <div className="text-xs text-muted-foreground">
                    {formatISODate(c.date, company.dateFormat)} · {c.direction === "DEDUCTED_BY_US" ? "Bill" : "Invoice"} {c.target.docNo} ·{" "}
                    <Link className="underline" href={`/c/${companyId}/${c.direction === "DEDUCTED_BY_US" ? "purchases" : "sales"}/${c.payment.id}`}>Payment {c.payment.docNo}</Link>
                    {c.category ? ` · ${c.category}` : ""}
                  </div>
                </div>
                <Badge variant={c.status === "COMPLETE" ? "secondary" : "outline"}>
                  {c.status === "COMPLETE" ? `Recorded ${c.certificateNo} (${c.issueDate ? formatISODate(c.issueDate, company.dateFormat) : ""})` : "Outstanding"}
                </Badge>
              </div>
              {canManage ? (
                <div className="mt-3">
                  {c.status === "COMPLETE" ? (
                    <div className="flex items-center gap-3">
                      {c.challanNo ? <span className="text-xs text-muted-foreground">Challan {c.challanNo}{c.challanDate ? ` · ${formatISODate(c.challanDate, company.dateFormat)}` : ""}</span> : null}
                      {c.kind === "VDS" ? (
                        <Link href={`/c/${companyId}/tax/mushak/6-6/${c.id}`} className={buttonVariants({ variant: "outline", size: "xs" })}>
                          View Mushak 6.6
                        </Link>
                      ) : null}
                      <WithdrawCertificateForm companyId={companyId} certificateId={c.id} />
                    </div>
                  ) : (
                    <RecordCertificateForm companyId={companyId} certificateId={c.id} today={today} />
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
