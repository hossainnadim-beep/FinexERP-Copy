/**
 * Global Chart-of-Accounts reference data (CLAUDE.md D1, D2, J3).
 *
 * This is CONFIGURATION DATA: it is seeded into the database and read from
 * there. Nothing here is posting logic. Each detail type carries the DEFAULT
 * presentation mapping for a new account; the mapping can be changed per account.
 */

export type AccountClass = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
export type CashflowClass = "OPERATING" | "INVESTING" | "FINANCING" | "CASH_EQUIVALENT";

export const ACCOUNT_TYPES: {
  code: string;
  name: string;
  class: AccountClass;
  normalBalance: "DEBIT" | "CREDIT";
}[] = [
  { code: "BANK", name: "Bank", class: "ASSET", normalBalance: "DEBIT" },
  { code: "ACCOUNTS_RECEIVABLE", name: "Accounts Receivable (A/R)", class: "ASSET", normalBalance: "DEBIT" },
  { code: "OTHER_CURRENT_ASSET", name: "Other Current Assets", class: "ASSET", normalBalance: "DEBIT" },
  { code: "FIXED_ASSET", name: "Fixed Assets", class: "ASSET", normalBalance: "DEBIT" },
  { code: "OTHER_ASSET", name: "Other Assets", class: "ASSET", normalBalance: "DEBIT" },
  { code: "ACCOUNTS_PAYABLE", name: "Accounts Payable (A/P)", class: "LIABILITY", normalBalance: "CREDIT" },
  { code: "CREDIT_CARD", name: "Credit Card", class: "LIABILITY", normalBalance: "CREDIT" },
  { code: "OTHER_CURRENT_LIABILITY", name: "Other Current Liabilities", class: "LIABILITY", normalBalance: "CREDIT" },
  { code: "LONG_TERM_LIABILITY", name: "Long-Term Liabilities", class: "LIABILITY", normalBalance: "CREDIT" },
  { code: "EQUITY", name: "Equity", class: "EQUITY", normalBalance: "CREDIT" },
  { code: "INCOME", name: "Income", class: "INCOME", normalBalance: "CREDIT" },
  { code: "COST_OF_GOODS_SOLD", name: "Cost of Goods Sold", class: "EXPENSE", normalBalance: "DEBIT" },
  { code: "EXPENSE", name: "Expenses", class: "EXPENSE", normalBalance: "DEBIT" },
  { code: "OTHER_INCOME", name: "Other Income", class: "INCOME", normalBalance: "CREDIT" },
  { code: "OTHER_EXPENSE", name: "Other Expense", class: "EXPENSE", normalBalance: "DEBIT" },
];

/** IAS 1 line items. SFP = Statement of Financial Position, PL = Profit or Loss. */
export type PlGroup =
  | "REVENUE" | "COST_OF_SALES" | "OTHER_INCOME" | "DISTRIBUTION_COSTS" | "ADMINISTRATIVE_EXPENSES" | "OTHER_EXPENSES"
  | "FINANCE_INCOME" | "FINANCE_COSTS" | "SHARE_OF_ASSOCIATES" | "INCOME_TAX_EXPENSE" | "DISCONTINUED_OPERATIONS";
export type EquityComponent = "SHARE_CAPITAL" | "RETAINED_EARNINGS" | "OTHER_RESERVES";

export interface StatementLineItemSeed {
  code: string;
  statement: "SFP" | "PL" | "OCI";
  label: string;
  /** Profit or loss items: the IAS 1 presentation group that drives the statement layout. */
  plGroup?: PlGroup;
  /** OCI items: may be reclassified to profit or loss later. */
  ociReclassifiable?: boolean;
  /** Equity items: column of the Statement of Changes in Equity. */
  equityComponent?: EquityComponent;
  /** OCI items: the equity line item that accumulates them. */
  closesToLineItemCode?: string;
}

