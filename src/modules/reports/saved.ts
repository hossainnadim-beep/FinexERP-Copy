import { z } from "zod";
import { withCompany } from "@/lib/db";
import { conflict, forbidden, isUniqueViolation, notFound, validation } from "@/lib/errors";
import { assertCan, can, type Actor } from "@/lib/rbac";
import { writeAudit } from "@/modules/audit/service";

/**
 * Saved report customisations (CLAUDE.md H2): a name for a report plus its
 * settings — Cash/Accrual, comparative, account filter and, if wanted, the
 * dates. Only settings are stored; the figures are always calculated from
 * the ledger when the report is opened.
 */
export const SAVEABLE_REPORTS = {
  "profit-and-loss": "Profit and Loss",
  "balance-sheet": "Balance Sheet",
  "trial-balance": "Trial Balance",
  "general-ledger": "General Ledger",
  journal: "Journal",
  "transaction-detail": "Transaction Detail by Account",
  "sales-by-customer": "Sales by Customer Summary",
  "sales-by-product": "Sales by Product/Service Summary",
  "expenses-by-vendor": "Expenses by Vendor Summary",
  "budget-vs-actuals": "Budget vs Actuals",
} as const;
export type ReportKey = keyof typeof SAVEABLE_REPORTS;

const DATE_PARAMS = ["from", "to", "asOf"];
const OTHER_PARAMS = ["basis", "compare", "account", "budgetId", "classId", "locationId"];

const schema = z.object({
  reportKey: z.enum(Object.keys(SAVEABLE_REPORTS) as [ReportKey, ...ReportKey[]]),
  name: z.string().trim().min(1, "Give the saved report a name.").max(80, "The name can have at most 80 characters."),
  params: z.record(z.string(), z.string().max(100)),
  keepDates: z.boolean().default(false),
  isShared: z.boolean().default(false),
});
export type SaveReportInput = z.input<typeof schema>;

export interface SavedReportRow {
  id: string;
  reportKey: ReportKey;
  reportLabel: string;
  name: string;
  /** Path and query below /c/{companyId}/reports/. */
  href: string;
  keepDates: boolean;
  isShared: boolean;
  mine: boolean;
  canDelete: boolean;
}

export async function saveReport(actor: Actor, input: SaveReportInput): Promise<{ id: string }> {
  assertCan(actor, "reports.view");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);
  const data = parsed.data;
  if (data.isShared && !can(actor.role, "reports.manage")) throw forbidden("Only an Admin or Accountant can share a saved report with the company.");
  // Keep known settings only; the dates only when asked.
  const params: Record<string, string> = {};
  for (const key of [...OTHER_PARAMS, ...(data.keepDates ? DATE_PARAMS : [])]) if (data.params[key]) params[key] = data.params[key];
  try {
    return await withCompany(actor.companyId, async (tx) => {
      const row = await tx.savedReport.create({
        data: { companyId: actor.companyId, reportKey: data.reportKey, name: data.name, params, keepDates: data.keepDates, isShared: data.isShared, createdBy: actor.userId },
      });
      await writeAudit(tx, {
        companyId: actor.companyId, userId: actor.userId, action: "report.save", entityType: "saved_report", entityId: row.id,
        summary: `Saved report "${data.name}" (${SAVEABLE_REPORTS[data.reportKey]})${data.isShared ? ", shared" : ""}`,
        newValue: { report: data.reportKey, params, keepDates: data.keepDates, isShared: data.isShared },
      });
      return { id: row.id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`You already have a saved ${SAVEABLE_REPORTS[data.reportKey]} report called "${data.name}".`);
    throw e;
  }
}

/** The user's own saved reports and those shared with the company. */
export async function listSavedReports(actor: Actor): Promise<SavedReportRow[]> {
  assertCan(actor, "reports.view");
  const rows = await withCompany(actor.companyId, (tx) =>
    tx.savedReport.findMany({
      where: { companyId: actor.companyId, OR: [{ createdBy: actor.userId }, { isShared: true }] },
      orderBy: [{ reportKey: "asc" }, { name: "asc" }],
    }),
  );
  return rows
    .filter((r) => r.reportKey in SAVEABLE_REPORTS)
    .map((r) => {
      const query = new URLSearchParams(r.params as Record<string, string>).toString();
      const mine = r.createdBy === actor.userId;
      return {
        id: r.id, reportKey: r.reportKey as ReportKey, reportLabel: SAVEABLE_REPORTS[r.reportKey as ReportKey], name: r.name,
        href: `${r.reportKey}${query ? `?${query}` : ""}`, keepDates: r.keepDates, isShared: r.isShared, mine,
        canDelete: mine || can(actor.role, "reports.manage"),
      };
    });
}

export async function deleteSavedReport(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "reports.view");
  if (!z.uuid().safeParse(id).success) throw notFound("Saved report not found.");
  await withCompany(actor.companyId, async (tx) => {
    const row = await tx.savedReport.findFirst({ where: { id, companyId: actor.companyId } });
    // Somebody else's private report is invisible, so it is "not found" rather than "forbidden".
    if (!row || (row.createdBy !== actor.userId && !row.isShared)) throw notFound("Saved report not found.");
    if (row.createdBy !== actor.userId && !can(actor.role, "reports.manage")) throw forbidden("Only an Admin or Accountant can delete a report shared by someone else.");
    await tx.savedReport.delete({ where: { id } });
    await writeAudit(tx, {
      companyId: actor.companyId, userId: actor.userId, action: "report.delete", entityType: "saved_report", entityId: id,
      summary: `Deleted saved report "${row.name}"`, oldValue: { report: row.reportKey, params: row.params, isShared: row.isShared },
    });
  });
}
