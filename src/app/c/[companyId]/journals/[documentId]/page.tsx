import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getJournal } from "@/modules/journals/service";
import { JournalForm } from "../journal-form";
import { loadJournalFormData } from "../journal-data";

export const metadata = { title: "Journal entry" };

export default async function JournalPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; documentId: string }>;
  searchParams: Promise<{ saved?: string; voided?: string }>;
}) {
  const { companyId, documentId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "journals.view");
  const journal = await getJournal(actor, documentId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const { company, accounts, closingDate, customers, vendors, classes, locations } = await loadJournalFormData(actor);
  const isVoid = journal.status === "VOID";
  // Keep accounts used by this journal selectable even if they are now inactive or AR/AP.
  const options = [...accounts];
  for (const l of journal.lines) {
    if (!options.some((a) => a.id === l.accountId)) {
      const [code, ...name] = l.account.split(" ");
      options.push({ id: l.accountId, code, name: name.join(" "), typeName: "", accountTypeCode: "" });
    }
  }
  const money = (v: string) => (v === "0.00" ? "" : formatAmount(v, company.numberFormat));

  return (
    <>
      <PageHeader title={`Journal ${journal.docNo}`} description={`Version ${journal.version}`}>
        <Badge variant={isVoid ? "outline" : "secondary"} data-testid="journal-status">{isVoid ? "Void" : "Posted"}</Badge>
      </PageHeader>
      {flags.saved ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Journal saved and posted to the ledger.</p> : null}
      {flags.voided ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Journal voided. A reversing entry was posted.</p> : null}

      <JournalForm
        key={`${journal.version}-${journal.status}`}
        companyId={companyId}
        documentId={journal.id}
        accounts={options}
        customers={customers}
        vendors={vendors}
        classes={classes}
        locations={locations}
        initial={{ date: journal.date, docNo: journal.docNo, memo: journal.memo ?? "", lines: journal.lines }}
        closingDate={closingDate}
        numberFormat={company.numberFormat}
        currency={company.homeCurrency}
        canEdit={can(actor.role, "journals.manage")}
        isVoid={isVoid}
      />

      <h2 className="mt-8 mb-2 text-base font-medium">Ledger entries for this journal</h2>
      <p className="mb-3 max-w-3xl text-sm text-muted-foreground">
        Every entry ever posted for this journal, in order. Entries are permanent; an edit or void adds a reversing entry.
      </p>
      <div className="grid max-w-4xl gap-3" data-testid="ledger-entries">
        {journal.entries.map((e) => (
          <div key={e.id} className="rounded-lg border bg-card p-3 text-sm" data-testid={`entry-${e.entryNo}`}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="font-medium">Entry {e.entryNo}</span>
              <span className="text-muted-foreground">{formatISODate(e.date, company.dateFormat)}</span>
              {e.isReversal ? <Badge variant="outline">Reversal of entry {e.reversesEntryNo}</Badge> : <Badge variant="secondary">Version {e.version}</Badge>}
              {e.reversedByEntryNo ? <Badge variant="outline">Reversed by entry {e.reversedByEntryNo}</Badge> : null}
              {!e.isReversal && !e.reversedByEntryNo ? <Badge>Current</Badge> : null}
            </div>
            <table className="w-full">
              <tbody>
                {e.lines.map((l, i) => (
                  <tr key={i} className="border-t">
                    <td className="py-1 pr-2">{l.account}</td>
                    <td className="py-1 pr-2 text-muted-foreground">{l.description}</td>
                    <td className="w-32 py-1 text-right tabular-nums">{money(l.debit)}</td>
                    <td className="w-32 py-1 text-right tabular-nums">{money(l.credit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </>
  );
}
