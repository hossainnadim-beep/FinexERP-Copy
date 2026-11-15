import type { ISODate } from "@/ledger/dates";
import type { Decimal } from "@/ledger/money";

export interface ParsedRow {
  txnDate: ISODate;
  description: string;
  reference: string | null;
  /** Debit-positive as the ledger sees the account: money in to a bank = +, money out = −. Never zero. */
  amount: Decimal;
  runningBalance: Decimal | null;
  /** OFX FITID, or a hash of the row (CSV). Unique per account. */
  externalId: string;
}

export interface ParseIssue {
  /** 1-based row number in the file (CSV) or transaction number (OFX). */
  row: number;
  message: string;
}

export interface ParsedStatement {
  source: "CSV" | "OFX";
  rows: ParsedRow[];
  issues: ParseIssue[];
  /** Rows with a zero amount, left out. */
  skipped: number;
  periodFrom: ISODate | null;
  periodTo: ISODate | null;
  /** Ledger balance stated by the file (OFX), statement sign. Informational. */
  statementBalance: Decimal | null;
  /** Account number / type found in an OFX file, to warn when it looks like another account. */
  accountHint: string | null;
}

export type DateFormat = "DD/MM/YYYY" | "MM/DD/YYYY" | "YYYY-MM-DD" | "DD-MMM-YYYY";
export const DATE_FORMATS: DateFormat[] = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD-MMM-YYYY"];

/** Column numbers are 0-based. */
export interface CsvMapping {
  /** First row is a header and is skipped. */
  hasHeader: boolean;
  /** Extra lines to ignore before the header (bank logos, account details). */
  skipRows: number;
  dateCol: number;
  dateFormat: DateFormat;
  /** One or more columns joined with a space. */
  descriptionCols: number[];
  referenceCol: number | null;
  amountMode: "SIGNED" | "IN_OUT";
  /** SIGNED: one column, positive = money in. */
  amountCol: number | null;
  /** IN_OUT: separate columns for money in and money out. */
  moneyInCol: number | null;
  moneyOutCol: number | null;
  balanceCol: number | null;
  /** Flip the sign: credit card statements show charges as positive. */
  invertSign: boolean;
}

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 5000;
