import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/form";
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

export default async function AuditLogPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string; userId?: string; action?: string; entityType?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "audit.view");

  const from = sp.from || "";
  const to = sp.to || "";
  const userId = sp.userId || "";
  const action = sp.action || "";
  const entityType = sp.entityType || "";

  const [company, rows, members] = await Promise.all([
    getCompany(actor),
    listAuditLog(actor, {
      from: from || undefined,
      to: to || undefined,
      userId: userId || undefined,
      action: action || undefined,
      entityType: entityType || undefined,
      limit: 200,
    }),
    prisma.membership.findMany({
      where: { companyId },
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
  ]);

  const userMap = new Map(members.map((m) => [m.userId, m.user.name || m.user.email]));
  const nameOf = (id: string | null) => (id ? userMap.get(id) ?? "User" : "System");

  const hasFilters = !!(from || to || userId || action || entityType);

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every change, who made it and when. Entries can never be edited or deleted."
      />

      {/* Filter Bar */}
      <form method="GET" className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3 text-xs">
        <div>
          <label htmlFor="from" className="block text-muted-foreground font-medium mb-1">
            From
          </label>
          <Input id="from" name="from" type="date" defaultValue={from} className="h-8 text-xs" />
        </div>
        <div>
          <label htmlFor="to" className="block text-muted-foreground font-medium mb-1">
            To
          </label>
          <Input id="to" name="to" type="date" defaultValue={to} className="h-8 text-xs" />
        </div>
        <div className="min-w-36">
          <label htmlFor="userId" className="block text-muted-foreground font-medium mb-1">
            User
          </label>
          <NativeSelect id="userId" name="userId" defaultValue={userId} className="h-8 text-xs">
            <option value="">All users</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user.name || m.user.email}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <label htmlFor="action" className="block text-muted-foreground font-medium mb-1">
            Action
          </label>
          <Input
            id="action"
            name="action"
            placeholder="e.g. journal.create"
            defaultValue={action}
            className="h-8 text-xs w-36"
          />
        </div>
        <div>
          <label htmlFor="entityType" className="block text-muted-foreground font-medium mb-1">
            Entity
          </label>
          <Input
            id="entityType"
            name="entityType"
            placeholder="e.g. document"
            defaultValue={entityType}
            className="h-8 text-xs w-32"
          />
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" className="h-8 text-xs">
            Filter
          </Button>
          {hasFilters && (
            <Link
              href={`/c/${companyId}/settings/audit-log`}
              className="text-xs text-muted-foreground hover:underline"
            >
              Clear
            </Link>
          )}
        </div>
      </form>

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
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center py-6 text-sm text-muted-foreground">
                  No audit log entries match the filter criteria.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.id} className="align-top">
                  <TableCell className="text-xs whitespace-nowrap">
                    {formatDate(r.at, company.dateFormat)} {r.at.toISOString().slice(11, 19)}
                  </TableCell>
                  <TableCell>{nameOf(r.userId)}</TableCell>
                  <TableCell className="whitespace-normal">
                    {r.summary}
                    <div className="font-mono text-[0.7rem] text-muted-foreground">
                      {r.action} • {r.entityType}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <Changes oldValue={r.oldValue} newValue={r.newValue} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
