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
import { getCustomerOpenDocuments, getSalesDocument } from "@/modules/sales/queries";
import { ApplyCreditsForm, RefundForm } from "../credit-forms";
import { loadSalesFormData } from "../form-data";
import { statusLabel } from "../labels";
import { PaymentForm } from "../payment-form";
import { SalesDocForm } from "../sales-doc-form";
import { EstimateActions } from "./estimate-actions";

export const metadata = { title: "Sales transaction" };

const Notice = ({ children }: { children: React.ReactNode }) => (
  <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{children}</p>
);

export default async function SalesDocPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; documentId: string }>;
  searchParams: Promise<{ saved?: string; voided?: string; converted?: string }>;
}) {
  const { companyId, documentId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.view");
  const d = await getSalesDocument(actor, documentId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const data = await loadSalesFormData(actor, { customerId: d.customerId, itemIds: d.lines.map((l) => l.itemId), accountId: d.depositAccountId, taxCodeIds: d.lines.map((l) => l.taxCodeId), deductions: d.withheld.rows.length > 0 });
  const { company } = data;
  const canEdit = can(actor.role, "sales.manage");
  const isVoid = d.status === "VOID";
  const money = (v: string) => formatAmount(v, company.numberFormat);
  const date = (v: string) => formatISODate(v, company.dateFormat);
  const common = { companyId, closingDate: data.closingDate, numberFormat: company.numberFormat, currency: company.homeCurrency };
  const open = d.customerId ? await getCustomerOpenDocuments(actor, d.customerId) : { invoices: [], credits: [] };
  const base = `/c/${companyId}/sales`;

  let form: React.ReactNode;
  if (d.type === "PAYMENT") {
    // Invoices this payment can be applied to: its own (with what it already applied added back) and the customer's other open invoices.
    const own = new Map(d.appliedTo.filter((a) => a.type === "INVOICE").map((a) => [a.documentId, a]));
    const invoices = open.invoices.map((i) => ({
      id: i.id, docNo: i.docNo, date: i.date, dueDate: i.dueDate, total: i.total,
      open: addMoney(i.balance, own.get(i.id)?.amount ?? "0.00"),
    }));
    for (const [id, a] of own) {
      if (!invoices.some((i) => i.id === id)) {
        invoices.push({ id, docNo: a.label.replace(/^Invoice /, ""), date: a.docDate, dueDate: null, total: a.amount, open: a.amount });
      }
    }
    form = (
      <PaymentForm
        {...common}
        documentId={d.id}
        dateFormat={company.dateFormat}
        initial={{
          customerId: d.customerId!, date: d.date, docNo: d.docNo, amount: d.total, depositAccountId: d.depositAccountId ?? "",
          currency: d.currency ?? company.homeCurrency,
          exchangeRate: d.exchangeRate ?? "1.000000",
          paymentMethod: d.paymentMethod ?? "", referenceNo: d.referenceNo ?? "", memo: d.memo ?? "",
          applied: Object.fromEntries([...own.entries()].map(([id, a]) => [id, a.amount])),
          deductions: Object.fromEntries([...own.keys()].map((id) => [id, {
            vds: d.withheld.rows.find((r) => r.kind === "VDS" && r.targetId === id)?.amount ?? "",
            tds: d.withheld.rows.find((r) => r.kind === "TDS" && r.targetId === id)?.amount ?? "",
          }])),
        }}
        withholding={data.withholding}
        customers={data.customers}
        invoices={invoices}
        depositAccounts={data.depositAccounts}
        paymentMethods={data.paymentMethods}
        canEdit={canEdit}
        isVoid={isVoid}
      />
    );
  } else if (d.type === "REFUND") {
    form = (
      <RefundForm
        {...common}
        documentId={d.id}
        dateFormat={company.dateFormat}
        initial={{
          customerId: d.customerId!, date: d.date, docNo: d.docNo, depositAccountId: d.depositAccountId ?? "",
          paymentMethod: d.paymentMethod ?? "", referenceNo: d.referenceNo ?? "", memo: d.memo ?? "",
          credits: Object.fromEntries(d.appliedFrom.map((a) => [a.documentId, a.amount])),
        }}
        customers={data.customers}
        credits={d.appliedFrom.map((a) => ({ id: a.documentId, label: a.label, date: a.docDate, balance: a.amount }))}
        bankAccounts={data.bankAccounts}
        paymentMethods={data.paymentMethods}
        canEdit={canEdit}
        isVoid={isVoid}
      />
    );
  } else {
    const type = d.type as "INVOICE" | "SALES_RECEIPT" | "CREDIT_NOTE" | "ESTIMATE";
    form = (
      <SalesDocForm
        {...common}
        type={type}
        documentId={d.id}
        lists={data}
        canEdit={canEdit}
        lockedReason={isVoid ? "void" : d.estimateStatus === "CLOSED" ? "converted" : null}
        initial={{
          customerId: d.customerId ?? "", date: d.date, docNo: d.docNo, dueDate: d.dueDate ?? "", termsId: d.termsId ?? "",
          currency: d.currency ?? company.homeCurrency,
          exchangeRate: d.exchangeRate ?? "1.000000",
          depositAccountId: d.depositAccountId ?? "", paymentMethod: d.paymentMethod ?? "", referenceNo: d.referenceNo ?? "",
          billingAddress: d.billingAddress ?? "", message: d.message ?? "", memo: d.memo ?? "", priceMode: d.tax.priceMode ?? "",
          lines: d.lines.map((l) => ({ itemId: l.itemId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, taxCodeId: l.taxCodeId })),
        }}
      />
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  const applications = [
    ...d.appliedFrom.map((a) => ({ ...a, direction: d.type === "REFUND" ? "Refund of" : "Paid by" })),
    ...d.appliedTo.map((a) => ({ ...a, direction: "Applied to" })),
  ];

  return (
    <>
      <PageHeader title={`${d.typeLabel} ${d.docNo}`} description={d.customerName ?? undefined}>
        <Badge variant={isVoid ? "outline" : "secondary"} data-testid="doc-status">{statusLabel(d, today)}</Badge>
        {d.type === "INVOICE" && !isVoid ? (
          <>
            <span className="text-sm">Balance due <b className="tabular-nums" data-testid="balance-due">{money(d.balance)}</b></span>
            <Link href={`/c/${companyId}/tax/mushak/6-3/${d.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Mushak 6.3
            </Link>
          </>
        ) : null}
        {(d.type === "PAYMENT" || d.type === "CREDIT_NOTE") && !isVoid ? (
          <span className="text-sm">Unapplied <b className="tabular-nums" data-testid="unapplied">{money(d.balance)}</b></span>
        ) : null}
      </PageHeader>
      {flags.saved ? <Notice>{d.type === "ESTIMATE" ? "Estimate saved. Estimates do not post to the ledger." : "Saved and posted to the ledger."}</Notice> : null}
      {flags.voided ? <Notice>Voided. A reversing entry was posted.</Notice> : null}
      {flags.converted ? <Notice>Invoice created from the estimate.</Notice> : null}
      {d.convertedFrom ? (
        <p className="mb-3 text-sm">Created from <Link className="underline" href={`${base}/${d.convertedFrom.id}`}>estimate {d.convertedFrom.docNo}</Link>.</p>
      ) : null}
      {d.convertedTo.length ? (
        <p className="mb-3 text-sm">Converted to {d.convertedTo.map((c) => <Link key={c.id} className="underline" href={`${base}/${c.id}`}>invoice {c.docNo}</Link>)}.</p>
      ) : null}

      {form}

      {canEdit && !isVoid && d.type === "INVOICE" && d.balance !== "0.00" ? (
        <div className="mt-6 grid gap-3">
          <div>
            <Link href={`${base}/new/payment?customer=${d.customerId}&invoice=${d.id}`} className={buttonVariants({ size: "sm" })}>Receive payment</Link>
          </div>
          {open.credits.length ? (
            <ApplyCreditsForm
              companyId={companyId}
              invoiceId={d.id}
              invoiceBalance={d.balance}
              credits={open.credits.map((c) => ({ id: c.id, label: c.label, date: c.date, balance: c.balance }))}
              closingDate={data.closingDate}
              numberFormat={company.numberFormat}
              dateFormat={company.dateFormat}
            />
          ) : null}
        </div>
      ) : null}
      {canEdit && !isVoid && (d.type === "CREDIT_NOTE" || d.type === "PAYMENT") && d.balance !== "0.00" ? (
        <div className="mt-6">
          <Link href={`${base}/new/refund?customer=${d.customerId}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Refund this credit</Link>
        </div>
      ) : null}
      {canEdit && d.type === "ESTIMATE" && d.estimateStatus !== "CLOSED" ? (
        <div className="mt-6"><EstimateActions companyId={companyId} estimateId={d.id} status={d.estimateStatus ?? "PENDING"} /></div>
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

      {d.type === "PAYMENT" ? (
        <WithholdingVoucher companyId={companyId} side="SALES" gross={d.total} cash={d.withheld.cash} rows={d.withheld.rows} numberFormat={company.numberFormat} currency={company.homeCurrency} />
      ) : null}

      <h2 className="mt-8 mb-2 text-base font-medium">Ledger entries</h2>
      <p className="mb-3 max-w-3xl text-sm text-muted-foreground">Every entry posted for this document. Entries are permanent; an edit or void adds a reversing entry.</p>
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
