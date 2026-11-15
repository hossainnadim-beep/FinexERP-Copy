import { validation } from "@/lib/errors";
import { applyCsvMapping, parseCsv, suggestCsvMapping } from "./csv";
import { looksLikeOfx, ofxEncoding, parseOfx } from "./ofx";
import { MAX_FILE_BYTES, type CsvMapping, type ParsedStatement } from "./types";

export type FileKind = "CSV" | "OFX";

/** Decode the uploaded bytes and say which format they are. */
export function readStatementFile(bytes: Uint8Array): { kind: FileKind; text: string } {
  if (bytes.byteLength === 0) throw validation("The file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) throw validation("The file is larger than 5 MB. Split it by month and import each part.");
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (looksLikeOfx(utf8)) {
    const enc = ofxEncoding(bytes);
    return { kind: "OFX", text: enc === "utf-8" ? utf8 : new TextDecoder(enc).decode(bytes) };
  }
  if (bytes.includes(0)) throw validation("This does not look like a CSV or OFX statement.");
  return { kind: "CSV", text: utf8 };
}

export interface StatementPreview {
  kind: FileKind;
  /** First rows of the file as read (CSV only), to choose columns from. */
  sample: string[][];
  headers: string[];
  suggestedMapping: CsvMapping | null;
  statement: ParsedStatement | null;
}

/** Everything the import screen needs. With no mapping, a CSV is only sampled. */
export function previewStatement(bytes: Uint8Array, mapping?: CsvMapping | null): StatementPreview {
  const { kind, text } = readStatementFile(bytes);
  if (kind === "OFX") return { kind, sample: [], headers: [], suggestedMapping: null, statement: parseOfx(text) };
  const rows = parseCsv(text);
  const { mapping: suggested, headers } = suggestCsvMapping(rows);
  return {
    kind, sample: rows.slice(0, 12), headers, suggestedMapping: suggested,
    statement: mapping ? applyCsvMapping(rows, mapping) : null,
  };
}

/** Parse for real. A CSV needs the column mapping. */
export function parseStatement(bytes: Uint8Array, mapping?: CsvMapping | null): { kind: FileKind; statement: ParsedStatement } {
  const { kind, text } = readStatementFile(bytes);
  if (kind === "OFX") return { kind, statement: parseOfx(text) };
  if (!mapping) throw validation("Choose which columns hold the date, description and amount.");
  return { kind, statement: applyCsvMapping(parseCsv(text), mapping) };
}
