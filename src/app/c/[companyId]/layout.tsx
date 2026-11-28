import Link from "next/link";
import { NavLink } from "@/components/nav-link";
import { Button } from "@/components/ui/button";
import { can, ROLE_LABELS } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listFeatures } from "@/modules/features/service";
import { logoutAction } from "../../(auth)/actions";

export default async function CompanyLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  const { user, actor } = await requireActor(companyId);
  const company = await getCompany(actor);
  const base = `/c/${companyId}`;
  // Tax is optional: the menu appears only once VAT has been switched on for this company.
  const features = await listFeatures(actor);
  const hasTax = features.some((f) => f.code === "VAT" && f.enabledFrom);
  const hasWithholding = features.some((f) => (f.code === "VDS" || f.code === "WITHHOLDING") && f.enabledFrom);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col overflow-y-auto bg-emerald-950 p-3 text-white">
        <div className="px-3 pt-1 pb-4">
          <div className="text-lg font-semibold tracking-tight">FinexERP</div>
          <div className="mt-2 truncate text-sm font-medium" title={company.name} data-testid="current-company">
            {company.name}
          </div>
          <Link href="/companies" className="text-xs text-emerald-200/80 underline-offset-4 hover:underline">
            Switch company
          </Link>
        </div>
        <nav className="grid gap-0.5" aria-label="Main">
          <NavLink href={base} exact>Dashboard</NavLink>
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Sales</div>
          <NavLink href={`${base}/sales`}>Sales transactions</NavLink>
          <NavLink href={`${base}/customers`}>Customers</NavLink>
          <NavLink href={`${base}/items`}>Products &amp; services</NavLink>
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Purchases</div>
          <NavLink href={`${base}/purchases`}>Purchase transactions</NavLink>
          <NavLink href={`${base}/vendors`}>Vendors</NavLink>
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Inventory</div>
          <NavLink href={`${base}/inventory`}>Stock on hand</NavLink>
          <NavLink href={`${base}/inventory/adjustments/new`}>Adjust stock / NRV</NavLink>
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Banking</div>
          <NavLink href={`${base}/banking`} exact>Bank accounts</NavLink>
          <NavLink href={`${base}/banking/deposits/new`}>Make deposit</NavLink>
          <NavLink href={`${base}/banking/transfers/new`}>Transfer</NavLink>
          {can(actor.role, "banking.rules") ? <NavLink href={`${base}/banking/rules`}>Bank rules</NavLink> : null}
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Accounting</div>
          <NavLink href={`${base}/journals`}>Journal entries</NavLink>
          <NavLink href={`${base}/accounts`}>Chart of Accounts</NavLink>
          {can(actor.role, "closing.manage") ? <NavLink href={`${base}/accounting/revaluation`}>FX Revaluation (IAS 21)</NavLink> : null}
          {can(actor.role, "budgets.view") ? <NavLink href={`${base}/budgets`}>Budgets</NavLink> : null}
          {hasTax || hasWithholding ? (
            <>
              <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Tax</div>
              {hasTax ? <NavLink href={`${base}/tax`} exact>Tax codes &amp; rates</NavLink> : null}
              {hasWithholding ? <NavLink href={`${base}/tax/withholding`}>Withholding categories</NavLink> : null}
              {hasWithholding ? <NavLink href={`${base}/tax/certificates`}>Tax certificates</NavLink> : null}
              <NavLink href={`${base}/tax/challans`}>Treasury challans</NavLink>
              <NavLink href={`${base}/tax/settlement`}>VAT period settlement</NavLink>
              <NavLink href={`${base}/tax/mushak`}>Mushak forms &amp; return</NavLink>
            </>
          ) : null}
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Reports</div>
          <NavLink href={`${base}/reports/saved`}>Saved reports</NavLink>
          <NavLink href={`${base}/reports/profit-and-loss`}>Profit and Loss</NavLink>
          <NavLink href={`${base}/reports/budget-vs-actuals`}>Budget vs Actuals</NavLink>
          <NavLink href={`${base}/reports/balance-sheet`}>Balance Sheet</NavLink>
          <NavLink href={`${base}/reports/trial-balance`}>Trial Balance</NavLink>
          <NavLink href={`${base}/reports/general-ledger`}>General Ledger</NavLink>
          <NavLink href={`${base}/reports/journal`}>Journal</NavLink>
          <NavLink href={`${base}/reports/transaction-detail`}>Transaction detail</NavLink>
          <NavLink href={`${base}/reports/sales-by-customer`}>Sales by customer</NavLink>
          <NavLink href={`${base}/reports/sales-by-product`}>Sales by product</NavLink>
          <NavLink href={`${base}/reports/expenses-by-vendor`}>Expenses by vendor</NavLink>
          <NavLink href={`${base}/reports/ar-ageing`}>A/R ageing</NavLink>
          <NavLink href={`${base}/reports/customer-balances`}>Customer balances</NavLink>
          <NavLink href={`${base}/reports/ap-ageing`}>A/P ageing</NavLink>
          <NavLink href={`${base}/reports/vendor-balances`}>Vendor balances</NavLink>
          <NavLink href={`${base}/reports/inventory-valuation`}>Inventory valuation</NavLink>
          <NavLink href={`${base}/reports/currency-exposure`}>Currency exposure</NavLink>
          <NavLink href={`${base}/reports/auditor-pack`}>Auditor pack</NavLink>
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">IFRS statements</div>
          <NavLink href={`${base}/reports/ifrs/financial-position`}>Financial Position</NavLink>
          <NavLink href={`${base}/reports/ifrs/profit-or-loss`}>Profit or Loss and OCI</NavLink>
          <NavLink href={`${base}/reports/ifrs/changes-in-equity`}>Changes in Equity</NavLink>
          <NavLink href={`${base}/reports/ifrs/cash-flows`}>Cash Flows</NavLink>
          <NavLink href={`${base}/reports/ifrs/notes`}>Notes</NavLink>
          <div className="mt-4 px-3 pb-1 text-[0.7rem] font-medium tracking-wider text-emerald-200/60 uppercase">Settings</div>
          <NavLink href={`${base}/settings`} exact>Company</NavLink>
          <NavLink href={`${base}/settings/currencies`}>Currencies &amp; rates</NavLink>
          {can(actor.role, "users.view") ? <NavLink href={`${base}/settings/users`}>Users</NavLink> : null}
          <NavLink href={`${base}/settings/features`}>Tax features</NavLink>
          <NavLink href={`${base}/settings/closing`}>Closing date</NavLink>
          {can(actor.role, "integrity.view") ? <NavLink href={`${base}/settings/data-integrity`}>Data integrity</NavLink> : null}
          {can(actor.role, "audit.view") ? <NavLink href={`${base}/settings/audit-log`}>Audit log</NavLink> : null}
        </nav>
        <div className="mt-auto border-t border-white/10 px-3 pt-3 text-xs text-emerald-100/80">
          <div className="truncate font-medium text-white">{user.name}</div>
          <div data-testid="current-role">{ROLE_LABELS[actor.role]}</div>
          <form action={logoutAction} className="mt-2">
            <Button type="submit" variant="outline" size="xs" className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white">
              Sign out
            </Button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 bg-muted/30 p-6">{children}</main>
    </div>
  );
}
