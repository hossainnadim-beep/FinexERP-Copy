/** Labels shared by the sales screens. */

export const NEW_KINDS: [string, string][] = [
  ["invoice", "Invoice"],
  ["payment", "Receive payment"],
  ["sales-receipt", "Sales receipt"],
  ["credit-note", "Credit note"],
  ["refund", "Refund"],
  ["estimate", "Estimate"],
];

export const FILTERS: [string, string][] = [
  ["", "All"], ["INVOICE", "Invoices"], ["PAYMENT", "Payments"], ["SALES_RECEIPT", "Sales receipts"],
  ["CREDIT_NOTE", "Credit notes"], ["REFUND", "Refunds"], ["ESTIMATE", "Estimates"],
];

export function statusLabel(d: { type: string; status: string; estimateStatus: string | null; balance: string; total: string; dueDate: string | null }, today: string) {
  if (d.status === "VOID") return "Void";
  if (d.type === "ESTIMATE") return { PENDING: "Pending", ACCEPTED: "Accepted", REJECTED: "Rejected", CLOSED: "Converted" }[d.estimateStatus ?? "PENDING"] ?? "";
  if (d.type === "INVOICE") {
    if (d.balance === "0.00") return "Paid";
    if (d.dueDate && d.dueDate < today) return "Overdue";
    return d.balance === d.total ? "Open" : "Partly paid";
  }
  if (d.type === "PAYMENT" || d.type === "CREDIT_NOTE") return d.balance === "0.00" ? "Applied" : d.balance === d.total ? "Unapplied" : "Partly applied";
  return d.type === "SALES_RECEIPT" ? "Paid" : "Posted";
}

