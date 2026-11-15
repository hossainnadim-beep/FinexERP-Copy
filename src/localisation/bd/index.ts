import { BASE_COA } from "../base-coa";
import type { LocalisationPack, TemplateAccount } from "../types";

/**
 * Bangladesh localisation pack (CLAUDE.md section L).
 * Tax features are OPTIONAL and OFF by default; their accounts are created
 * only when the company switches the feature ON (L0.4).
 * No rates live here: rates are effective-dated configuration data (Phase 6).
 */

const BD_EXTRA_ACCOUNTS: TemplateAccount[] = [
  // Mobile financial services as bank-type accounts (L1)
  { code: "1110", name: "bKash", detailType: "MOBILE_FINANCIAL_SERVICE" },
  { code: "1120", name: "Nagad", detailType: "MOBILE_FINANCIAL_SERVICE" },
  { code: "1130", name: "Rocket", detailType: "MOBILE_FINANCIAL_SERVICE" },
  // Import costing (L6)
  { code: "1430", name: "LC Margin", detailType: "ADVANCES_AND_DEPOSITS" },
  { code: "5110", name: "Customs Duty", detailType: "FREIGHT_AND_IMPORT_COSTS" },
  { code: "5120", name: "Clearing and Forwarding", detailType: "FREIGHT_AND_IMPORT_COSTS" },
  { code: "5130", name: "LC Charges", detailType: "FREIGHT_AND_IMPORT_COSTS" },
  // Employee benefits (IAS 19, L6)
  { code: "2120", name: "Provident Fund Payable", detailType: "PAYROLL_DEDUCTIONS_PAYABLE" },
  { code: "2130", name: "Salary Tax Deduction Payable", detailType: "PAYROLL_DEDUCTIONS_PAYABLE" },
  { code: "2140", name: "Workers' Profit Participation Fund Payable", detailType: "EMPLOYEE_BENEFITS_PAYABLE" },
  { code: "2660", name: "Gratuity Payable", detailType: "DEFINED_BENEFIT_OBLIGATION" },
  { code: "6020", name: "Provident Fund Contribution", detailType: "OTHER_EMPLOYEE_BENEFITS" },
  { code: "6030", name: "Gratuity Expense", detailType: "OTHER_EMPLOYEE_BENEFITS" },
  { code: "8400", name: "Workers' Profit Participation Fund Expense", detailType: "STATUTORY_PROFIT_SHARING" },
];

export const bangladeshPack: LocalisationPack = {
  code: "BD",
  name: "Bangladesh",
  defaults: {
    homeCurrency: "BDT",
    fiscalYearStartMonth: 7, // 1 July – 30 June
    numberFormat: "SOUTH_ASIAN",
    dateFormat: "DD/MM/YYYY",
  },
  coaTemplate: [...BASE_COA, ...BD_EXTRA_ACCOUNTS].sort((a, b) => a.code.localeCompare(b.code)),
  paymentMethods: ["Cash", "Cheque", "Bank transfer (BEFTN)", "Bank transfer (RTGS)", "Bank transfer (NPSB)", "bKash", "Nagad", "Rocket", "Card"],
  features: [
    {
      code: "VAT",
      name: "VAT and Supplementary Duty",
      description: "Tax codes, VAT/SD accounts and VAT fields on transactions (VAT & SD Act 2012).",
      requires: [],
      accounts: [
        { code: "1450", name: "Input VAT Receivable", detailType: "INDIRECT_TAX_RECEIVABLE", systemRole: "VAT_INPUT_RECEIVABLE" },
        { code: "1455", name: "Advance Tax (AT) Paid at Import", detailType: "INDIRECT_TAX_RECEIVABLE", systemRole: "VAT_ADVANCE_TAX" },
        { code: "1460", name: "VAT Current Account", detailType: "INDIRECT_TAX_RECEIVABLE", systemRole: "VAT_CURRENT_ACCOUNT" },
        { code: "2310", name: "Output VAT Payable", detailType: "INDIRECT_TAX_PAYABLE", systemRole: "VAT_OUTPUT_PAYABLE" },
        { code: "2320", name: "Supplementary Duty Payable", detailType: "INDIRECT_TAX_PAYABLE", systemRole: "SD_PAYABLE" },
        { code: "6250", name: "Non-rebatable Input VAT", detailType: "NON_RECOVERABLE_INDIRECT_TAX", systemRole: "VAT_NON_REBATABLE" },
      ],
    },
    {
      code: "VDS",
      name: "VAT Deducted at Source (VDS)",
      description: "VAT deduction at source on payments, with Mushak-6.6 certificate tracking.",
      requires: ["VAT"],
      accounts: [
        { code: "1465", name: "VDS Receivable", detailType: "INDIRECT_TAX_RECEIVABLE", systemRole: "VDS_RECEIVABLE" },
        { code: "2330", name: "VDS Payable", detailType: "WITHHOLDING_TAX_PAYABLE", systemRole: "VDS_PAYABLE" },
      ],
    },
    {
      code: "MUSHAK",
      name: "Mushak forms",
      description: "Registers, Mushak-6.3 tax invoice and the VAT return working paper.",
      requires: ["VAT"],
      accounts: [],
    },
    {
      code: "WITHHOLDING",
      name: "Income tax withholding (TDS / AIT)",
      description: "Tax deducted at source on payments and advance income tax (Income Tax Act 2023).",
      requires: [],
      accounts: [
        { code: "1470", name: "Advance Income Tax (AIT)", detailType: "ADVANCE_INCOME_TAX", systemRole: "ADVANCE_INCOME_TAX" },
        { code: "2340", name: "TDS Payable", detailType: "WITHHOLDING_TAX_PAYABLE", systemRole: "TDS_PAYABLE" },
      ],
    },
  ],
};
