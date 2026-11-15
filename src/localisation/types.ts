/**
 * Localisation packs (CLAUDE.md J5, L).
 * Country rules — default Chart of Accounts, optional tax features, formats —
 * live in a pack chosen per company. The core never hard-codes a country.
 */

export interface TemplateAccount {
  code: string;
  name: string;
  /** Detail type code; the account type and default presentation mapping follow from it. */
  detailType: string;
  /** Marks a system account (cannot be deleted or deactivated). */
  systemRole?: string;
}

export interface FeatureDefinition {
  code: string;
  name: string;
  description: string;
  /** Features that must already be ON (e.g. VDS needs VAT). */
  requires: string[];
  /** Accounts created when the feature is switched ON (L0.4). */
  accounts: TemplateAccount[];
}

export interface LocalisationPack {
  code: string;
  name: string;
  defaults: {
    homeCurrency: string;
    fiscalYearStartMonth: number;
    numberFormat: "INTERNATIONAL" | "SOUTH_ASIAN";
    dateFormat: string;
  };
  coaTemplate: TemplateAccount[];
  /** Payment methods offered on receipts and payments (L1). */
  paymentMethods: string[];
  /** Optional feature switches. All OFF by default. */
  features: FeatureDefinition[];
}
