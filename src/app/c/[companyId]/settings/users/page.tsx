import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { can, ROLE_LABELS } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { listMembers } from "@/modules/users/service";
import { AddUserForm, MemberControls } from "./user-forms";

export const metadata = { title: "Users" };

export default async function UsersPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "users.view");
  const members = await listMembers(actor);
  const canManage = can(actor.role, "users.manage");

  return (
    <>
      <PageHeader title="Users" description="People who can open this company, and what each may do." />
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-right">{canManage ? "Action" : ""}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.id} className={m.isActive ? "" : "text-muted-foreground"}>
                  <TableCell className="font-medium">{m.user.name}</TableCell>
                  <TableCell>{m.user.email}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{ROLE_LABELS[m.role]}</Badge>
                    {!m.isActive ? <Badge variant="outline" className="ml-1">No access</Badge> : null}
                  </TableCell>
                  <TableCell>
                    {canManage ? (
                      <MemberControls key={`${m.role}-${m.isActive}`} companyId={companyId} membershipId={m.id} role={m.role} isActive={m.isActive} />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="grid gap-4">
          {canManage ? (
            <Card>
              <CardHeader>
                <CardTitle>Add a user</CardTitle>
                <CardDescription>Someone who already has a login only needs an email and a role.</CardDescription>
              </CardHeader>
              <CardContent>
                <AddUserForm companyId={companyId} />
              </CardContent>
            </Card>
          ) : null}
          <Card size="sm">
            <CardHeader><CardTitle>Roles</CardTitle></CardHeader>
            <CardContent className="grid gap-1.5 text-xs text-muted-foreground">
              <p><b className="text-foreground">Admin</b> — everything, including users, settings and tax features.</p>
              <p><b className="text-foreground">Accountant</b> — Chart of Accounts and the audit log; cannot change users or settings.</p>
              <p><b className="text-foreground">Standard</b> — day-to-day entry (from Phase 3); views the Chart of Accounts.</p>
              <p><b className="text-foreground">View only</b> — can look, cannot change anything.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
