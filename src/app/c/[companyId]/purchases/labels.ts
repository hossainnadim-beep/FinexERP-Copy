/** Labels shared by the purchases screens. */

export const NEW_KINDS: [string, string][] = [
  ["bill", "Bill"],
  ["pay-bills", "Pay bills"],
  ["expense", "Expense"],
  ["cheque", "Cheque"],
  ["vendor-credit", "Vendor credit"],
];

export const FILTERS: [string, string][] = [
  ["", "All"], ["BILL", "Bills"], ["BILL_PAYMENT", "Bill payments"], ["EXPENSE", "Expenses"],
  ["CHEQUE", "Cheques"], ["VENDOR_CREDIT", "Vendor credits"],
];

export function statusLabel(d: { type: string; status: string; balance: string; total: string; dueDate: string | null }, today: string) {
  if (d.status === "VOID") return "Void";
  if (d.type === "BILL") {
    if (d.balance === "0.00") return "Paid";
    if (d.dueDate && d.dueDate < today) return "Overdue";
    return d.balance === d.total ? "Open" : "Partly paid";
  }
  if (d.type === "BILL_PAYMENT" || d.type === "VENDOR_CREDIT") {
    return d.balance === "0.00" ? "Applied" : d.balance === d.total ? "Unapplied" : "Partly applied";
  }
  return d.type === "EXPENSE" || d.type === "CHEQUE" ? "Paid" : "Posted";
}
