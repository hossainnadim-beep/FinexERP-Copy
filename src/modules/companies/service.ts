import { z } from "zod";
import { prisma, setCompanyScope, withCompany } from "@/lib/db";
import { forbidden, notFound, validation } from "@/lib/errors";
import { DATE_FORMATS } from "@/lib/format";
import { assertCan, type Actor } from "@/lib/rbac";
import { getPack } from "@/localisation";
import { createAccountsFromTemplate } from "@/modules/accounts/service";
import { REQUIRED_SYSTEM_ROLES } from "@/modules/accounts/reference-data";
import { firstIssue } from "@/modules/auth/service";
import { diff, writeAudit } from "@/modules/audit/service";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const createCompanySchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(160),
  countryPack: z.string().min(1),
  homeCurrency: z.string().trim().length(3, "Currency must be a 3-letter code").toUpperCase().optional(),
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12).optional(),
});
export type CreateCompanyInput = z.input<typeof createCompanySchema>;

const CASHFLOW_POLICY = z.enum(["OPERATING", "INVESTING", "FINANCING"]);

const settingsSchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(160),
  legalName: optionalText(200),
  address: optionalText(500),
  phone: optionalText(50),
  email: optionalText(200),
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12),
  accountingMethod: z.enum(["ACCRUAL", "CASH"]),
  numberFormat: z.enum(["INTERNATIONAL", "SOUTH_ASIAN"]),
  dateFormat: z.enum(DATE_FORMATS),
  expenseAnalysis: z.enum(["FUNCTION", "NATURE"]),
  ociPresentation: z.enum(["SINGLE_STATEMENT", "TWO_STATEMENTS"]),
  interestPaidClass: CASHFLOW_POLICY,
  interestReceivedClass: CASHFLOW_POLICY,
  dividendsReceivedClass: CASHFLOW_POLICY,
  dividendsPaidClass: CASHFLOW_POLICY,
  // Registration details: optional at all times (L0.3)
  bin: optionalText(50),
  etin: optionalText(50),
  rjscNo: optionalText(50),
  tradeLicence: optionalText(80),
  vatCircle: optionalText(120),
  taxCircle: optionalText(120),
});
export type CompanySettingsInput = z.input<typeof settingsSchema>;

/**
 * Create a company inside the user's organization. The creator becomes its
 * Admin, and the Chart of Accounts (including all system accounts) is created
 * from the localisation pack in the same transaction.
 */
export async function createCompany(userId: string, input: CreateCompanyInput) {
  const parsed = createCompanySchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const data = parsed.data;

  let pack;
  try {
    pack = getPack(data.countryPack);
  } catch {
    throw validation("Unknown country pack.");
  }
  const missing = REQUIRED_SYSTEM_ROLES.filter((r) => !pack.coaTemplate.some((a) => a.systemRole === r));
  if (missing.length > 0) throw new Error(`Pack ${pack.code} lacks system accounts: ${missing.join(", ")}`);

  const ownerOf = await prisma.orgMembership.findFirst({ where: { userId, role: "OWNER" } });
  if (!ownerOf) throw forbidden("Only the owner of an organization can create companies.");

  return prisma.$transaction(
    async (tx) => {
      const company = await tx.company.create({
        data: {
          organizationId: ownerOf.organizationId,
          name: data.name,
          countryPack: pack.code,
          homeCurrency: data.homeCurrency ?? pack.defaults.homeCurrency,
          fiscalYearStartMonth: data.fiscalYearStartMonth ?? pack.defaults.fiscalYearStartMonth,
          numberFormat: pack.defaults.numberFormat,
          dateFormat: pack.defaults.dateFormat,
        },
      });
      await tx.membership.create({ data: { userId, companyId: company.id, role: "ADMIN" } });
      await setCompanyScope(tx, company.id);
      const accounts = await createAccountsFromTemplate(tx, company.id, company.homeCurrency, pack.coaTemplate);
      await writeAudit(tx, {
        companyId: company.id,
        userId,
        action: "company.create",
        entityType: "company",
        entityId: company.id,
        summary: `Created company ${company.name} with ${accounts.length} accounts (${pack.name} template)`,
        newValue: { name: company.name, countryPack: pack.code, homeCurrency: company.homeCurrency },
      });
      return company;
    },
    { timeout: 60_000 },
  );
}

/** Companies the user can open, with their role in each (accountant view). */
export async function listCompaniesForUser(userId: string) {
  const memberships = await prisma.membership.findMany({
    where: { userId, isActive: true },
    include: { company: true },
    orderBy: { company: { name: "asc" } },
  });
  return memberships.map((m) => ({ company: m.company, role: m.role }));
}

/**
 * The ONLY way to obtain an Actor. Confirms the user is an active member of
 * the company; otherwise the company is reported as not found, so its
 * existence is not revealed to outsiders.
 */
export async function getActor(userId: string, companyId: string): Promise<Actor> {
  if (!z.uuid().safeParse(companyId).success) throw notFound("Company not found.");
  const membership = await prisma.membership.findUnique({
    where: { userId_companyId: { userId, companyId } },
  });
  if (!membership || !membership.isActive) throw notFound("Company not found.");
  return { userId, companyId, role: membership.role };
}

export async function getCompany(actor: Actor) {
  assertCan(actor, "company.view");
  const company = await prisma.company.findUnique({ where: { id: actor.companyId } });
  if (!company) throw notFound("Company not found.");
  return company;
}

export async function updateCompanySettings(actor: Actor, input: CompanySettingsInput) {
  assertCan(actor, "company.settings.edit");
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  return withCompany(actor.companyId, async (tx) => {
    const before = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId } });
    const after = await tx.company.update({ where: { id: actor.companyId }, data: parsed.data });
    const d = diff(before, after);
    delete d.oldValue.updatedAt;
    delete d.newValue.updatedAt;
    if (Object.keys(d.newValue).length > 0) {
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "company.settings.update",
        entityType: "company",
        entityId: actor.companyId,
        summary: `Changed company settings: ${Object.keys(d.newValue).join(", ")}`,
        oldValue: d.oldValue,
        newValue: d.newValue,
      });
    }
    return after;
  });
}
