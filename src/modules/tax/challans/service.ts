import { z } from "zod";
import { Decimal } from "@prisma/client/runtime/client";
import { withCompany } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate, toISODate } from "@/ledger/dates";
import { firstIssue } from "@/modules/auth/service";
import { writeAudit, diff } from "@/modules/audit/service";
import type { ChallanTaxType, ChallanStatus } from "@/generated/prisma/client";

/**
 * Standard Bangladesh National Board of Revenue (NBR) Treasury Economic Codes.
 */
export const BANGLADESH_ECONOMIC_CODES = [
  { code: "1/1133/0010/0311", label: "Value Added Tax (VAT) & VDS - General" },
  { code: "1/1133/0010/0312", label: "Supplementary Duty (SD)" },
  { code: "1/1141/0010/0111", label: "TDS / AIT - Companies and Corporate Entities" },
  { code: "1/1141/0015/0111", label: "TDS / AIT - Non-corporate / Individual Deductions" },
  { code: "1/1133/0005/0311", label: "VAT on Imports" },
] as const;

export const createChallanSchema = z.object({
  challanNo: z.string().trim().min(1, "Challan number is required").max(60),
  challanDate: z.string().trim().min(1, "Challan deposit date is required"),
  bankName: z.string().trim().min(1, "Bank name is required").max(100),
  branchName: z.string().trim().max(100).optional().nullable(),
  district: z.string().trim().max(100).optional().nullable(),
  economicCode: z.string().trim().min(1, "Economic code is required").max(60),
  taxType: z.enum(["VAT", "VDS", "TDS", "SD"]),
  taxPeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Tax period must be in YYYY-MM format"),
  amount: z.union([z.number(), z.string()]).refine((val) => {
    const n = Number(val);
    return !Number.isNaN(n) && n > 0;
  }, "Amount must be a positive number"),
  description: z.string().trim().max(500).optional().nullable(),
  status: z.enum(["DRAFT", "SUBMITTED", "VERIFIED", "VOID"]).optional().default("SUBMITTED"),
  certificateIds: z.array(z.string().uuid()).optional(),
});

export type CreateChallanInput = z.input<typeof createChallanSchema>;

export const updateChallanSchema = z.object({
  challanNo: z.string().trim().min(1).max(60).optional(),
  challanDate: z.string().trim().optional(),
  bankName: z.string().trim().min(1).max(100).optional(),
  branchName: z.string().trim().max(100).optional().nullable(),
  district: z.string().trim().max(100).optional().nullable(),
  economicCode: z.string().trim().min(1).max(60).optional(),
  taxType: z.enum(["VAT", "VDS", "TDS", "SD"]).optional(),
  taxPeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  amount: z.union([z.number(), z.string()]).refine((val) => {
    const n = Number(val);
    return !Number.isNaN(n) && n > 0;
  }, "Amount must be a positive number").optional(),
  description: z.string().trim().max(500).optional().nullable(),
  status: z.enum(["DRAFT", "SUBMITTED", "VERIFIED", "VOID"]).optional(),
});

export type UpdateChallanInput = z.input<typeof updateChallanSchema>;

export interface ChallanFilter {
  taxType?: ChallanTaxType;
  taxPeriod?: string;
  status?: ChallanStatus;
  search?: string;
}

export async function createChallan(actor: Actor, input: CreateChallanInput) {
  assertCan(actor, "tax.manage");
  const parsed = createChallanSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));

  const data = parsed.data;
  const challanDate = parseISODate(data.challanDate, "challan date");
  const amountDec = new Decimal(data.amount.toString());

  return withCompany(actor.companyId, async (tx) => {
    // Check uniqueness of challanNo + taxType within company
    const existing = await tx.treasuryChallan.findFirst({
      where: {
        companyId: actor.companyId,
        challanNo: data.challanNo,
        taxType: data.taxType,
      },
    });
    if (existing) {
      throw validation(`Treasury challan ${data.challanNo} for ${data.taxType} already exists in this company.`);
    }

    const challan = await tx.treasuryChallan.create({
      data: {
        companyId: actor.companyId,
        challanNo: data.challanNo,
        challanDate,
        bankName: data.bankName,
        branchName: data.branchName || null,
        district: data.district || null,
        economicCode: data.economicCode,
        taxType: data.taxType,
        taxPeriod: data.taxPeriod,
        amount: amountDec,
        description: data.description || null,
        status: data.status,
      },
    });

    // Link certificates if provided
    if (data.certificateIds && data.certificateIds.length > 0) {
      await tx.taxCertificate.updateMany({
        where: {
          companyId: actor.companyId,
          id: { in: data.certificateIds },
        },
        data: {
          challanId: challan.id,
          challanNo: challan.challanNo,
          challanDate,
        },
      });
    }

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "treasury_challan.create",
      entityType: "treasury_challan",
      entityId: challan.id,
      summary: `Created Treasury Challan ${challan.challanNo} (${challan.taxType}) for ${challan.amount.toFixed(2)} [${challan.taxPeriod}]`,
      newValue: {
        challanNo: challan.challanNo,
        amount: challan.amount.toString(),
        taxType: challan.taxType,
        taxPeriod: challan.taxPeriod,
        status: challan.status,
      },
    });

    return challan;
  });
}

