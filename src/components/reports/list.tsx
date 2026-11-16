import Link from "next/link";
import { BasisSelect } from "@/components/reports/statement";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DOC_LABEL } from "@/modules/sales/common";

/** Shared parts of the list reports (Journal, Transaction Detail, summaries). */

const PURCHASE_TYPES = ["BILL", "BILL_PAYMENT", "EXPENSE", "CHEQUE", "VENDOR_CREDIT"];

/** Where a source document opens (drill-down to the source document, J4). */
export function documentHref(companyId: string, type: string, id: string): string {
  return type === "JOURNAL" ? `/c/${companyId}/journals/${id}`
    : type === "BANK_DEPOSIT" ? `/c/${companyId}/banking/deposits/${id}`
    : type === "TRANSFER" ? `/c/${companyId}/banking/transfers/${id}`
    : `/c/${companyId}/${PURCHASE_TYPES.includes(type) ? "purchases" : "sales"}/${id}`;
}

export function DocumentLink({ companyId, type, id, docNo }: { companyId: string; type: string; id: string; docNo: string | null }) {
  return (
    <Link href={documentHref(companyId, type, id)} className="underline-offset-4 hover:underline">
      {DOC_LABEL[type] ?? type} {docNo}
    </Link>
  );
}

/** From / To / Accounting method / Run report. Extra fields go in `children`. */
export function PeriodForm({ from, to, basis, children }: { from: string; to: string; basis: "ACCRUAL" | "CASH"; children?: React.ReactNode }) {
  return (
    <form className="flex flex-wrap items-end gap-2" method="get">
      <label className="grid gap-1 text-xs text-muted-foreground">
        From
        <Input type="date" name="from" defaultValue={from} className="h-8 w-40" />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        To
        <Input type="date" name="to" defaultValue={to} className="h-8 w-40" />
      </label>
      {children}
      <BasisSelect basis={basis} />
      <Button type="submit" variant="outline" size="sm">Run report</Button>
    </form>
  );
}
