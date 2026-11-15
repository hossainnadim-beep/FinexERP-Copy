import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getClosingSettings } from "@/ledger/closing";
import { formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { ClosingForm } from "./closing-form";

export const metadata = { title: "Closing date" };

export default async function ClosingPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  const [company, closing] = await Promise.all([getCompany(actor), getClosingSettings(actor)]);
  return (
    <>
      <PageHeader
        title="Closing date"
        description="Close the books after a period has been reviewed or audited, so that it cannot change by accident."
      />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle data-testid="closing-status">
            {closing.closingDate ? `Books are closed up to ${formatISODate(closing.closingDate, company.dateFormat)}` : "The books are open"}
          </CardTitle>
          <CardDescription>
            Posting, editing or voiding anything dated on or before the closing date needs an Admin, the closing password and a reason. Every override is written to the audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {can(actor.role, "closing.manage") ? (
            <ClosingForm companyId={companyId} closingDate={closing.closingDate} hasPassword={closing.hasPassword} />
          ) : (
            <p className="text-sm text-muted-foreground">Only an Admin can change the closing date.</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