export async function updateChallan(actor: Actor, id: string, input: UpdateChallanInput) {
  assertCan(actor, "tax.manage");
  const parsed = updateChallanSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));

  const data = parsed.data;

  return withCompany(actor.companyId, async (tx) => {
    const existing = await tx.treasuryChallan.findFirst({
      where: { id, companyId: actor.companyId },
    });
    if (!existing) throw notFound("Treasury challan not found.");
    if (existing.status === "VOID") throw validation("Cannot modify a voided treasury challan.");

    const updateData: Record<string, unknown> = {};
    if (data.challanNo !== undefined) updateData.challanNo = data.challanNo;
    if (data.challanDate !== undefined) updateData.challanDate = parseISODate(data.challanDate, "challan date");
    if (data.bankName !== undefined) updateData.bankName = data.bankName;
    if (data.branchName !== undefined) updateData.branchName = data.branchName || null;
    if (data.district !== undefined) updateData.district = data.district || null;
    if (data.economicCode !== undefined) updateData.economicCode = data.economicCode;
    if (data.taxType !== undefined) updateData.taxType = data.taxType;
    if (data.taxPeriod !== undefined) updateData.taxPeriod = data.taxPeriod;
    if (data.amount !== undefined) updateData.amount = new Decimal(data.amount.toString());
    if (data.description !== undefined) updateData.description = data.description || null;
    if (data.status !== undefined) updateData.status = data.status;

    const updated = await tx.treasuryChallan.update({
      where: { id },
      data: updateData,
    });

    // If challanNo or challanDate changed, sync to linked certificates
    if (data.challanNo !== undefined || data.challanDate !== undefined) {
      await tx.taxCertificate.updateMany({
        where: { companyId: actor.companyId, challanId: id },
        data: {
          ...(data.challanNo !== undefined ? { challanNo: data.challanNo } : {}),
          ...(data.challanDate !== undefined ? { challanDate: parseISODate(data.challanDate, "challan date") } : {}),
        },
      });
    }

    const { oldValue, newValue, changed } = diff(
      {
        challanNo: existing.challanNo,
        amount: existing.amount.toString(),
        taxType: existing.taxType,
        status: existing.status,
      },
      {
        challanNo: updated.challanNo,
        amount: updated.amount.toString(),
        taxType: updated.taxType,
        status: updated.status,
      },
    );

    if (changed) {
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "treasury_challan.update",
        entityType: "treasury_challan",
        entityId: id,
        summary: `Updated Treasury Challan ${updated.challanNo}`,
        oldValue,
        newValue,
      });
    }

    return updated;
  });
}

export async function voidChallan(actor: Actor, id: string) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    const existing = await tx.treasuryChallan.findFirst({
      where: { id, companyId: actor.companyId },
    });
    if (!existing) throw notFound("Treasury challan not found.");
    if (existing.status === "VOID") throw validation("Challan is already voided.");

    // Unlink any certificates
    await tx.taxCertificate.updateMany({
      where: { companyId: actor.companyId, challanId: id },
      data: {
        challanId: null,
      },
    });

    const voided = await tx.treasuryChallan.update({
      where: { id },
      data: { status: "VOID" },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "treasury_challan.void",
      entityType: "treasury_challan",
      entityId: id,
      summary: `Voided Treasury Challan ${existing.challanNo}`,
      oldValue: { status: existing.status },
      newValue: { status: "VOID" },
    });

    return voided;
  });
}

