import { createHash } from "node:crypto";
import { z } from "zod";
import { withCompany } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate } from "@/ledger/dates";
import { writeAudit } from "@/modules/audit/service";
import { loadStatementAccount, money } from "../common";
import { applyRulesTx } from "../rules";
import { parseStatement, previewStatement } from "./parse";
import { DATE_FORMATS, type CsvMapping, type ParsedStatement } from "./types";

const col = z.number().int().min(0).max(200);
export const csvMappingSchema = z.object({
  hasHeader: z.boolean(),
  skipRows: z.number().int().min(0).max(100),
  dateCol: col,
  dateFormat: z.enum(DATE_FORMATS),
  descriptionCols: z.array(col).min(1, "Choose the description column").max(4),
  referenceCol: col.nullable(),
  amountMode: z.enum(["SIGNED", "IN_OUT"]),
  amountCol: col.nullable(),
  moneyInCol: col.nullable(),
  moneyOutCol: col.nullable(),
  balanceCol: col.nullable(),
  invertSign: z.boolean(),
}).superRefine((m, ctx) => {
  if (m.amountMode === "SIGNED" && m.amountCol === null) ctx.addIssue({ code: "custom", message: "Choose the amount column" });
  if (m.amountMode === "IN_OUT" && m.moneyInCol === null && m.moneyOutCol === null) ctx.addIssue({ code: "custom", message: "Choose the money in and money out columns" });
});

function parseMapping(input: unknown): CsvMapping | null {
  if (input === null || input === undefined) return null;
  const p = csvMappingSchema.safeParse(input);
  if (!p.success) throw validation(p.error.issues[0]?.message ?? "The column mapping is not valid.");
  return p.data;
}

export interface ImportPreview {
  kind: "CSV" | "OFX";
  sample: string[][];
  headers: string[];
  suggestedMapping: CsvMapping | null;
  savedMapping: CsvMapping | null;
  rows: { date: string; description: string; reference: string | null; amount: string; balance: string | null; duplicate: boolean }[];
  totalRows: number;
  newRows: number;
  duplicateRows: number;
  skipped: number;
  issues: ParsedStatement["issues"];
  periodFrom: string | null;
  periodTo: string | null;
  statementBalance: string | null;
  warnings: string[];
}

async function existingIds(tx: Parameters<Parameters<typeof withCompany>[1]>[0], companyId: string, accountId: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const found = await tx.bankTransaction.findMany({ where: { companyId, accountId, externalId: { in: ids } }, select: { externalId: true } });
  return new Set(found.map((f) => f.externalId));
}

/** Read a statement file and show what an import would do. Nothing is saved. */
export async function previewImport(actor: Actor, input: { accountId: string; bytes: Uint8Array; mapping?: unknown }): Promise<ImportPreview> {
  assertCan(actor, "banking.manage");
  const mapping = parseMapping(input.mapping);
  const p = previewStatement(input.bytes, mapping);
  return withCompany(actor.companyId, async (tx) => {
    const account = await loadStatementAccount(tx, actor.companyId, input.accountId);
    const saved = await tx.bankImportMapping.findUnique({ where: { companyId_accountId: { companyId: actor.companyId, accountId: account.id } } });
    const st = p.statement;
    const dup = st ? await existingIds(tx, actor.companyId, account.id, st.rows.map((r) => r.externalId)) : new Set<string>();
    const warnings: string[] = [];
    if (st?.accountHint && p.kind === "OFX") {
      warnings.push(`The file is for account ${st.accountHint}. Check that it belongs to ${account.code} ${account.name}.`);
    }
    return {
      kind: p.kind,
      sample: p.sample,
      headers: p.headers,
      suggestedMapping: p.suggestedMapping,
      savedMapping: saved ? (csvMappingSchema.safeParse(saved.mapping).data ?? null) : null,
      rows: (st?.rows ?? []).slice(0, 200).map((r) => ({
        date: r.txnDate, description: r.description, reference: r.reference, amount: money(r.amount),
        balance: r.runningBalance ? money(r.runningBalance) : null, duplicate: dup.has(r.externalId),
      })),
      totalRows: st?.rows.length ?? 0,
      newRows: st ? st.rows.filter((r) => !dup.has(r.externalId)).length : 0,
      duplicateRows: st ? st.rows.filter((r) => dup.has(r.externalId)).length : 0,
      skipped: st?.skipped ?? 0,
      issues: st?.issues ?? [],
      periodFrom: st?.periodFrom ?? null,
      periodTo: st?.periodTo ?? null,
      statementBalance: st?.statementBalance ? money(st.statementBalance) : null,
      warnings,
    };
  });
}

