import "server-only";
import type { Actor } from "@/lib/rbac";
import { getClosingSettings } from "@/ledger/closing";
import { listAccounts } from "@/modules/accounts/service";
import { getCompany } from "@/modules/companies/service";
import { listCustomers } from "@/modules/sales/customers";
import { listVendors } from "@/modules/purchases/vendors";
import { listClasses } from "@/modules/tracking/classes";
import { listLocations } from "@/modules/tracking/locations";

/** Everything the journal form needs besides the journal itself. */
export async function loadJournalFormData(actor: Actor) {
  const [company, accounts, closing, customers, vendors, classes, locations] = await Promise.all([
    getCompany(actor),
    listAccounts(actor),
    getClosingSettings(actor),
    listCustomers(actor).catch(() => []),
    listVendors(actor).catch(() => []),
    listClasses(actor).catch(() => []),
    listLocations(actor).catch(() => []),
  ]);
  return {
    company,
    closingDate: closing.closingDate,
    accounts: accounts.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      typeName: a.accountType.name,
      accountTypeCode: a.accountTypeCode,
    })),
    customers: customers.map((c) => ({ id: c.id, name: c.name })),
    vendors: vendors.map((v) => ({ id: v.id, name: v.name })),
    classes: classes.filter((c) => c.isActive).map((c) => ({ id: c.id, name: c.fullName || c.name })),
    locations: locations.filter((l) => l.isActive).map((l) => ({ id: l.id, name: l.name })),
  };
}
