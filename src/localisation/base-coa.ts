import type { TemplateAccount } from "./types";

/**
 * Country-neutral Chart of Accounts for a trading / manufacturing / service
 * company, laid out for IFRS reporting. Country packs extend this list.
 *
 * Code ranges: 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income,
 * 5xxx cost of sales, 6xxx expenses, 7xxx other income, 8xxx other expense.
 * No tax accounts here: those are created only when a tax feature is switched ON.
 */
export const BASE_COA: TemplateAccount[] = [
  // ── Assets ──
  { code: "1000", name: "Cash on Hand", detailType: "CASH_ON_HAND" },
  { code: "1010", name: "Petty Cash", detailType: "CASH_ON_HAND" },
  { code: "1100", name: "Bank – Current Account", detailType: "CURRENT_ACCOUNT" },
  { code: "1190", name: "Undeposited Funds", detailType: "UNDEPOSITED_FUNDS", systemRole: "UNDEPOSITED_FUNDS" },
  { code: "1200", name: "Accounts Receivable", detailType: "ACCOUNTS_RECEIVABLE", systemRole: "ACCOUNTS_RECEIVABLE" },
  { code: "1210", name: "Allowance for Expected Credit Losses", detailType: "ALLOWANCE_FOR_ECL" },
  { code: "1300", name: "Inventory", detailType: "INVENTORY", systemRole: "INVENTORY" },
  { code: "1400", name: "Prepaid Expenses", detailType: "PREPAID_EXPENSES" },
  { code: "1410", name: "Advances and Deposits", detailType: "ADVANCES_AND_DEPOSITS" },
  { code: "1420", name: "Employee Advances", detailType: "EMPLOYEE_ADVANCES" },
  { code: "1500", name: "Land", detailType: "LAND" },
  { code: "1510", name: "Buildings", detailType: "BUILDINGS" },
  { code: "1520", name: "Plant and Machinery", detailType: "PLANT_AND_MACHINERY" },
  { code: "1530", name: "Furniture and Fixtures", detailType: "FURNITURE_AND_FIXTURES" },
  { code: "1540", name: "Office Equipment", detailType: "OFFICE_EQUIPMENT" },
  { code: "1550", name: "Computer Equipment", detailType: "COMPUTER_EQUIPMENT" },
  { code: "1560", name: "Vehicles", detailType: "VEHICLES" },
  { code: "1590", name: "Accumulated Depreciation", detailType: "ACCUMULATED_DEPRECIATION" },
  { code: "1600", name: "Right-of-Use Assets", detailType: "RIGHT_OF_USE_ASSET" },
  { code: "1700", name: "Intangible Assets", detailType: "INTANGIBLE_ASSETS" },
  { code: "1790", name: "Accumulated Amortisation", detailType: "ACCUMULATED_AMORTISATION" },
  { code: "1800", name: "Long-term Investments", detailType: "LONG_TERM_INVESTMENTS" },
  { code: "1850", name: "Security Deposits", detailType: "SECURITY_DEPOSITS" },
  { code: "1900", name: "Deferred Tax Asset", detailType: "DEFERRED_TAX_ASSET" },
  // ── Liabilities ──
  { code: "2000", name: "Accounts Payable", detailType: "ACCOUNTS_PAYABLE", systemRole: "ACCOUNTS_PAYABLE" },
  { code: "2100", name: "Accrued Expenses", detailType: "ACCRUED_LIABILITIES" },
  { code: "2110", name: "Salaries Payable", detailType: "SALARIES_PAYABLE" },
  { code: "2200", name: "Contract Liabilities (Deferred Revenue)", detailType: "CONTRACT_LIABILITIES" },
  { code: "2300", name: "Income Tax Payable", detailType: "CURRENT_TAX_PAYABLE" },
  { code: "2400", name: "Short-term Loans", detailType: "SHORT_TERM_BORROWINGS" },
  { code: "2450", name: "Lease Liability – Current", detailType: "LEASE_LIABILITY_CURRENT" },
  { code: "2500", name: "Provisions", detailType: "PROVISIONS_CURRENT" },
  { code: "2600", name: "Long-term Loans", detailType: "LONG_TERM_BORROWINGS" },
  { code: "2650", name: "Lease Liability – Non-current", detailType: "LEASE_LIABILITY_NON_CURRENT" },
  { code: "2700", name: "Deferred Tax Liability", detailType: "DEFERRED_TAX_LIABILITY" },
  { code: "2800", name: "Loans from Directors and Shareholders", detailType: "SHAREHOLDER_LOANS" },
  // ── Equity ──
  { code: "3000", name: "Share Capital", detailType: "SHARE_CAPITAL" },
  { code: "3100", name: "Retained Earnings", detailType: "RETAINED_EARNINGS", systemRole: "RETAINED_EARNINGS" },
  { code: "3200", name: "Opening Balance Equity", detailType: "OPENING_BALANCE_EQUITY", systemRole: "OPENING_BALANCE_EQUITY" },
  { code: "3300", name: "Dividends Declared", detailType: "DIVIDENDS_DECLARED" },
  { code: "3310", name: "Owner's Drawings", detailType: "OWNERS_DRAWINGS" },
  { code: "3400", name: "Revaluation Reserve", detailType: "REVALUATION_RESERVE" },
  // ── Income ──
  { code: "4000", name: "Sales", detailType: "SALES_OF_GOODS" },
  { code: "4100", name: "Service Revenue", detailType: "SERVICE_REVENUE" },
  { code: "4900", name: "Sales Returns and Allowances", detailType: "SALES_RETURNS_AND_ALLOWANCES" },
  { code: "4910", name: "Sales Discounts", detailType: "SALES_DISCOUNTS" },
  // ── Cost of sales ──
  { code: "5000", name: "Cost of Goods Sold", detailType: "COST_OF_GOODS_SOLD" },
  { code: "5100", name: "Freight and Carriage Inwards", detailType: "FREIGHT_AND_IMPORT_COSTS" },
  { code: "5200", name: "Inventory Write-down", detailType: "INVENTORY_WRITE_DOWN" },
  // ── Expenses ──
  { code: "6000", name: "Salaries and Wages", detailType: "SALARIES_AND_WAGES" },
  { code: "6010", name: "Staff Benefits and Welfare", detailType: "OTHER_EMPLOYEE_BENEFITS" },
  { code: "6100", name: "Rent", detailType: "RENT" },
  { code: "6110", name: "Utilities", detailType: "UTILITIES" },
  { code: "6120", name: "Office Supplies and Stationery", detailType: "OFFICE_EXPENSES" },
  { code: "6130", name: "Repairs and Maintenance", detailType: "REPAIRS_AND_MAINTENANCE" },
  { code: "6140", name: "Telephone and Internet", detailType: "COMMUNICATION" },
  { code: "6150", name: "Travel and Conveyance", detailType: "TRAVEL" },
  { code: "6160", name: "Entertainment", detailType: "ENTERTAINMENT" },
  { code: "6200", name: "Legal and Professional Fees", detailType: "PROFESSIONAL_FEES" },
  { code: "6210", name: "Audit Fees", detailType: "PROFESSIONAL_FEES" },
  { code: "6220", name: "Insurance", detailType: "INSURANCE" },
  { code: "6230", name: "Licences and Renewal Fees", detailType: "TAXES_AND_LICENCES" },
  { code: "6240", name: "Bank Charges", detailType: "BANK_CHARGES" },
  { code: "6300", name: "Depreciation", detailType: "DEPRECIATION_EXPENSE" },
  { code: "6310", name: "Amortisation", detailType: "AMORTISATION_EXPENSE" },
  { code: "6400", name: "Advertising and Promotion", detailType: "ADVERTISING_AND_PROMOTION" },
  { code: "6410", name: "Sales Commission", detailType: "SALES_COMMISSION" },
  { code: "6420", name: "Delivery and Carriage Outwards", detailType: "DELIVERY_AND_FREIGHT_OUT" },
  { code: "6500", name: "Expected Credit Loss Expense", detailType: "EXPECTED_CREDIT_LOSSES" },
  { code: "6900", name: "Miscellaneous Expenses", detailType: "OTHER_OPERATING_EXPENSES" },
  // ── Other income ──
  { code: "7000", name: "Interest Income", detailType: "INTEREST_INCOME" },
  { code: "7100", name: "Other Income", detailType: "OTHER_MISCELLANEOUS_INCOME" },
  { code: "7200", name: "Gain on Disposal of Assets", detailType: "GAIN_ON_DISPOSAL" },
  // ── Other expense ──
  { code: "8000", name: "Interest Expense", detailType: "INTEREST_EXPENSE" },
  { code: "8100", name: "Exchange Gain or Loss", detailType: "EXCHANGE_GAIN_OR_LOSS", systemRole: "FX_GAIN_LOSS" },
  { code: "8200", name: "Rounding Differences", detailType: "ROUNDING_DIFFERENCES", systemRole: "ROUNDING" },
  { code: "8300", name: "Loss on Disposal of Assets", detailType: "LOSS_ON_DISPOSAL" },
  { code: "8900", name: "Income Tax Expense", detailType: "INCOME_TAX_EXPENSE" },
  { code: "8910", name: "Deferred Tax Expense", detailType: "DEFERRED_TAX_EXPENSE" },
];
