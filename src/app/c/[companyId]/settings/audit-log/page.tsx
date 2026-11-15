import { PageHeader } from "@/components/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { prisma } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listAuditLog } from "@/modules/audit/service";
import { getCompany } from "@/modules/companies/service";

export const metadata = { title: "Audit log" };

const show = (v: unknown) => (v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Render old → new for each changed field; creation records are summarised by the summary column. */
function Changes({ oldValue, newValue }: { oldValue: unknown; newValue: unknown }) {
  if (!oldValue || typeof oldValue !== "object" || !newValue || typeof newValue !== "object") return null;
  const before = oldValue as Record<string, unknown>;
  const after = newValue as Record<string, unknown>;
  return (
    <ul className="grid gap-0.5 text-xs text-muted-foreground">
      {Object.keys(after).map((k) => (
        <li key={k}>
          <span className="font-medium text-foreground">{k}</span>: {show(before[k])} → {show(after[k])}
        </li>
      ))}
    </ul>
  );
}

export default async function AuditLogPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "audit.view");
  const [company, rows] = await Promise.all([getCompany(actor), listAuditLog(actor, { limit: 200 })]);
  const userIds = [...new Set(rows.map((r) => r.userId).filter((id): id is string => !!id))];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
  const nameOf = (id: string | null) => users.find((u) => u.id === id)?.name ?? "System";

  return (
    <>
      <PageHeader title="Audit log" description="Every change, who made it and when. Entries can never be edited or deleted. Showing the latest 200." />
      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-44">When (UTC)</TableHead>
              <TableHead className="w-40">Who</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Old → new</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="align-top">
                <TableCell className="text-xs whitespace-nowrap">
                  {formatDate(r.at, company.dateFormat)} {r.at.toISOString().slice(11, 19)}
                </TableCell>
                <TableCell>{nameOf(r.userId)}</TableCell>
                <TableCell className="whitespace-normal">
                  {r.summary}
                  <div className="font-mono text-[0.7rem] text-muted-foreground">{r.action}</div>
                </TableCell>
                <TableCell className="whitespace-normal"><Changes oldValue={r.oldValue} newValue={r.newValue} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
