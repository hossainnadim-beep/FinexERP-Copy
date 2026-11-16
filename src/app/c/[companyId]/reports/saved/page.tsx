import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { DeleteSavedReport } from "@/components/reports/save-report";
import { Badge } from "@/components/ui/badge";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listSavedReports } from "@/modules/reports/saved";

export const metadata = { title: "Saved reports" };

export default async function SavedReportsPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const reports = await listSavedReports(actor);
  return (
    <>
      <PageHeader title="Saved reports" description="Report customisations you saved, and those shared with the company. Figures are always calculated when a report is opened." />
      {reports.length === 0 ? (
        <p className="text-sm text-muted-foreground">No saved reports yet. Open a report, choose its settings, then use &quot;Save customisation&quot; under it.</p>
      ) : (
        <table className="w-full max-w-4xl rounded-lg border bg-card text-sm" data-testid="saved-reports">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Report</th>
              <th className="px-3 py-2">Dates</th>
              <th className="px-3 py-2">Visible to</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.id} className="border-b last:border-0" data-testid={`saved-${r.name}`}>
                <td className="px-3 py-1.5"><Link href={`/c/${companyId}/reports/${r.href}`} className="font-medium hover:underline">{r.name}</Link></td>
                <td className="px-3 py-1.5">{r.reportLabel}</td>
                <td className="px-3 py-1.5">{r.keepDates ? "As saved" : "Current"}</td>
                <td className="px-3 py-1.5"><Badge variant="secondary">{r.isShared ? "Everyone" : "Only me"}</Badge></td>
                <td className="px-3 py-1.5">{r.canDelete ? <DeleteSavedReport companyId={companyId} id={r.id} /> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
