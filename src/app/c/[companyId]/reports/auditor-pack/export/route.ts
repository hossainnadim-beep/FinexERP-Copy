import { NextRequest, NextResponse } from "next/server";
import { fiscalYearStart } from "@/ledger/dates";
import { todayISO } from "@/lib/format";
import { assertCan } from "@/lib/rbac";
import { requireActor } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import type { Basis } from "@/reports/engine/ledger-lines";
import { generateAuditorPack } from "@/reports/export/auditor-pack";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  assertCan(actor, "reports.export");

  const company = await getCompany(actor);
  const searchParams = request.nextUrl.searchParams;

  const to = searchParams.get("to") || searchParams.get("asOf") || todayISO();
  const from = searchParams.get("from") || fiscalYearStart(to, company.fiscalYearStartMonth);
  const basis: Basis = searchParams.get("basis") === "CASH" ? "CASH" : "ACCRUAL";

  const buffer = await generateAuditorPack(actor, { asOf: to, from, basis });

  const safeCompanyName = company.name.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `${safeCompanyName}-Auditor-Pack-${to}.xlsx`;

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
