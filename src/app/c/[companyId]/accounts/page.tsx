import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { can } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { listAccounts } from "@/modules/accounts/service";
import { ToggleActiveButton } from "./account-row-actions";

export const metadata = { title: "Chart of Accounts" };

export default async function AccountsPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ inactive?: string }>;
}) {
  const { companyId } = await params;
  const showInactive = (await searchParams).inactive === "1";
  const { actor } = await requireActor(companyId);
  const accounts = await listAccounts(actor, { includeInactive: showInactive });
  const canManage = can(actor.role, "accounts.manage");
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const depth = (a: (typeof accounts)[number]) => {
    let d = 0;
    for (let p = a.parentId; p && byId.has(p) && d < 20; p = byId.get(p)!.parentId) d++;
    return d;
  };
  const base = `/c/${companyId}/accounts`;

  return (
    <>
      <PageHeader title="Chart of Accounts" description={`${accounts.length} accounts. Accounts are never deleted: an unused account is made inactive.`}>
        <Link href={showInactive ? base : `${base}?inactive=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          {showInactive ? "Hide inactive" : "Show inactive"}
        </Link>
        {canManage ? (
          <Link href={`${base}/new`} className={buttonVariants({ size: "sm" })}>New account</Link>
        ) : null}
      </PageHeader>
      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-20">Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Type / detail type</TableHead>
              <TableHead>Statement line</TableHead>
              <TableHead className="text-right">{canManage ? "Action" : ""}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.id} className={a.isActive ? "" : "text-muted-foreground"} data-testid={`account-${a.code}`}>
                <TableCell className="font-mono text-xs">{a.code}</TableCell>
                <TableCell className="whitespace-normal">
                  <span style={{ paddingLeft: `${depth(a) * 1.25}rem` }} className="inline-flex flex-wrap items-center gap-1.5">
                    {canManage ? (
                      <Link href={`${base}/${a.id}`} className="font-medium hover:underline">{a.name}</Link>
                    ) : (
                      <span className="font-medium">{a.name}</span>
                    )}
                    {a.systemRole ? <Badge variant="secondary">System</Badge> : null}
                    {a.isContra ? <Badge variant="outline">Contra</Badge> : null}
                    {!a.isActive ? <Badge variant="outline">Inactive</Badge> : null}
                  </span>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {a.accountType.name}
                  <div className="text-xs text-muted-foreground">{a.detailType.name}</div>
                </TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">
                  {a.lineItem.label}
                  {a.isCurrent === null ? "" : a.isCurrent ? " · current" : " · non-current"}
                </TableCell>
                <TableCell className="text-right">
                  {canManage && !a.systemRole ? (
                    <ToggleActiveButton companyId={companyId} accountId={a.id} isActive={a.isActive} />
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
