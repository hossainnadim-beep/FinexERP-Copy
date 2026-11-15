import type { DocumentType } from "@/generated/prisma/client";
import type { Tx } from "@/lib/db";

/**
 * Next number in a per-company sequence. The row is locked until the
 * transaction ends, so two postings can never receive the same number.
 */
export async function nextSequence(tx: Tx, companyId: string, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ last_no: number }[]>`
    INSERT INTO sequences (company_id, key, last_no) VALUES (${companyId}::uuid, ${key}, 1)
    ON CONFLICT (company_id, key) DO UPDATE SET last_no = sequences.last_no + 1
    RETURNING last_no`;
  return rows[0].last_no;
}

/** Next free document number for a document type, skipping numbers typed in by hand. */
export async function nextDocNo(tx: Tx, companyId: string, type: DocumentType): Promise<string> {
  for (;;) {
    const candidate = String(await nextSequence(tx, companyId, `DOC_${type}`));
    const taken = await tx.document.count({ where: { companyId, type, docNo: candidate } });
    if (taken === 0) return candidate;
  }
}