export const STATEMENT_LINE_ITEMS: StatementLineItemSeed[] = [
  // Assets
  { code: "PPE", statement: "SFP", label: "Property, plant and equipment" },
  { code: "ROU_ASSETS", statement: "SFP", label: "Right-of-use assets" },
  { code: "INTANGIBLE_ASSETS", statement: "SFP", label: "Intangible assets" },
  { code: "INVESTMENTS", statement: "SFP", label: "Investments" },
  { code: "DEFERRED_TAX_ASSETS", statement: "SFP", label: "Deferred tax assets" },
  { code: "INVENTORIES", statement: "SFP", label: "Inventories" },
  { code: "TRADE_AND_OTHER_RECEIVABLES", statement: "SFP", label: "Trade and other receivables" },
  { code: "ADVANCES_DEPOSITS_PREPAYMENTS", statement: "SFP", label: "Advances, deposits and prepayments" },
  { code: "CURRENT_TAX_ASSETS", statement: "SFP", label: "Current tax assets" },
  { code: "OTHER_ASSETS", statement: "SFP", label: "Other assets" },
  { code: "CASH_AND_CASH_EQUIVALENTS", statement: "SFP", label: "Cash and cash equivalents" },
  // Equity
  { code: "SHARE_CAPITAL", statement: "SFP", equityComponent: "SHARE_CAPITAL", label: "Share capital" },
  { code: "RETAINED_EARNINGS", statement: "SFP", equityComponent: "RETAINED_EARNINGS", label: "Retained earnings" },
  { code: "OTHER_RESERVES", statement: "SFP", equityComponent: "OTHER_RESERVES", label: "Other reserves" },
  // Liabilities
  { code: "BORROWINGS", statement: "SFP", label: "Borrowings" },
  { code: "LEASE_LIABILITIES", statement: "SFP", label: "Lease liabilities" },
  { code: "EMPLOYEE_BENEFIT_OBLIGATIONS", statement: "SFP", label: "Employee benefit obligations" },
  { code: "DEFERRED_TAX_LIABILITIES", statement: "SFP", label: "Deferred tax liabilities" },
  { code: "PROVISIONS", statement: "SFP", label: "Provisions" },
  { code: "TRADE_AND_OTHER_PAYABLES", statement: "SFP", label: "Trade and other payables" },
  { code: "CONTRACT_LIABILITIES", statement: "SFP", label: "Contract liabilities" },
  { code: "CURRENT_TAX_LIABILITIES", statement: "SFP", label: "Current tax liabilities" },
  { code: "OTHER_LIABILITIES", statement: "SFP", label: "Other liabilities" },
  // Profit or loss (IAS 1 presentation groups)
  { code: "REVENUE", statement: "PL", plGroup: "REVENUE", label: "Revenue" },
  { code: "COST_OF_SALES", statement: "PL", plGroup: "COST_OF_SALES", label: "Cost of sales" },
  { code: "OTHER_INCOME", statement: "PL", plGroup: "OTHER_INCOME", label: "Other income" },
  { code: "DISTRIBUTION_COSTS", statement: "PL", plGroup: "DISTRIBUTION_COSTS", label: "Distribution costs" },
  { code: "ADMINISTRATIVE_EXPENSES", statement: "PL", plGroup: "ADMINISTRATIVE_EXPENSES", label: "Administrative expenses" },
  { code: "OTHER_EXPENSES", statement: "PL", plGroup: "OTHER_EXPENSES", label: "Other expenses" },
  { code: "FINANCE_INCOME", statement: "PL", plGroup: "FINANCE_INCOME", label: "Finance income" },
  { code: "FINANCE_COSTS", statement: "PL", plGroup: "FINANCE_COSTS", label: "Finance costs" },
  { code: "SHARE_OF_ASSOCIATES", statement: "PL", plGroup: "SHARE_OF_ASSOCIATES", label: "Share of profit of associates and joint ventures" },
  { code: "INCOME_TAX_EXPENSE", statement: "PL", plGroup: "INCOME_TAX_EXPENSE", label: "Income tax expense" },
  { code: "DISCONTINUED_OPERATIONS", statement: "PL", plGroup: "DISCONTINUED_OPERATIONS", label: "Profit or loss from discontinued operations" },
  // Other comprehensive income
  { code: "OCI_NOT_RECLASSIFIABLE", statement: "OCI", ociReclassifiable: false, closesToLineItemCode: "OTHER_RESERVES", label: "OCI – items that will not be reclassified to profit or loss" },
  { code: "OCI_RECLASSIFIABLE", statement: "OCI", ociReclassifiable: true, closesToLineItemCode: "OTHER_RESERVES", label: "OCI – items that may be reclassified to profit or loss" },
];

