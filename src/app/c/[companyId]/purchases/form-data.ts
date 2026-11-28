import "server-only";
import type { Actor } from "@/lib/rbac";
import { getClosingSettings } from "@/ledger/closing";
import { getPack } from "@/localisation";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";
import { listVendorPaymentTerms, listVendors } from "@/modules/purchases/vendors";
import { loadTaxFormData } from "@/modules/tax/form-data";
import { loadWithholdingFormData } from "@/modules/tax/withholding/form-data";

/** Lists every purchase form needs. Inactive records already used by a document are kept selectable. */
export async function loadPurchaseFormData(actor: Actor, keep: { vendorId?: string | null; accountIds?: string[]; taxCodeIds?: string[]; deductionCategoryIds?: string[] } = {}) {
  const [company, vendors, terms, accounts, closing, tax, withholding] = await Promise.all([
    getCompany(actor),
    listVendors(actor, { includeInactive: true }),
    listVendorPaymentTerms(actor),
    listAccounts(actor, { includeInactive: true }),
    getClosingSettings(actor),
    loadTaxFormData(actor, "PURCHASES", keep.taxCodeIds),
    loadWithholdingFormData(actor, !!keep.deductionCategoryIds, keep.deductionCategoryIds),
  ]);
  const keepAccounts = new Set(keep.accountIds ?? []);
  const usable = accounts.filter((a) => a.isActive || keepAccounts.has(a.id));
  return {
    company,
    closingDate: closing.closingDate,
    tax,
    withholding,
    paymentMethods: getPack(company.countryPack).paymentMethods,
    vendors: vendors
      .filter((v) => v.isActive || v.id === keep.vendorId)
      .map((v) => ({ id: v.id, name: v.name, termsId: v.termsId, vdsCategoryId: v.vdsCategoryId ?? "", tdsCategoryId: v.tdsCategoryId ?? "", currency: v.currency ?? null })),
    terms: terms.map((t) => ({ id: t.id, name: t.name, dueDays: t.dueDays })),
    /** Lines may be coded to any account except the AR / AP control accounts. */
    lineAccounts: usable
      .filter((a) => a.accountTypeCode !== "ACCOUNTS_PAYABLE" && a.accountTypeCode !== "ACCOUNTS_RECEIVABLE")
      .map((a) => ({ id: a.id, label: `${a.code} ${a.name}` })),
    /** Bill payments and expenses: bank, cash and credit card accounts. */
    payFromAccounts: usable
      .filter((a) => a.accountTypeCode === "BANK" || a.accountTypeCode === "CREDIT_CARD")
      .map((a) => ({ id: a.id, label: `${a.code} ${a.name}`, creditCard: a.accountTypeCode === "CREDIT_CARD" })),
  };
}
