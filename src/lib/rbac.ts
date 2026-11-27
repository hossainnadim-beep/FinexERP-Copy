import { forbidden } from "./errors";

/**
 * Role-based access control. Roles are per company (a user can be Admin in
 * one client company and View-only in another).
 */
export type Role = "ADMIN" | "ACCOUNTANT" | "STANDARD" | "VIEW_ONLY";

export const ROLES: Role[] = ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"];

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin",
  ACCOUNTANT: "Accountant",
  STANDARD: "Standard",
  VIEW_ONLY: "View only",
};

export type Permission =
  | "company.view"
  | "company.settings.edit"
  | "users.view"
  | "users.manage"
  | "features.manage"
  | "accounts.view"
  | "accounts.manage"
  | "audit.view"
  | "journals.view"
  | "journals.manage"
  | "reports.view"
  | "reports.manage"
  | "reports.export"
  | "closing.manage"
  | "closing.override"
  | "integrity.view"
  | "sales.view"
  | "sales.manage"
  | "purchases.view"
  | "purchases.manage"
  | "banking.view"
  | "banking.manage"
  | "banking.reconcile"
  | "banking.rules"
  | "tax.view"
  | "tax.manage"
  | "budgets.view"
  | "budgets.manage";

const GRANTS: Record<Permission, Role[]> = {
  "company.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  "company.settings.edit": ["ADMIN"],
  "users.view": ["ADMIN", "ACCOUNTANT"],
  "users.manage": ["ADMIN"],
  "features.manage": ["ADMIN"],
  "accounts.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  "accounts.manage": ["ADMIN", "ACCOUNTANT"],
  "audit.view": ["ADMIN", "ACCOUNTANT"],
  "journals.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  "journals.manage": ["ADMIN", "ACCOUNTANT"],
  "reports.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  // Share a saved report with the whole company, or delete one that somebody else shared.
  "reports.manage": ["ADMIN", "ACCOUNTANT"],
  "reports.export": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  // Closing the books, and posting into a closed period, are Admin-only (I2).
  "closing.manage": ["ADMIN"],
  "closing.override": ["ADMIN"],
  "integrity.view": ["ADMIN", "ACCOUNTANT"],
  "sales.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  // Day-to-day sales entry (customers, items, invoices, payments, …)
  "sales.manage": ["ADMIN", "ACCOUNTANT", "STANDARD"],
  "purchases.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  // Day-to-day purchase entry (vendors, bills, bill payments, expenses, …)
  "purchases.manage": ["ADMIN", "ACCOUNTANT", "STANDARD"],
  "banking.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  // Import, match, add from the feed, bank deposits and transfers
  "banking.manage": ["ADMIN", "ACCOUNTANT", "STANDARD"],
  // Reconciling an account and writing bank rules are accountant-level work
  "banking.reconcile": ["ADMIN", "ACCOUNTANT"],
  "banking.rules": ["ADMIN", "ACCOUNTANT"],
  "tax.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  // Tax codes, rates and tax settings are set-up work, as in QBO.
  "tax.manage": ["ADMIN", "ACCOUNTANT"],
  "budgets.view": ["ADMIN", "ACCOUNTANT", "STANDARD", "VIEW_ONLY"],
  "budgets.manage": ["ADMIN", "ACCOUNTANT"],
};

/** Who is acting, in which company, with which role. Built only by `getActor()`. */
export interface Actor {
  userId: string;
  companyId: string;
  role: Role;
}

export function can(role: Role, permission: Permission): boolean {
  return GRANTS[permission].includes(role);
}

export function assertCan(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) throw forbidden();
}