export async function getChallan(actor: Actor, id: string) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const challan = await tx.treasuryChallan.findFirst({
      where: { id, companyId: actor.companyId },
      include: {
        certificates: {
          include: {
            withholding: {
              include: {
                vendor: { select: { id: true, name: true } },
                customer: { select: { id: true, name: true } },
                payment: { select: { id: true, docNo: true, type: true } },
                target: { select: { id: true, docNo: true, type: true } },
              },
            },
          },
        },
        settlement: true,
      },
    });

    if (!challan) throw notFound("Treasury challan not found.");

    return {
      id: challan.id,
      challanNo: challan.challanNo,
      challanDate: toISODate(challan.challanDate),
      bankName: challan.bankName,
      branchName: challan.branchName,
      district: challan.district,
      economicCode: challan.economicCode,
      taxType: challan.taxType,
      taxPeriod: challan.taxPeriod,
      amount: challan.amount.toFixed(2),
      description: challan.description,
      status: challan.status,
      settlementId: challan.settlementId,
      settlement: challan.settlement
        ? {
            id: challan.settlement.id,
            taxPeriod: challan.settlement.taxPeriod,
            status: challan.settlement.status,
          }
        : null,
      certificates: challan.certificates.map((c) => ({
        id: c.id,
        certificateNo: c.certificateNo,
        issueDate: c.issueDate ? toISODate(c.issueDate) : null,
        status: c.status,
        kind: c.withholding.kind,
        direction: c.withholding.direction,
        amount: c.withholding.amount.toFixed(2),
        baseAmount: c.withholding.baseAmount.toFixed(2),
        rateApplied: c.withholding.rateApplied.toFixed(),
        party: c.withholding.vendor?.name ?? c.withholding.customer?.name ?? "",
        payment: c.withholding.payment,
        target: c.withholding.target,
      })),
      createdAt: challan.createdAt.toISOString(),
      updatedAt: challan.updatedAt.toISOString(),
    };
  });
}

export async function listChallans(actor: Actor, filter: ChallanFilter = {}) {
  assertCan(actor, "tax.view");
  return withCompany(actor.companyId, async (tx) => {
    const where: Record<string, unknown> = {
      companyId: actor.companyId,
    };

    if (filter.taxType) where.taxType = filter.taxType;
    if (filter.taxPeriod) where.taxPeriod = filter.taxPeriod;
    if (filter.status) where.status = filter.status;
    if (filter.search?.trim()) {
      where.OR = [
        { challanNo: { contains: filter.search.trim(), mode: "insensitive" } },
        { bankName: { contains: filter.search.trim(), mode: "insensitive" } },
        { economicCode: { contains: filter.search.trim(), mode: "insensitive" } },
      ];
    }

    const challans = await tx.treasuryChallan.findMany({
      where,
      include: {
        _count: {
          select: { certificates: true },
        },
      },
      orderBy: [{ challanDate: "desc" }, { createdAt: "desc" }],
    });

    return challans.map((c) => ({
      id: c.id,
      challanNo: c.challanNo,
      challanDate: toISODate(c.challanDate),
      bankName: c.bankName,
      branchName: c.branchName,
      district: c.district,
      economicCode: c.economicCode,
      taxType: c.taxType,
      taxPeriod: c.taxPeriod,
      amount: c.amount.toFixed(2),
      description: c.description,
      status: c.status,
      linkedCertificatesCount: c._count.certificates,
      settlementId: c.settlementId,
    }));
  });
}

export async function linkCertificatesToChallan(actor: Actor, challanId: string, certificateIds: string[]) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    const challan = await tx.treasuryChallan.findFirst({
      where: { id: challanId, companyId: actor.companyId },
    });
    if (!challan) throw notFound("Treasury challan not found.");
    if (challan.status === "VOID") throw validation("Cannot link certificates to a voided challan.");

    await tx.taxCertificate.updateMany({
      where: {
        companyId: actor.companyId,
        id: { in: certificateIds },
      },
      data: {
        challanId: challan.id,
        challanNo: challan.challanNo,
        challanDate: challan.challanDate,
      },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "treasury_challan.link_certificates",
      entityType: "treasury_challan",
      entityId: challan.id,
      summary: `Linked ${certificateIds.length} certificate(s) to Challan ${challan.challanNo}`,
    });

    return { linkedCount: certificateIds.length };
  });
}

export async function unlinkCertificateFromChallan(actor: Actor, challanId: string, certificateId: string) {
  assertCan(actor, "tax.manage");
  return withCompany(actor.companyId, async (tx) => {
    const challan = await tx.treasuryChallan.findFirst({
      where: { id: challanId, companyId: actor.companyId },
    });
    if (!challan) throw notFound("Treasury challan not found.");

    await tx.taxCertificate.updateMany({
      where: {
        companyId: actor.companyId,
        id: certificateId,
        challanId,
      },
      data: {
        challanId: null,
      },
    });

    await writeAudit(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      action: "treasury_challan.unlink_certificate",
      entityType: "treasury_challan",
      entityId: challan.id,
      summary: `Unlinked certificate ${certificateId} from Challan ${challan.challanNo}`,
    });

    return { unlinked: true };
  });
}