/**
 * Import a statement file into the bank feed. The file is parsed again here: rows sent by
 * the browser are never trusted. Rows already imported (same id) are skipped, and a file
 * with any unreadable row is refused whole, so nothing is silently dropped.
 */
export async function commitImport(
  actor: Actor,
  input: { accountId: string; fileName: string; bytes: Uint8Array; mapping?: unknown },
) {
  assertCan(actor, "banking.manage");
  const mapping = parseMapping(input.mapping);
  const { kind, statement } = parseStatement(input.bytes, mapping);
  if (statement.issues.length) {
    const first = statement.issues[0];
    throw validation(`${statement.issues.length} row(s) could not be read (${first.row ? `row ${first.row}: ` : ""}${first.message}). Fix the column mapping or the file; nothing was imported.`);
  }
  if (statement.rows.length === 0) throw validation("The file has no transactions to import.");
  const fileName = input.fileName.trim().slice(0, 200) || "statement";
  return withCompany(actor.companyId, async (tx) => {
    const account = await loadStatementAccount(tx, actor.companyId, input.accountId);
    const dup = await existingIds(tx, actor.companyId, account.id, statement.rows.map((r) => r.externalId));
    const fresh = statement.rows.filter((r) => !dup.has(r.externalId));
    const batch = await tx.bankImportBatch.create({
      data: {
        companyId: actor.companyId, accountId: account.id, source: kind, fileName,
        fileSha256: createHash("sha256").update(input.bytes).digest("hex"),
        mapping: kind === "CSV" ? (mapping as object) : undefined,
        rowsInFile: statement.rows.length, rowsImported: fresh.length, rowsDuplicate: dup.size,
        periodFrom: statement.periodFrom ? parseISODate(statement.periodFrom) : null,
        periodTo: statement.periodTo ? parseISODate(statement.periodTo) : null,
        statementBalance: statement.statementBalance, importedBy: actor.userId,
      },
    });
    if (fresh.length) {
      await tx.bankTransaction.createMany({
        data: fresh.map((r) => ({
          companyId: actor.companyId, accountId: account.id, batchId: batch.id, txnDate: parseISODate(r.txnDate),
          description: r.description, reference: r.reference, amount: r.amount, runningBalance: r.runningBalance, externalId: r.externalId,
        })),
      });
    }
    if (kind === "CSV" && mapping) {
      await tx.bankImportMapping.upsert({
        where: { companyId_accountId: { companyId: actor.companyId, accountId: account.id } },
        create: { companyId: actor.companyId, accountId: account.id, mapping: mapping as object },
        update: { mapping: mapping as object },
      });
    }
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "bank.import", entityType: "bank_import_batch", entityId: batch.id,
      summary: `Imported ${fresh.length} bank transaction(s) from ${fileName} into ${account.code} ${account.name}${dup.size ? `; ${dup.size} already imported and skipped` : ""}`,
      newValue: { source: kind, rowsInFile: statement.rows.length, imported: fresh.length, duplicates: dup.size, from: statement.periodFrom, to: statement.periodTo },
    });
    // Bank rules: suggest a category for each new line, and add the lines whose rule says "auto-add".
    const rules = fresh.length ? await applyRulesTx(tx, actor, { batchId: batch.id }) : { suggested: 0, added: 0, failed: [] };
    return { batchId: batch.id, imported: fresh.length, duplicates: dup.size, accountId: account.id, rules };
  });
}

export async function listImportBatches(actor: Actor, accountId: string) {
  assertCan(actor, "banking.view");
  return withCompany(actor.companyId, async (tx) => {
    const b = await tx.bankImportBatch.findMany({ where: { companyId: actor.companyId, accountId }, orderBy: { importedAt: "desc" }, take: 20 });
    return b.map((x) => ({
      id: x.id, fileName: x.fileName, source: x.source, imported: x.rowsImported, duplicates: x.rowsDuplicate,
      importedAt: x.importedAt.toISOString().slice(0, 10),
    }));
  });
}