export const EXPENSE_NATURES: { code: string; label: string }[] = [
  { code: "CHANGES_IN_INVENTORIES", label: "Changes in inventories and goods purchased for resale" },
  { code: "RAW_MATERIALS", label: "Raw materials and consumables used" },
  { code: "EMPLOYEE_BENEFITS", label: "Employee benefits expense" },
  { code: "DEPRECIATION", label: "Depreciation" },
  { code: "AMORTISATION", label: "Amortisation" },
  { code: "IMPAIRMENT", label: "Impairment and expected credit losses" },
  { code: "RENT_AND_UTILITIES", label: "Rent and utilities" },
  { code: "TRANSPORT", label: "Transport and freight" },
  { code: "ADVERTISING", label: "Advertising and promotion" },
  { code: "PROFESSIONAL_FEES", label: "Professional fees" },
  { code: "REPAIRS", label: "Repairs and maintenance" },
  { code: "FINANCE_COSTS", label: "Finance costs" },
  { code: "TAX", label: "Income tax" },
  { code: "OTHER", label: "Other expenses" },
];

export interface DetailTypeSeed {
  code: string;
  accountTypeCode: string;
  name: string;
  defaultLineItemCode: string;
  defaultIsCurrent: boolean | null;
  defaultCashflowClass: CashflowClass;
  defaultIsContra: boolean;
  defaultExpenseNatureCode: string | null;
  cashflowTag: CashflowTag;
}

/**
 * Cash flows that IAS 7 wants shown on their own line, and non-cash items the
 * indirect method adds back. Where interest and dividends are presented
 * (operating, investing or financing) is the company's policy setting (G5).
 */
export type CashflowTag = "NONE" | "INTEREST_PAID" | "INTEREST_RECEIVED" | "DIVIDENDS_RECEIVED" | "DIVIDENDS_PAID" | "INCOME_TAX" | "DEPRECIATION_AMORTISATION";

/** Detail type → tag. Every other detail type is "NONE". */
const CASHFLOW_TAGS: Record<string, CashflowTag> = {
  INTEREST_EXPENSE: "INTEREST_PAID",
  INTEREST_INCOME: "INTEREST_RECEIVED",
  DIVIDEND_INCOME: "DIVIDENDS_RECEIVED",
  OWNERS_DRAWINGS: "DIVIDENDS_PAID",
  DIVIDENDS_DECLARED: "DIVIDENDS_PAID",
  DIVIDENDS_PAYABLE: "DIVIDENDS_PAID",
  INCOME_TAX_EXPENSE: "INCOME_TAX",
  DEFERRED_TAX_EXPENSE: "INCOME_TAX",
  CURRENT_TAX_PAYABLE: "INCOME_TAX",
  ADVANCE_INCOME_TAX: "INCOME_TAX",
  DEFERRED_TAX_ASSET: "INCOME_TAX",
  DEFERRED_TAX_LIABILITY: "INCOME_TAX",
  ACCUMULATED_DEPRECIATION: "DEPRECIATION_AMORTISATION",
  ACCUMULATED_AMORTISATION: "DEPRECIATION_AMORTISATION",
};

type Opt = { contra?: boolean; nature?: string };
const C = true; // current
const NC = false; // non-current

