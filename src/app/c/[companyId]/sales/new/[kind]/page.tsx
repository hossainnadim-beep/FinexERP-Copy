import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCustomerOpenDocuments } from "@/modules/sales/queries";
import { RefundForm } from "../../credit-forms";
import { loadSalesFormData } from "../../form-data";
import { PaymentForm } from "../../payment-form";
import { SalesDocForm, type SalesFormType } from "../../sales-doc-form";

const KINDS: Record<string, { type: SalesFormType | "PAYMENT" | "REFUND"; title: string }> = {
  invoice: { type: "INVOICE", title: "New invoice" },
  "sales-receipt": { type: "SALES_RECEIPT", title: "New sales receipt" },
  "credit-note": { type: "CREDIT_NOTE", title: "New credit note" },
  estimate: { type: "ESTIMATE", title: "New estimate" },
  payment: { type: "PAYMENT", title: "Receive payment" },
  refund: { type: "REFUND", title: "Refund a customer credit" },
};

export const metadata = { title: "New sales transaction" };

export default async function NewSalesDocPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; kind: string }>;
  searchParams: Promise<{ customer?: string; invoice?: string }>;
}) {
  const { companyId, kind } = await params;
  const sp = await searchParams;
  const k = KINDS[kind];
  if (!k) notFound();
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.manage");
  const data = await loadSalesFormData(actor);
  const customerId = data.customers.some((c) => c.id === sp.customer) ? sp.customer! : "";
  const today = todayISO();
  const undeposited = data.depositAccounts.find((a) => a.undeposited)?.id ?? data.depositAccounts[0]?.id ?? "";
  const common = { companyId, closingDate: data.closingDate, numberFormat: data.company.numberFormat, currency: data.company.homeCurrency };

  let body: React.ReactNode;
  if (k.type === "PAYMENT" || k.type === "REFUND") {
    const open = customerId ? await getCustomerOpenDocuments(actor, customerId) : { invoices: [], credits: [] };
    body =
      k.type === "PAYMENT" ? (
        <PaymentForm
          {...common}
          documentId={null}
          dateFormat={data.company.dateFormat}
          initial={{
            customerId, date: today, docNo: "", depositAccountId: undeposited, paymentMethod: "", referenceNo: "", memo: "",
            currency: open.invoices.find((i) => i.id === sp.invoice)?.currency ?? (data.customers.find((c) => c.id === customerId)?.currency ?? data.company.homeCurrency),
            exchangeRate: open.invoices.find((i) => i.id === sp.invoice)?.exchangeRate ?? "1.000000",
            amount: open.invoices.find((i) => i.id === sp.invoice)?.balance ?? "",
            // Coming from an invoice: pay it in full.
            applied: Object.fromEntries(open.invoices.filter((i) => i.id === sp.invoice).map((i) => [i.id, i.balance])),
            deductions: {},
          }}
          withholding={data.withholding}
          customers={data.customers}
          invoices={open.invoices.map((i) => ({ id: i.id, docNo: i.docNo, date: i.date, dueDate: i.dueDate, total: i.total, open: i.balance }))}
          depositAccounts={data.depositAccounts}
          paymentMethods={data.paymentMethods}
          canEdit
          isVoid={false}
        />
      ) : (
        <RefundForm
          {...common}
          documentId={null}
          dateFormat={data.company.dateFormat}
          initial={{ customerId, date: today, docNo: "", depositAccountId: data.bankAccounts[0]?.id ?? "", paymentMethod: "", referenceNo: "", memo: "", credits: {} }}
          customers={data.customers}
          credits={open.credits.map((c) => ({ id: c.id, label: c.label, date: c.date, balance: c.balance }))}
          bankAccounts={data.bankAccounts}
          paymentMethods={data.paymentMethods}
          canEdit
          isVoid={false}
        />
      );
  } else {
    const customer = data.customers.find((c) => c.id === customerId);
    body = (
      <SalesDocForm
        {...common}
        type={k.type}
        documentId={null}
        lists={data}
        canEdit
        initial={{
          customerId, date: today, docNo: "",
          currency: customer?.currency ?? data.company.homeCurrency,
          exchangeRate: "1.000000",
          termsId: k.type === "INVOICE" ? (customer?.termsId ?? "") : "",
          dueDate: k.type === "INVOICE" ? today : "",
          depositAccountId: undeposited, paymentMethod: "", referenceNo: "",
          billingAddress: customer?.billingAddress ?? "", message: "", memo: "", priceMode: "", lines: [],
        }}
      />
    );
  }
  return (
    <>
      <PageHeader title={k.title} description={data.closingDate ? `Books closed up to ${formatISODate(data.closingDate, data.company.dateFormat)}.` : undefined} />
      {data.customers.length === 0 && k.type !== "SALES_RECEIPT" ? (
        <p className="mb-4 max-w-3xl rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">Add a customer first (Sales → Customers).</p>
      ) : null}
      {data.items.length === 0 && k.type !== "PAYMENT" && k.type !== "REFUND" ? (
        <p className="mb-4 max-w-3xl rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">Add a product or service first (Sales → Products &amp; services).</p>
      ) : null}
      {body}
    </>
  );
}
