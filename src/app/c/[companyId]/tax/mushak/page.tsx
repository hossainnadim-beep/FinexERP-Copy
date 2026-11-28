import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { requireActor, requirePagePermission } from "@/lib/session";

export const metadata = { title: "Statutory Mushak Forms & Registers" };

export default async function MushakIndexPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const base = `/c/${companyId}/tax/mushak`;
  const currentMonth = new Date().toISOString().slice(0, 7);

  const mushakCards = [
    {
      code: "Mushak 9.1",
      name: "Monthly VAT Return (মূল্য সংযোজন কর দাখিলপত্র)",
      rule: "Rule 47(1) · Value Added Tax and Supplementary Duty Act, 2012",
      description:
        "Statutory 12-part monthly VAT return covering supplies, purchases, rebatable tax, increasing/decreasing adjustments, and net payable/credit with ledger drill-down.",
      href: `${base}/9-1?period=${currentMonth}`,
      badge: "Primary Return",
      primary: true,
    },
    {
      code: "Mushak 6.1",
      name: "Purchase Register (ক্রয় হিসাব পুস্তক)",
      rule: "Rule 40(1) · Raw materials, goods, and service purchases",
      description:
        "Statutory log of all purchase invoices, Bills of Entry, supplier BINs, rebatable input VAT, and non-rebatable tax.",
      href: `${base}/6-1`,
      badge: "Register",
    },
    {
      code: "Mushak 6.2",
      name: "Sales Register (বিক্রয় হিসাব পুস্তক)",
      rule: "Rule 40(1) · Finished goods, merchandise, and service supplies",
      description:
        "Statutory log of all outgoing sales, Mushak 6.3 invoice references, customer BINs, output VAT, and supplementary duty.",
      href: `${base}/6-2`,
      badge: "Register",
    },
    {
      code: "Mushak 6.3",
      name: "Tax Invoice (কর চালানপত্র)",
      rule: "Rule 40(1) · Issued at or before the time of delivery",
      description:
        "Printable statutory VAT invoice featuring company BIN, buyer BIN, H.S. code descriptions, SD, VAT, and carrier info.",
      href: `/c/${companyId}/sales`,
      badge: "Transaction Invoice",
      buttonText: "Go to Sales to Print 6.3",
    },
    {
      code: "Mushak 6.6",
      name: "VDS Certificate (উৎসে কর কর্তন সনদপত্র)",
      rule: "Rule 40(1) & 40(2) · Deduction at source certificate",
      description:
        "Official withholding certificate for VAT deducted at source from suppliers, linked with Treasury deposit challans.",
      href: `/c/${companyId}/tax/certificates?status=COMPLETE&side=issued`,
      badge: "Withholding Certificate",
      buttonText: "View Issued Certificates",
    },
  ];

  return (
    <>
      <PageHeader
        title="Statutory Mushak Forms &amp; Registers"
        description="Official tax returns, registers, and invoices prescribed under the Bangladesh Value Added Tax and Supplementary Duty Act, 2012."
      >
        <Link href={`/c/${companyId}/tax/settlement`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          VAT Settlement Workbench
        </Link>
        <Link href={`${base}/9-1?period=${currentMonth}`} className={buttonVariants({ size: "sm" })}>
          Open Mushak 9.1 Return
        </Link>
      </PageHeader>

      <div className="grid gap-6 md:grid-cols-2">
        {mushakCards.map((card) => (
          <div
            key={card.code}
            className={`flex flex-col justify-between rounded-lg border bg-card p-6 shadow-sm ${
              card.primary ? "border-primary/50 ring-1 ring-primary/20" : ""
            }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-primary">{card.code}</span>
                <span className="rounded bg-muted px-2 py-0.5 text-[0.7rem] font-medium text-muted-foreground">
                  {card.badge}
                </span>
              </div>
              <h3 className="mt-2 text-base font-semibold">{card.name}</h3>
              <p className="mt-1 text-xs text-muted-foreground font-medium">{card.rule}</p>
              <p className="mt-3 text-sm text-muted-foreground">{card.description}</p>
            </div>

            <div className="mt-6 border-t pt-4">
              <Link
                href={card.href}
                className={buttonVariants({
                  variant: card.primary ? "default" : "outline",
                  size: "sm",
                })}
              >
                {card.buttonText || `Open ${card.code}`}
              </Link>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
