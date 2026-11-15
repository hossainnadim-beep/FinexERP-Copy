import { BASE_COA } from "../base-coa";
import type { LocalisationPack } from "../types";

/** Country-neutral pack for international companies: no optional tax features. */
export const genericPack: LocalisationPack = {
  code: "GENERIC",
  name: "International (generic IFRS)",
  defaults: {
    homeCurrency: "USD",
    fiscalYearStartMonth: 1,
    numberFormat: "INTERNATIONAL",
    dateFormat: "DD/MM/YYYY",
  },
  coaTemplate: BASE_COA,
  paymentMethods: ["Cash", "Cheque", "Bank transfer", "Card"],
  features: [],
};
