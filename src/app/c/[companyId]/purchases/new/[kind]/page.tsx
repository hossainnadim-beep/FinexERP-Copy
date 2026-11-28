import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getVendorOpenDocuments } from "@/modules/purchases/queries";
import { BillPaymentForm } from "../../bill-payment-form";
import { loadPurchaseFormData } from "../../form-data";
import { PurchaseDocForm, type PurchaseFormType } from "../../purchase-doc-form";

const KINDS: Record<string, { type: PurchaseFormType | "BILL_PAYMENT"; title: string }> = {
  bill: { type: "BILL", title: "New bill" },
  expense: { type: "EXPENSE", title: "New expense" },
  cheque: { type: "CHEQUE", title: "New cheque" },
  "vendor-credit": { type: "VENDOR_CREDIT", title: "New vendor credit" },
  "pay-bills": { type: "BILL_PAYMENT", title: "Pay bills" },
};

export const metadata = { title: "New purchase transaction" };

export default async function NewPurchaseDocPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; kind: string }>;
  searchParams: Promise<{ vendor?: string; bill?: string }>;
}) {
  const { companyId, kind } = await params;
  const sp = await searchParams;
  const k = KINDS[kind];
  if (!k) notFound();
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "purchases.manage");
  const data = await loadPurchaseFormData(actor);
  const vendorId = data.vendors.some((v) => v.id === sp.vendor) ? sp.vendor! : "";
  const today = todayISO();
  const common = { companyId, closingDate: data.closingDate, numberFormat: data.company.numberFormat, currency: data.company.homeCurrency };

  let body: React.ReactNode;
  if (k.type === "BILL_PAYMENT") {
    const open = vendorId ? await getVendorOpenDocuments(actor, vendorId) : { bills: [], credits: [] };
    body = (
      <BillPaymentForm
        {...common}
        documentId={null}
        dateFormat={data.company.dateFormat}
        initial={{
          vendorId, date: today, docNo: "", paymentAccountId: data.payFromAccounts.find((a) => !a.creditCard)?.id ?? "",
          currency: open.bills.find((b) => b.id === sp.bill)?.currency ?? (data.vendors.find((v) => v.id === vendorId)?.currency ?? data.company.homeCurrency),
          exchangeRate: open.bills.find((b) => b.id === sp.bill)?.exchangeRate ?? "1.000000",
          paymentMethod: "", referenceNo: "", memo: "",
          amount: open.bills.find((b) => b.id === sp.bill)?.balance ?? "",
          // Coming from a bill: pay it in full.
          applied: Object.fromEntries(open.bills.filter((b) => b.id === sp.bill).map((b) => [b.id, b.balance])),
          deductions: { vdsCategoryId: data.vendors.find((v) => v.id === vendorId)?.vdsCategoryId ?? "", tdsCategoryId: data.vendors.find((v) => v.id === vendorId)?.tdsCategoryId ?? "", rows: {} },
        }}
        withholding={data.withholding}
        vendors={data.vendors}
        bills={open.bills.map((b) => ({ id: b.id, docNo: b.docNo, referenceNo: b.referenceNo, date: b.date, dueDate: b.dueDate, total: b.total, open: b.balance }))}
        payFromAccounts={data.payFromAccounts}
        paymentMethods={data.paymentMethods}
        canEdit
        isVoid={false}
      />
    );
  } else {
    const vendor = data.vendors.find((v) => v.id === vendorId);
    body = (
      <PurchaseDocForm
        {...common}
        type={k.type}
        documentId={null}
        lists={data}
        canEdit
        initial={{
          vendorId, date: today, docNo: "",
          currency: vendor?.currency ?? data.company.homeCurrency,
          exchangeRate: "1.000000",
          termsId: k.type === "BILL" ? (vendor?.termsId ?? "") : "",
          dueDate: k.type === "BILL" ? today : "", paymentAccountId: "", paymentMethod: "", referenceNo: "", memo: "", priceMode: "", lines: [],
        }}
      />
    );
  }
  return (
    <>
      <PageHeader title={k.title} description={data.closingDate ? `Books closed up to ${formatISODate(data.closingDate, data.company.dateFormat)}.` : undefined} />
      {data.vendors.length === 0 && k.type !== "EXPENSE" && k.type !== "CHEQUE" ? (
        <p className="mb-4 max-w-3xl rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-900">Add a vendor first (Purchases → Vendors).</p>
      ) : null}
      {body}
    </>
  );
}
