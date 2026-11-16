import { z } from "zod";
import { withCompany } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { writeAudit } from "@/modules/audit/service";

export const NOTE_KINDS = {
  ACCOUNTING_POLICIES: "Accounting policies",
  GENERAL_NOTE: "General note",
} as const;

export type NoteKind = keyof typeof NOTE_KINDS;

const schema = z.object({
  fiscalYearEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Provide a valid fiscal year end date (YYYY-MM-DD)."),
  kind: z.enum(["ACCOUNTING_POLICIES", "GENERAL_NOTE"]),
  title: z.string().trim().min(1, "Give the note a title.").max(120, "Title can have at most 120 characters."),
  body: z.string().trim().min(1, "Note text cannot be empty.").max(10000, "Note text is too long."),
});

export type SaveReportNoteInput = z.input<typeof schema>;

export interface ReportNoteRow {
  id: string;
  fiscalYearEnd: string;
  kind: NoteKind;
  kindLabel: string;
  title: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export async function getReportNotes(actor: Actor, fiscalYearEnd: string): Promise<ReportNoteRow[]> {
  assertCan(actor, "reports.view");
  const parsedDate = new Date(fiscalYearEnd);
  if (isNaN(parsedDate.getTime())) throw validation("Invalid fiscal year end date.");

  const rows = await withCompany(actor.companyId, (tx) =>
    tx.reportNote.findMany({
      where: { companyId: actor.companyId, fiscalYearEnd: parsedDate },
      orderBy: [{ kind: "asc" }, { createdAt: "asc" }],
    }),
  );

  return rows.map((r) => ({
    id: r.id,
    fiscalYearEnd: r.fiscalYearEnd.toISOString().slice(0, 10),
    kind: r.kind as NoteKind,
    kindLabel: NOTE_KINDS[r.kind as NoteKind] ?? r.kind,
    title: r.title,
    body: r.body,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function saveReportNote(
  actor: Actor,
  input: SaveReportNoteInput & { id?: string },
): Promise<{ id: string }> {
  assertCan(actor, "reports.manage");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validation(parsed.error.issues[0].message);

  const { fiscalYearEnd, kind, title, body } = parsed.data;
  const dateObj = new Date(fiscalYearEnd);

  return await withCompany(actor.companyId, async (tx) => {
    if (input.id) {
      const existing = await tx.reportNote.findFirst({
        where: { id: input.id, companyId: actor.companyId },
      });
      if (!existing) throw notFound("Note not found.");

      const updated = await tx.reportNote.update({
        where: { id: input.id },
        data: { fiscalYearEnd: dateObj, kind, title, body },
      });

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "report_note.update",
        entityType: "report_note",
        entityId: updated.id,
        summary: `Updated ${NOTE_KINDS[kind] || kind} note: "${title}"`,
        newValue: { fiscalYearEnd, kind, title, body },
      });

      return { id: updated.id };
    } else {
      const created = await tx.reportNote.create({
        data: {
          companyId: actor.companyId,
          fiscalYearEnd: dateObj,
          kind,
          title,
          body,
          createdBy: actor.userId,
        },
      });

      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "report_note.create",
        entityType: "report_note",
        entityId: created.id,
        summary: `Created ${NOTE_KINDS[kind] || kind} note: "${title}"`,
        newValue: { fiscalYearEnd, kind, title, body },
      });

      return { id: created.id };
    }
  });
}

export async function deleteReportNote(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "reports.manage");
  await withCompany(actor.companyId, async (tx) => {
    const existing = await tx.reportNote.findFirst({
      where: { id, companyId: actor.companyId },
    });
    if (!existing) throw notFound("Note not found.");

    await tx.reportNote.delete({ where: { id } });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "report_note.delete",
      entityType: "report_note",
      entityId: id,
      summary: `Deleted note "${existing.title}"`,
      oldValue: {
        fiscalYearEnd: existing.fiscalYearEnd.toISOString().slice(0, 10),
        kind: existing.kind,
        title: existing.title,
      },
    });
  });
}
