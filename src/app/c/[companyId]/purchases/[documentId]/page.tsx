import Link from "next/link";
import { notFound } from "next/navigation";
import { LedgerEntries } from "@/components/ledger-entries";
import { WithholdingVoucher } from "@/components/withholding-voucher";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getPurchaseDocument, getVendorOpenDocuments } from "@/modules/purchases/queries";
import { ApplyVendorCreditsForm, BillPaymentForm } from "../bill-payment-form";
import { loadPurchaseFormData } from "../form-data";
import { statusLabel } from "../labels";
import { PurchaseDocForm, type PurchaseFormType } from "../purchase-doc-form";

export const metadata = { title: "Purchase transaction" };

const Notice = ({ children }: { children: React.ReactNode }) => (
  <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{children}</p>
);

export default async function PurchaseDocPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; documentId: string }>;
  searchParams: Promise<{ saved?: string; voided?: string }>;
}) {
  const { companyId, documentId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "purchases.view");
  const d = await getPurchaseDocument(actor, documentId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const data = await loadPurchaseFormData(actor, {
    vendorId: d.vendorId,
    accountIds: [...d.lines.map((l) => l.accountId), ...(d.paymentAccountId ? [d.paymentAccountId] : [])],
    taxCodeIds: d.lines.map((l) => l.taxCodeId),
    deductionCategoryIds: d.withheld.rows.length ? d.withheld.rows.map((r) => r.categoryId).filter(Boolean) : undefined,
  });
  const { company } = data;
  const canEdit = can(actor.role, "purchases.manage");
  const isVoid = d.status === "VOID";
  const money = (v: string) => formatAmount(v, company.numberFormat);
  const date = (v: string) => formatISODate(v, company.dateFormat);
  const common = { companyId, closingDate: data.closingDate, numberFormat: company.numberFormat, currency: company.homeCurrency };
  const open = d.vendorId ? await getVendorOpenDocuments(actor, d.vendorId) : { bills: [], credits: [] };
  const base = `/c/${companyId}/purchases`;

  let form: React.ReactNode;
  if (d.type === "BILL_PAYMENT") {
    // Bills this payment can be applied to: its own (with what it already applied added back) and the vendor's other open bills.
    const own = new Map(d.appliedTo.filter((a) => a.type === "BILL").map((a) => [a.documentId, a]));
    const bills = open.bills.map((b) => ({
      id: b.id, docNo: b.docNo, referenceNo: b.referenceNo, date: b.date, dueDate: b.dueDate, total: b.total,
      open: addMoney(b.balance, own.get(b.id)?.amount ?? "0.00"),
    }));
    for (const [id, a] of own) {
      if (!bills.some((b) => b.id === id)) {
        bills.push({ id, docNo: a.label.replace(/^Bill /, ""), referenceNo: null, date: a.docDate, dueDate: null, total: a.amount, open: a.amount });
      }
    }
    form = (
      <BillPaymentForm
        {...common}
        documentId={d.id}
        dateFormat={company.dateFormat}
        initial={{
          vendorId: d.vendorId!, date: d.date, docNo: d.docNo, amount: d.total, paymentAccountId: d.paymentAccountId ?? "",
          currency: d.currency ?? company.homeCurrency,
          exchangeRate: d.exchangeRate ?? "1.000000",
          paymentMethod: d.paymentMethod ?? "", referenceNo: d.referenceNo ?? "", memo: d.memo ?? "",
          applied: Object.fromEntries([...own.entries()].map(([id, a]) => [id, a.amount])),
          deductions: {
            vdsCategoryId: d.withheld.rows.find((r) => r.kind === "VDS")?.categoryId ?? "",
            tdsCategoryId: d.withheld.rows.find((r) => r.kind === "TDS")?.categoryId ?? "",
            rows: Object.fromEntries([...own.keys()].map((id) => [id, {
              vds: d.withheld.rows.find((r) => r.kind === "VDS" && r.targetId === id)?.amount ?? "",
              tds: d.withheld.rows.find((r) => r.kind === "TDS" && r.targetId === id)?.amount ?? "",
            }])),
          },
        }}
        withholding={data.withholding}
        vendors={data.vendors}
        bills={bills}
        payFromAccounts={data.payFromAccounts}
        paymentMethods={data.paymentMethods}
        canEdit={canEdit}
        isVoid={isVoid}
      />
    );
  } else {
    const type = d.type as PurchaseFormType;
    form = (
      <PurchaseDocForm
        {...common}
        type={type}
        documentId={d.id}
        lists={data}
        canEdit={canEdit}
        lockedReason={isVoid ? "void" : null}
        initial={{
          vendorId: d.vendorId ?? "", date: d.date, docNo: d.docNo, dueDate: d.dueDate ?? "", termsId: d.termsId ?? "",
          currency: d.currency ?? company.homeCurrency,
          exchangeRate: d.exchangeRate ?? "1.000000",
          paymentAccountId: d.paymentAccountId ?? "", paymentMethod: d.paymentMethod ?? "", referenceNo: d.referenceNo ?? "", memo: d.memo ?? "", priceMode: d.tax.priceMode ?? "",
          lines: d.lines.map((l) => ({ accountId: l.accountId, description: l.description, amount: l.amount, taxCodeId: l.taxCodeId, rebatable: l.rebatable })),
        }}
      />
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  const applications = [
    ...d.appliedFrom.map((a) => ({ ...a, direction: "Paid by" })),
    ...d.appliedTo.map((a) => ({ ...a, direction: "Applied to" })),
  ];

  return (
    <>
      <PageHeader title={`${d.typeLabel} ${d.docNo}`} description={d.vendorName ?? undefined}>
        <Badge variant={isVoid ? "outline" : "secondary"} data-testid="doc-status">{statusLabel(d, today)}</Badge>
        {d.type === "BILL" && !isVoid ? (
          <span className="text-sm">Balance due <b className="tabular-nums" data-testid="balance-due">{money(d.balance)}</b></span>
        ) : null}
        {(d.type === "BILL_PAYMENT" || d.type === "VENDOR_CREDIT") && !isVoid ? (
          <span className="text-sm">Unapplied <b className="tabular-nums" data-testid="unapplied">{money(d.balance)}</b></span>
        ) : null}
      </PageHeader>
      {flags.saved ? <Notice>Saved and posted to the ledger.</Notice> : null}
      {flags.voided ? <Notice>Voided. A reversing entry was posted.</Notice> : null}

      {form}

      {canEdit && !isVoid && d.type === "BILL" && d.balance !== "0.00" ? (
        <div className="mt-6 grid gap-3">
          <div>
            <Link href={`${base}/new/pay-bills?vendor=${d.vendorId}&bill=${d.id}`} className={buttonVariants({ size: "sm" })}>Pay bill</Link>
          </div>
          {open.credits.length ? (
            <ApplyVendorCreditsForm
              companyId={companyId}
              billId={d.id}
              billBalance={d.balance}
              credits={open.credits.map((c) => ({ id: c.id, label: c.label, date: c.date, balance: c.balance }))}
              closingDate={data.closingDate}
              numberFormat={company.numberFormat}
              dateFormat={company.dateFormat}
            />
          ) : null}
        </div>
      ) : null}

      {applications.length ? (
        <>
          <h2 className="mt-8 mb-2 text-base font-medium">Payments and credits</h2>
          <table className="w-full max-w-3xl rounded-lg border bg-card text-sm" data-testid="applications">
            <tbody>
              {applications.map((a, i) => (
                <tr key={i} className="border-b last:border-0">
                  <td className="px-3 py-1.5">{a.direction} <Link className="underline" href={`${base}/${a.documentId}`}>{a.label}</Link></td>
                  <td className="px-3 py-1.5 text-muted-foreground">applied {date(a.appliedDate)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(a.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <h2 className="mt-8 mb-2 text-base font-medium">Ledger entries</h2>
      <p className="mb-3 max-w-3xl text-sm text-muted-foreground">Every entry posted for this document. Entries are permanent; an edit or void adds a reversing entry.</p>
      {d.type === "BILL_PAYMENT" ? (
        <WithholdingVoucher companyId={companyId} side="PURCHASES" gross={d.total} cash={d.withheld.cash} rows={d.withheld.rows} numberFormat={company.numberFormat} currency={company.homeCurrency} />
      ) : null}
      <LedgerEntries entries={d.entries} numberFormat={company.numberFormat} dateFormat={company.dateFormat} />
    </>
  );
}

/** Add two 2-decimal amount strings exactly. */
function addMoney(a: string, b: string): string {
  const toMinor = (v: string) => {
    const [i, f = ""] = v.split(".");
    return BigInt(i) * BigInt(100) + BigInt((f + "00").slice(0, 2));
  };
  const t = toMinor(a) + toMinor(b);
  const s = t.toString().padStart(3, "0");
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}
