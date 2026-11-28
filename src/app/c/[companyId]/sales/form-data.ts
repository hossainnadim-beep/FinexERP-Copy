import "server-only";
import type { Actor } from "@/lib/rbac";
import { getClosingSettings } from "@/ledger/closing";
import { getPack } from "@/localisation";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";
import { listCustomers, listPaymentTerms } from "@/modules/sales/customers";
import { listItems } from "@/modules/sales/items";
import { loadTaxFormData } from "@/modules/tax/form-data";
import { loadWithholdingFormData } from "@/modules/tax/withholding/form-data";

/** Lists every sales form needs. Inactive records already used by a document are kept selectable. */
export async function loadSalesFormData(actor: Actor, keep: { customerId?: string | null; itemIds?: string[]; accountId?: string | null; taxCodeIds?: string[]; deductions?: boolean } = {}) {
  const [company, customers, items, terms, accounts, closing, tax, withholding] = await Promise.all([
    getCompany(actor),
    listCustomers(actor, { includeInactive: true }),
    listItems(actor, { includeInactive: true }),
    listPaymentTerms(actor),
    listAccounts(actor, { includeInactive: true }),
    getClosingSettings(actor),
    loadTaxFormData(actor, "SALES", keep.taxCodeIds),
    loadWithholdingFormData(actor, !!keep.deductions),
  ]);
  const keepItems = new Set(keep.itemIds ?? []);
  const moneyAccounts = accounts.filter(
    (a) => (a.isActive || a.id === keep.accountId) && (a.accountTypeCode === "BANK" || a.systemRole === "UNDEPOSITED_FUNDS"),
  );
  return {
    company,
    closingDate: closing.closingDate,
    tax,
    withholding,
    paymentMethods: getPack(company.countryPack).paymentMethods,
    customers: customers
      .filter((c) => c.isActive || c.id === keep.customerId)
      .map((c) => ({ id: c.id, name: c.name, termsId: c.termsId, billingAddress: c.billingAddress ?? "", currency: c.currency ?? null })),
    items: items
      .filter((i) => i.isActive || keepItems.has(i.id))
      .map((i) => ({ id: i.id, name: i.name, description: i.description ?? "", salesPrice: i.salesPrice ? i.salesPrice.toFixed() : "" })),
    terms: terms.map((t) => ({ id: t.id, name: t.name, dueDays: t.dueDays })),
    /** Receipts and payments: bank-type accounts and Undeposited Funds. */
    depositAccounts: moneyAccounts.map((a) => ({ id: a.id, label: `${a.code} ${a.name}`, undeposited: a.systemRole === "UNDEPOSITED_FUNDS" })),
    /** Refunds: bank-type accounts only. */
    bankAccounts: moneyAccounts.filter((a) => a.accountTypeCode === "BANK").map((a) => ({ id: a.id, label: `${a.code} ${a.name}` })),
  };
}
