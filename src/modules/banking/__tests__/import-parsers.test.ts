import { describe, expect, it } from "vitest";
import { applyCsvMapping, guessDateFormat, parseCsv, parseCsvAmount, parseCsvDate, suggestCsvMapping } from "../import/csv";
import { parseOfx } from "../import/ofx";
import { parseStatement, previewStatement, readStatementFile } from "../import/parse";
import type { CsvMapping } from "../import/types";

const enc = (s: string) => new TextEncoder().encode(s);

describe("parseCsv", () => {
  it("handles quotes, doubled quotes, embedded commas and newlines, CRLF and a BOM", () => {
    const rows = parseCsv('﻿Date,Description,Amount\r\n01/07/2026,"Rent, July ""HQ""",-30000\r\n02/07/2026,"two\nlines",50\r\n');
    expect(rows).toEqual([
      ["Date", "Description", "Amount"],
      ["01/07/2026", 'Rent, July "HQ"', "-30000"],
      ["02/07/2026", "two\nlines", "50"],
    ]);
  });
  it("detects semicolon and tab delimiters", () => {
    expect(parseCsv("a;b;c\n1;2;3")).toEqual([["a", "b", "c"], ["1", "2", "3"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("parseCsvAmount", () => {
  it.each([
    ["1,234.50", "1234.5"], ["1,00,000.50", "100000.5"], ["(123.45)", "-123.45"], ["-12", "-12"], ["+12", "12"],
    ["12.00 CR", "12"], ["12.00 DR", "-12"], ["৳1,200", "1200"], ["BDT 1,200.00", "1200"], ["  7 ", "7"],
  ])("reads %s", (raw, expected) => {
    expect(parseCsvAmount(raw)!.toString()).toBe(expected);
  });
  it("treats blanks as nothing and rejects text", () => {
    expect(parseCsvAmount("")).toBeNull();
    expect(parseCsvAmount(" - ")).toBeNull();
    expect(() => parseCsvAmount("abc")).toThrow("not an amount");
    expect(() => parseCsvAmount("1.23456")).toThrow("decimal places");
  });
  it("never goes through floating point", () => {
    expect(parseCsvAmount("0.1")!.plus(parseCsvAmount("0.2")!).toString()).toBe("0.3");
  });
});

describe("parseCsvDate", () => {
  it("reads each format and rejects impossible dates", () => {
    expect(parseCsvDate("05/07/2026", "DD/MM/YYYY")).toBe("2026-07-05");
    expect(parseCsvDate("7/5/2026", "MM/DD/YYYY")).toBe("2026-07-05");
    expect(parseCsvDate("2026-07-05", "YYYY-MM-DD")).toBe("2026-07-05");
    expect(parseCsvDate("05-Jul-2026", "DD-MMM-YYYY")).toBe("2026-07-05");
    expect(parseCsvDate("05.07.2026 10:15", "DD/MM/YYYY")).toBe("2026-07-05");
    expect(() => parseCsvDate("31/02/2026", "DD/MM/YYYY")).toThrow("real date");
    expect(() => parseCsvDate("13/13/2026", "MM/DD/YYYY")).toThrow();
    expect(() => parseCsvDate("hello", "DD/MM/YYYY")).toThrow("not a date");
  });
  it("guesses the format, defaulting to DD/MM/YYYY", () => {
    expect(guessDateFormat(["13/07/2026", "02/08/2026"])).toBe("DD/MM/YYYY");
    expect(guessDateFormat(["07/13/2026"])).toBe("MM/DD/YYYY");
    expect(guessDateFormat(["2026-07-13"])).toBe("YYYY-MM-DD");
    expect(guessDateFormat(["03-Jul-2026"])).toBe("DD-MMM-YYYY");
    expect(guessDateFormat(["01/02/2026"])).toBe("DD/MM/YYYY");
  });
});

const signed: CsvMapping = {
  hasHeader: true, skipRows: 0, dateCol: 0, dateFormat: "DD/MM/YYYY", descriptionCols: [1], referenceCol: 2,
  amountMode: "SIGNED", amountCol: 3, moneyInCol: null, moneyOutCol: null, balanceCol: null, invertSign: false,
};

describe("applyCsvMapping", () => {
  const csv = "Date,Description,Ref,Amount\n01/07/2026,Salary from ACME,TT1,50000.00\n02/07/2026,Rent,CHQ 77,-30000\n03/07/2026,Zero row,,0\n";
  it("maps a signed amount column: positive = money in (debit-positive for the bank)", () => {
    const s = applyCsvMapping(parseCsv(csv), signed);
    expect(s.issues).toEqual([]);
    expect(s.skipped).toBe(1);
    expect(s.rows.map((r) => [r.txnDate, r.description, r.reference, r.amount.toString()])).toEqual([
      ["2026-07-01", "Salary from ACME", "TT1", "50000"],
      ["2026-07-02", "Rent", "CHQ 77", "-30000"],
    ]);
    expect(s.periodFrom).toBe("2026-07-01");
    expect(s.periodTo).toBe("2026-07-02");
  });
  it("maps separate money-in / money-out columns with a running balance", () => {
    const m: CsvMapping = { ...signed, amountMode: "IN_OUT", amountCol: null, moneyInCol: 3, moneyOutCol: 4, balanceCol: 5, referenceCol: null };
    const s = applyCsvMapping(parseCsv("Date,Narration,x,Deposit,Withdrawal,Balance\n01/07/2026,Deposit,,\"1,00,000.00\",,\"1,00,000.00\"\n02/07/2026,ATM,,,2000,98000"), m);
    expect(s.issues).toEqual([]);
    expect(s.rows.map((r) => [r.amount.toString(), r.runningBalance?.toString()])).toEqual([["100000", "100000"], ["-2000", "98000"]]);
  });
  it("flips the sign for credit card statements", () => {
    const s = applyCsvMapping(parseCsv("Date,Description,Ref,Amount\n01/07/2026,Daraz,,1500\n02/07/2026,Payment,,-1000"), { ...signed, invertSign: true });
    expect(s.rows.map((r) => r.amount.toString())).toEqual(["-1500", "1000"]);
  });
  it("reports unreadable rows with their row numbers instead of guessing", () => {
    const s = applyCsvMapping(parseCsv("Date,Description,Ref,Amount\n31/02/2026,Bad date,,10\n01/07/2026,Bad amount,,abc\n,No date,,5\n01/07/2026,Fine,,5"), signed);
    expect(s.rows).toHaveLength(1);
    expect(s.issues.map((i) => i.row)).toEqual([2, 3, 4]);
  });
  it("keeps identical rows apart with stable, distinct ids", () => {
    const text = "Date,Description,Ref,Amount\n01/07/2026,Coffee,,-5\n01/07/2026,Coffee,,-5\n01/07/2026,Tea,,-5";
    const a = applyCsvMapping(parseCsv(text), signed);
    const b = applyCsvMapping(parseCsv(text), signed);
    expect(new Set(a.rows.map((r) => r.externalId)).size).toBe(3);
    expect(a.rows.map((r) => r.externalId)).toEqual(b.rows.map((r) => r.externalId));
  });
  it("gives the same id to the same row in an overlapping file", () => {
    const first = applyCsvMapping(parseCsv("Date,Description,Ref,Amount\n01/07/2026,Coffee,,-5\n02/07/2026,Tea,,-3"), signed);
    const second = applyCsvMapping(parseCsv("Date,Description,Ref,Amount\n02/07/2026,Tea,,-3\n03/07/2026,Milk,,-2"), signed);
    expect(second.rows[0].externalId).toBe(first.rows[1].externalId);
  });
});

describe("suggestCsvMapping", () => {
  it("finds the columns of a typical Bangladeshi bank export (debit / credit / balance)", () => {
    const rows = parseCsv("Account Statement,,,,,\nDate,Particulars,Cheque No,Debit,Credit,Balance\n13/07/2026,Cash deposit,,,5000,5000");
    const { mapping } = suggestCsvMapping(rows);
    expect(mapping).toMatchObject({ skipRows: 1, dateCol: 0, dateFormat: "DD/MM/YYYY", descriptionCols: [1], moneyOutCol: 3, moneyInCol: 4, balanceCol: 5, amountMode: "IN_OUT" });
    expect(mapping.referenceCol).toBe(2);
    const s = applyCsvMapping(rows, mapping);
    expect(s.issues).toEqual([]);
    expect(s.rows[0].amount.toString()).toBe("5000");
  });
});

const OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
CHARSET:1252

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKACCTFROM><BANKID>123<ACCTID>00123456789<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260701<DTEND>20260731
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260705120000[+6:BDT]<TRNAMT>1500.50<FITID>A1<NAME>Customer &amp; Co<MEMO>INV 12</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260706<TRNAMT>-200.00<FITID>A2<CHECKNUM>0042<NAME>Rent</STMTTRN>
<STMTTRN><TRNTYPE>OTHER<DTPOSTED>20260707<TRNAMT>0.00<FITID>A3<NAME>Zero</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>1300.50<DTASOF>20260731</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;

describe("parseOfx", () => {
  it("reads OFX 1.x (SGML, no closing tags): signs, ids, names, cheque numbers, balance", () => {
    const s = parseOfx(OFX_SGML);
    expect(s.issues).toEqual([]);
    expect(s.skipped).toBe(1);
    expect(s.rows.map((r) => [r.txnDate, r.description, r.reference, r.amount.toString(), r.externalId])).toEqual([
      ["2026-07-05", "Customer & Co – INV 12", null, "1500.5", "ofx:A1"],
      ["2026-07-06", "Rent", "0042", "-200", "ofx:A2"],
    ]);
    expect(s.statementBalance?.toString()).toBe("1300.5");
    expect(s.accountHint).toBe("00123456789");
    expect(s.periodFrom).toBe("2026-07-05");
  });
  it("reads OFX 2.x (XML) and credit card statements, where a charge is negative", () => {
    const xml = `<?xml version="1.0"?><OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
      <STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260710</DTPOSTED><TRNAMT>-99.99</TRNAMT><FITID>X9</FITID><NAME>Daraz</NAME></STMTTRN>
      <STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260711</DTPOSTED><TRNAMT>50.00</TRNAMT><FITID>X10</FITID><NAME>Payment</NAME></STMTTRN>
      </BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
    const s = parseOfx(xml);
    expect(s.rows.map((r) => r.amount.toString())).toEqual(["-99.99", "50"]);
  });
  it("reports bad rows and repeated transaction ids", () => {
    const s = parseOfx("<OFX><STMTTRN><DTPOSTED>2026<TRNAMT>1<FITID>1</STMTTRN><STMTTRN><DTPOSTED>20260701<TRNAMT>x<FITID>2</STMTTRN><STMTTRN><DTPOSTED>20260701<TRNAMT>1<FITID>3</STMTTRN><STMTTRN><DTPOSTED>20260702<TRNAMT>2<FITID>3</STMTTRN></OFX>");
    expect(s.issues.map((i) => i.row)).toEqual([1, 2, 0]);
  });
  it("falls back to a content hash when FITID is missing", () => {
    const s = parseOfx("<OFX><STMTTRN><DTPOSTED>20260701<TRNAMT>5<NAME>A</STMTTRN><STMTTRN><DTPOSTED>20260701<TRNAMT>5<NAME>A</STMTTRN></OFX>");
    expect(new Set(s.rows.map((r) => r.externalId)).size).toBe(2);
  });
});

describe("readStatementFile / previewStatement", () => {
  it("tells OFX from CSV and rejects empty, binary and oversized files", () => {
    expect(readStatementFile(enc(OFX_SGML)).kind).toBe("OFX");
    expect(readStatementFile(enc("Date,Amount\n1,2")).kind).toBe("CSV");
    expect(() => readStatementFile(new Uint8Array())).toThrow("empty");
    expect(() => readStatementFile(new Uint8Array([0, 1, 2, 0]))).toThrow("CSV or OFX");
    expect(() => readStatementFile(new Uint8Array(5 * 1024 * 1024 + 1).fill(65))).toThrow("5 MB");
  });
  it("a CSV preview suggests a mapping; parsing a CSV without one is refused", () => {
    const bytes = enc("Date,Description,Amount\n01/07/2026,Fee,-10");
    const p = previewStatement(bytes);
    expect(p.suggestedMapping).not.toBeNull();
    expect(p.statement).toBeNull();
    expect(() => parseStatement(bytes)).toThrow("Choose which columns");
    expect(parseStatement(bytes, p.suggestedMapping).statement.rows).toHaveLength(1);
  });
});
