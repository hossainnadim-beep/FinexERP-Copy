import type { Tx } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import type { Actor } from "@/lib/rbac";
import { toISODate } from "./dates";
import { writeEntry, type ClosingOverrideInput } from "./postTransaction";

/**
 * Post the exact mirror image of an entry (CLAUDE.md A7). Used for edits
 * (reverse + post new) and voids. The original entry is never touched.
 *
 * The reversal is dated on the ORIGINAL entry date, as QuickBooks Online does:
 * the period then reads as if the transaction had never been posted, and a
 * closed period can only change through the logged closing-date override.
 */
export async function reverseEntry(
  tx: Tx,
  args: { actor: Actor; entryId: string; closingOverride?: ClosingOverrideInput | null; memo?: string },
) {
  const { actor } = args;
  const original = await tx.journalEntry.findFirst({
    where: { id: args.entryId, companyId: actor.companyId },
    include: { lines: { orderBy: { lineNo: "asc" } }, reversedBy: { select: { id: true } } },
  });
  if (!original) throw notFound("Journal entry not found.");
  if (original.isReversal) throw validation("A reversing entry cannot itself be reversed.");
  if (original.reversedBy) throw validation("This journal entry has already been reversed.");

  return writeEntry(tx, {
    actor,
    source: { type: original.sourceType, id: original.sourceId, version: original.sourceVersion },
    date: toISODate(original.entryDate),
    currency: original.currency,
    exchangeRate: original.lines[0].exchangeRate,
    memo: args.memo ?? `Reversal of entry ${original.entryNo}`,
    // Swap debit and credit, keeping the stored amounts exactly (including any rounding line).
    lines: original.lines.map((l) => ({
      accountId: l.accountId,
      debit: l.credit,
      credit: l.debit,
      homeDebit: l.homeCredit,
      homeCredit: l.homeDebit,
      description: l.description,
      customerId: l.customerId,
      vendorId: l.vendorId,
      classId: l.classId,
      locationId: l.locationId,
    })),
    closingOverride: args.closingOverride,
    reversesEntryId: original.id,
  });
}