function dt(
  accountTypeCode: string,
  code: string,
  name: string,
  lineItem: string,
  isCurrent: boolean | null,
  cashflow: CashflowClass,
  opt: Opt = {},
): DetailTypeSeed {
  return {
    code,
    accountTypeCode,
    name,
    defaultLineItemCode: lineItem,
    defaultIsCurrent: isCurrent,
    defaultCashflowClass: cashflow,
    defaultIsContra: opt.contra ?? false,
    defaultExpenseNatureCode: opt.nature ?? null,
    cashflowTag: CASHFLOW_TAGS[code] ?? "NONE",
  };
}

export const DETAIL_TYPES: DetailTypeSeed[] = [
  // ── Bank ──
  dt("BANK", "CASH_ON_HAND", "Cash on hand", "CASH_AND_CASH_EQUIVALENTS", C, "CASH_EQUIVALENT"),
  dt("BANK", "CURRENT_ACCOUNT", "Current account", "CASH_AND_CASH_EQUIVALENTS", C, "CASH_EQUIVALENT"),
  dt("BANK", "SAVINGS_ACCOUNT", "Savings account", "CASH_AND_CASH_EQUIVALENTS", C, "CASH_EQUIVALENT"),
  dt("BANK", "MOBILE_FINANCIAL_SERVICE", "Mobile financial service wallet", "CASH_AND_CASH_EQUIVALENTS", C, "CASH_EQUIVALENT"),
  dt("BANK", "SHORT_TERM_DEPOSIT", "Short-term deposit (cash equivalent)", "CASH_AND_CASH_EQUIVALENTS", C, "CASH_EQUIVALENT"),
  // ── Accounts receivable ──
  dt("ACCOUNTS_RECEIVABLE", "ACCOUNTS_RECEIVABLE", "Accounts Receivable (A/R)", "TRADE_AND_OTHER_RECEIVABLES", C, "OPERATING"),
  // ── Other current assets ──
  dt("OTHER_CURRENT_ASSET", "UNDEPOSITED_FUNDS", "Undeposited funds", "CASH_AND_CASH_EQUIVALENTS", C, "CASH_EQUIVALENT"),
  dt("OTHER_CURRENT_ASSET", "ALLOWANCE_FOR_ECL", "Allowance for expected credit losses", "TRADE_AND_OTHER_RECEIVABLES", C, "OPERATING", { contra: true }),
  dt("OTHER_CURRENT_ASSET", "INVENTORY", "Inventory", "INVENTORIES", C, "OPERATING"),
  dt("OTHER_CURRENT_ASSET", "PREPAID_EXPENSES", "Prepaid expenses", "ADVANCES_DEPOSITS_PREPAYMENTS", C, "OPERATING"),
  dt("OTHER_CURRENT_ASSET", "ADVANCES_AND_DEPOSITS", "Advances and deposits", "ADVANCES_DEPOSITS_PREPAYMENTS", C, "OPERATING"),
  dt("OTHER_CURRENT_ASSET", "EMPLOYEE_ADVANCES", "Employee advances", "ADVANCES_DEPOSITS_PREPAYMENTS", C, "OPERATING"),
  dt("OTHER_CURRENT_ASSET", "OTHER_RECEIVABLES", "Other receivables", "TRADE_AND_OTHER_RECEIVABLES", C, "OPERATING"),
  dt("OTHER_CURRENT_ASSET", "INDIRECT_TAX_RECEIVABLE", "Indirect tax receivable", "TRADE_AND_OTHER_RECEIVABLES", C, "OPERATING"),
  dt("OTHER_CURRENT_ASSET", "ADVANCE_INCOME_TAX", "Advance income tax", "CURRENT_TAX_ASSETS", C, "OPERATING"),
  dt("OTHER_CURRENT_ASSET", "SHORT_TERM_INVESTMENTS", "Short-term investments", "INVESTMENTS", C, "INVESTING"),
  dt("OTHER_CURRENT_ASSET", "OTHER_CURRENT_ASSETS", "Other current assets", "OTHER_ASSETS", C, "OPERATING"),
  // ── Fixed assets ──
  dt("FIXED_ASSET", "LAND", "Land", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "BUILDINGS", "Buildings", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "PLANT_AND_MACHINERY", "Plant and machinery", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "FURNITURE_AND_FIXTURES", "Furniture and fixtures", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "OFFICE_EQUIPMENT", "Office equipment", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "COMPUTER_EQUIPMENT", "Computer equipment", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "VEHICLES", "Vehicles", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "CAPITAL_WORK_IN_PROGRESS", "Capital work in progress", "PPE", NC, "INVESTING"),
  dt("FIXED_ASSET", "ACCUMULATED_DEPRECIATION", "Accumulated depreciation", "PPE", NC, "INVESTING", { contra: true }),
  dt("FIXED_ASSET", "RIGHT_OF_USE_ASSET", "Right-of-use asset", "ROU_ASSETS", NC, "INVESTING"),
  // ── Other assets ──
  dt("OTHER_ASSET", "INTANGIBLE_ASSETS", "Intangible assets", "INTANGIBLE_ASSETS", NC, "INVESTING"),
  dt("OTHER_ASSET", "GOODWILL", "Goodwill", "INTANGIBLE_ASSETS", NC, "INVESTING"),
  dt("OTHER_ASSET", "ACCUMULATED_AMORTISATION", "Accumulated amortisation", "INTANGIBLE_ASSETS", NC, "INVESTING", { contra: true }),
  dt("OTHER_ASSET", "LONG_TERM_INVESTMENTS", "Long-term investments", "INVESTMENTS", NC, "INVESTING"),
  dt("OTHER_ASSET", "INVESTMENT_IN_ASSOCIATES", "Investments in associates and joint ventures", "INVESTMENTS", NC, "INVESTING"),
  dt("OTHER_ASSET", "SECURITY_DEPOSITS", "Security deposits", "ADVANCES_DEPOSITS_PREPAYMENTS", NC, "OPERATING"),
  dt("OTHER_ASSET", "DEFERRED_TAX_ASSET", "Deferred tax asset", "DEFERRED_TAX_ASSETS", NC, "OPERATING"),
  dt("OTHER_ASSET", "OTHER_NON_CURRENT_ASSETS", "Other non-current assets", "OTHER_ASSETS", NC, "OPERATING"),
  // ── Accounts payable / credit card ──
  dt("ACCOUNTS_PAYABLE", "ACCOUNTS_PAYABLE", "Accounts Payable (A/P)", "TRADE_AND_OTHER_PAYABLES", C, "OPERATING"),
  dt("CREDIT_CARD", "CREDIT_CARD", "Credit card", "TRADE_AND_OTHER_PAYABLES", C, "OPERATING"),
  // ── Other current liabilities ──
  dt("OTHER_CURRENT_LIABILITY", "ACCRUED_LIABILITIES", "Accrued liabilities", "TRADE_AND_OTHER_PAYABLES", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "CONTRACT_LIABILITIES", "Contract liabilities (deferred revenue)", "CONTRACT_LIABILITIES", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "SALARIES_PAYABLE", "Salaries and wages payable", "EMPLOYEE_BENEFIT_OBLIGATIONS", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "PAYROLL_DEDUCTIONS_PAYABLE", "Payroll deductions payable", "TRADE_AND_OTHER_PAYABLES", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "EMPLOYEE_BENEFITS_PAYABLE", "Employee benefits payable", "EMPLOYEE_BENEFIT_OBLIGATIONS", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "INDIRECT_TAX_PAYABLE", "Indirect tax payable", "TRADE_AND_OTHER_PAYABLES", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "WITHHOLDING_TAX_PAYABLE", "Withholding tax payable", "TRADE_AND_OTHER_PAYABLES", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "CURRENT_TAX_PAYABLE", "Income tax payable", "CURRENT_TAX_LIABILITIES", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "SHORT_TERM_BORROWINGS", "Short-term borrowings", "BORROWINGS", C, "FINANCING"),
  dt("OTHER_CURRENT_LIABILITY", "BANK_OVERDRAFT", "Bank overdraft", "BORROWINGS", C, "FINANCING"),
  dt("OTHER_CURRENT_LIABILITY", "LEASE_LIABILITY_CURRENT", "Lease liability – current", "LEASE_LIABILITIES", C, "FINANCING"),
  dt("OTHER_CURRENT_LIABILITY", "PROVISIONS_CURRENT", "Provisions – current", "PROVISIONS", C, "OPERATING"),
  dt("OTHER_CURRENT_LIABILITY", "DIVIDENDS_PAYABLE", "Dividends payable", "TRADE_AND_OTHER_PAYABLES", C, "FINANCING"),
  dt("OTHER_CURRENT_LIABILITY", "OTHER_CURRENT_LIABILITIES", "Other current liabilities", "OTHER_LIABILITIES", C, "OPERATING"),
  // ── Long-term liabilities ──
  dt("LONG_TERM_LIABILITY", "LONG_TERM_BORROWINGS", "Long-term borrowings", "BORROWINGS", NC, "FINANCING"),
  dt("LONG_TERM_LIABILITY", "SHAREHOLDER_LOANS", "Loans from directors and shareholders", "BORROWINGS", NC, "FINANCING"),
  dt("LONG_TERM_LIABILITY", "LEASE_LIABILITY_NON_CURRENT", "Lease liability – non-current", "LEASE_LIABILITIES", NC, "FINANCING"),
  dt("LONG_TERM_LIABILITY", "DEFERRED_TAX_LIABILITY", "Deferred tax liability", "DEFERRED_TAX_LIABILITIES", NC, "OPERATING"),
  dt("LONG_TERM_LIABILITY", "DEFINED_BENEFIT_OBLIGATION", "Defined benefit obligation", "EMPLOYEE_BENEFIT_OBLIGATIONS", NC, "OPERATING"),
  dt("LONG_TERM_LIABILITY", "PROVISIONS_NON_CURRENT", "Provisions – non-current", "PROVISIONS", NC, "OPERATING"),
  dt("LONG_TERM_LIABILITY", "OTHER_NON_CURRENT_LIABILITIES", "Other non-current liabilities", "OTHER_LIABILITIES", NC, "OPERATING"),
  // ── Equity ──
  dt("EQUITY", "SHARE_CAPITAL", "Share capital", "SHARE_CAPITAL", null, "FINANCING"),
  dt("EQUITY", "OWNERS_CAPITAL", "Owner's / partners' capital", "SHARE_CAPITAL", null, "FINANCING"),
  dt("EQUITY", "SHARE_PREMIUM", "Share premium", "OTHER_RESERVES", null, "FINANCING"),
  dt("EQUITY", "RETAINED_EARNINGS", "Retained earnings", "RETAINED_EARNINGS", null, "OPERATING"),
  dt("EQUITY", "OPENING_BALANCE_EQUITY", "Opening balance equity", "OTHER_RESERVES", null, "OPERATING"),
  dt("EQUITY", "OWNERS_DRAWINGS", "Owner's drawings", "RETAINED_EARNINGS", null, "FINANCING", { contra: true }),
  dt("EQUITY", "DIVIDENDS_DECLARED", "Dividends declared", "RETAINED_EARNINGS", null, "FINANCING", { contra: true }),
  dt("EQUITY", "REVALUATION_RESERVE", "Revaluation reserve", "OTHER_RESERVES", null, "OPERATING"),
  dt("EQUITY", "OTHER_RESERVES", "Other reserves", "OTHER_RESERVES", null, "OPERATING"),
  // ── Income ──
  dt("INCOME", "SALES_OF_GOODS", "Sales of goods", "REVENUE", null, "OPERATING"),
  dt("INCOME", "SERVICE_REVENUE", "Service revenue", "REVENUE", null, "OPERATING"),
  dt("INCOME", "OTHER_PRIMARY_INCOME", "Other primary income", "REVENUE", null, "OPERATING"),
  dt("INCOME", "SALES_RETURNS_AND_ALLOWANCES", "Sales returns and allowances", "REVENUE", null, "OPERATING", { contra: true }),
  dt("INCOME", "SALES_DISCOUNTS", "Sales discounts", "REVENUE", null, "OPERATING", { contra: true }),
  // ── Cost of goods sold ──
  dt("COST_OF_GOODS_SOLD", "COST_OF_GOODS_SOLD", "Cost of goods sold", "COST_OF_SALES", null, "OPERATING", { nature: "CHANGES_IN_INVENTORIES" }),
  dt("COST_OF_GOODS_SOLD", "RAW_MATERIALS_CONSUMED", "Raw materials consumed", "COST_OF_SALES", null, "OPERATING", { nature: "RAW_MATERIALS" }),
  dt("COST_OF_GOODS_SOLD", "DIRECT_LABOUR", "Direct labour", "COST_OF_SALES", null, "OPERATING", { nature: "EMPLOYEE_BENEFITS" }),
  dt("COST_OF_GOODS_SOLD", "PRODUCTION_OVERHEAD", "Production overhead", "COST_OF_SALES", null, "OPERATING", { nature: "OTHER" }),
  dt("COST_OF_GOODS_SOLD", "FREIGHT_AND_IMPORT_COSTS", "Freight and import costs", "COST_OF_SALES", null, "OPERATING", { nature: "TRANSPORT" }),
  dt("COST_OF_GOODS_SOLD", "INVENTORY_WRITE_DOWN", "Inventory write-down to net realisable value", "COST_OF_SALES", null, "OPERATING", { nature: "IMPAIRMENT" }),
  // ── Expenses ──
  dt("EXPENSE", "SALARIES_AND_WAGES", "Salaries and wages", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "EMPLOYEE_BENEFITS" }),
  dt("EXPENSE", "OTHER_EMPLOYEE_BENEFITS", "Other employee benefits", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "EMPLOYEE_BENEFITS" }),
  dt("EXPENSE", "RENT", "Rent", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "RENT_AND_UTILITIES" }),
  dt("EXPENSE", "UTILITIES", "Utilities", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "RENT_AND_UTILITIES" }),
  dt("EXPENSE", "OFFICE_EXPENSES", "Office and general expenses", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "REPAIRS_AND_MAINTENANCE", "Repairs and maintenance", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "REPAIRS" }),
  dt("EXPENSE", "COMMUNICATION", "Telephone and internet", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "TRAVEL", "Travel and conveyance", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "TRANSPORT" }),
  dt("EXPENSE", "ENTERTAINMENT", "Entertainment", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "PROFESSIONAL_FEES", "Legal and professional fees", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "PROFESSIONAL_FEES" }),
  dt("EXPENSE", "INSURANCE", "Insurance", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "TAXES_AND_LICENCES", "Rates, taxes and licences", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "BANK_CHARGES", "Bank charges", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "DEPRECIATION_EXPENSE", "Depreciation", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "DEPRECIATION" }),
  dt("EXPENSE", "AMORTISATION_EXPENSE", "Amortisation", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "AMORTISATION" }),
  dt("EXPENSE", "ADVERTISING_AND_PROMOTION", "Advertising and promotion", "DISTRIBUTION_COSTS", null, "OPERATING", { nature: "ADVERTISING" }),
  dt("EXPENSE", "SALES_COMMISSION", "Sales commission", "DISTRIBUTION_COSTS", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "DELIVERY_AND_FREIGHT_OUT", "Delivery and carriage outwards", "DISTRIBUTION_COSTS", null, "OPERATING", { nature: "TRANSPORT" }),
  dt("EXPENSE", "EXPECTED_CREDIT_LOSSES", "Expected credit losses", "OTHER_EXPENSES", null, "OPERATING", { nature: "IMPAIRMENT" }),
  dt("EXPENSE", "NON_RECOVERABLE_INDIRECT_TAX", "Non-recoverable indirect tax", "ADMINISTRATIVE_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("EXPENSE", "OTHER_OPERATING_EXPENSES", "Other operating expenses", "OTHER_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  // ── Other income ──
  dt("OTHER_INCOME", "INTEREST_INCOME", "Interest income", "FINANCE_INCOME", null, "INVESTING"),
  dt("OTHER_INCOME", "DIVIDEND_INCOME", "Dividend income", "FINANCE_INCOME", null, "INVESTING"),
  dt("OTHER_INCOME", "GAIN_ON_DISPOSAL", "Gain on disposal of assets", "OTHER_INCOME", null, "INVESTING"),
  dt("OTHER_INCOME", "SHARE_OF_PROFIT_OF_ASSOCIATES", "Share of profit of associates and joint ventures", "SHARE_OF_ASSOCIATES", null, "OPERATING"),
  dt("OTHER_INCOME", "OTHER_MISCELLANEOUS_INCOME", "Other miscellaneous income", "OTHER_INCOME", null, "OPERATING"),
  dt("OTHER_INCOME", "OCI_NOT_RECLASSIFIABLE", "Other comprehensive income – not reclassifiable", "OCI_NOT_RECLASSIFIABLE", null, "OPERATING"),
  dt("OTHER_INCOME", "OCI_RECLASSIFIABLE", "Other comprehensive income – reclassifiable", "OCI_RECLASSIFIABLE", null, "OPERATING"),
  // ── Other expense ──
  dt("OTHER_EXPENSE", "INTEREST_EXPENSE", "Interest expense", "FINANCE_COSTS", null, "OPERATING", { nature: "FINANCE_COSTS" }),
  dt("OTHER_EXPENSE", "EXCHANGE_GAIN_OR_LOSS", "Exchange gain or loss", "OTHER_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("OTHER_EXPENSE", "ROUNDING_DIFFERENCES", "Rounding differences", "OTHER_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
  dt("OTHER_EXPENSE", "LOSS_ON_DISPOSAL", "Loss on disposal of assets", "OTHER_EXPENSES", null, "INVESTING", { nature: "OTHER" }),
  dt("OTHER_EXPENSE", "STATUTORY_PROFIT_SHARING", "Statutory employee profit sharing", "OTHER_EXPENSES", null, "OPERATING", { nature: "EMPLOYEE_BENEFITS" }),
  dt("OTHER_EXPENSE", "INCOME_TAX_EXPENSE", "Current income tax expense", "INCOME_TAX_EXPENSE", null, "OPERATING", { nature: "TAX" }),
  dt("OTHER_EXPENSE", "DEFERRED_TAX_EXPENSE", "Deferred tax expense", "INCOME_TAX_EXPENSE", null, "OPERATING", { nature: "TAX" }),
  dt("OTHER_EXPENSE", "DISCONTINUED_OPERATIONS", "Discontinued operations", "DISCONTINUED_OPERATIONS", null, "OPERATING", { nature: "OTHER" }),
  dt("OTHER_EXPENSE", "OTHER_MISCELLANEOUS_EXPENSE", "Other miscellaneous expense", "OTHER_EXPENSES", null, "OPERATING", { nature: "OTHER" }),
];

/**
 * System accounts every company must have (CLAUDE.md D3). They are created
 * automatically from the company's template and can never be deleted.
 */
export const REQUIRED_SYSTEM_ROLES = [
  "ACCOUNTS_RECEIVABLE",
  "ACCOUNTS_PAYABLE",
  "INVENTORY",
  "RETAINED_EARNINGS",
  "OPENING_BALANCE_EQUITY",
  "UNDEPOSITED_FUNDS",
  "FX_GAIN_LOSS",
  "ROUNDING",
] as const;
