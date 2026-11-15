import { withCompany } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { getPack } from "@/localisation";
import { createAccountsFromTemplate } from "@/modules/accounts/service";
import { writeAudit } from "@/modules/audit/service";

/**
 * Optional feature switches (CLAUDE.md L0). All OFF by default.
 *  - Switching ON creates the feature's accounts and applies from the given
 *    date forward only; it never touches existing transactions (L0.4).
 *  - Switching OFF affects future transactions only; accounts, balances and
 *    history are kept (L0.5).
 *  - A feature that needs another (VDS needs VAT) cannot be ON without it.
 */

const parseDate = (iso: string): Date => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw validation("Enter a valid date.");
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) throw validation("Enter a valid date.");
  return d;
};

export async function listFeatures(actor: Actor) {
  assertCan(actor, "company.view");
  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId } });
    const rows = await tx.companyFeature.findMany({ where: { companyId: actor.companyId } });
    return getPack(company.countryPack).features.map((f) => {
      const row = rows.find((r) => r.feature === f.code);
      return {
        code: f.code,
        name: f.name,
        description: f.description,
        requires: f.requires,
        enabled: row?.enabled ?? false,
        enabledFrom: row?.enabledFrom ?? null,
        disabledFrom: row?.disabledFrom ?? null,
      };
    });
  });
}

/** True when the feature is ON for the company. Core code asks this before showing any tax field. */
export async function isFeatureEnabled(actor: Actor, code: string): Promise<boolean> {
  const row = await withCompany(actor.companyId, (tx) =>
    tx.companyFeature.findUnique({ where: { companyId_feature: { companyId: actor.companyId, feature: code } } }),
  );
  return row?.enabled ?? false;
}

export async function setFeature(actor: Actor, code: string, enabled: boolean, effectiveDate: string) {
  assertCan(actor, "features.manage");
  const date = parseDate(effectiveDate);
  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId } });
    const pack = getPack(company.countryPack);
    const feature = pack.features.find((f) => f.code === code);
    if (!feature) throw validation("This feature is not available for the company's country pack.");

    const rows = await tx.companyFeature.findMany({ where: { companyId: actor.companyId } });
    const isOn = (c: string) => rows.find((r) => r.feature === c)?.enabled ?? false;
    if (isOn(code) === enabled) throw validation(`${feature.name} is already ${enabled ? "on" : "off"}.`);

    const key = { companyId_feature: { companyId: actor.companyId, feature: code } };
    if (enabled) {
      const missing = feature.requires.filter((r) => !isOn(r));
      if (missing.length > 0) {
        const names = missing.map((m) => pack.features.find((f) => f.code === m)?.name ?? m).join(", ");
        throw validation(`Switch on ${names} first.`);
      }
      await tx.companyFeature.upsert({
        where: key,
        create: { companyId: actor.companyId, feature: code, enabled: true, enabledFrom: date },
        update: { enabled: true, enabledFrom: date, disabledFrom: null },
      });
      const accounts = await createAccountsFromTemplate(tx, actor.companyId, company.homeCurrency, feature.accounts);
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "feature.enable",
        entityType: "feature",
        entityId: code,
        summary: `Switched on ${feature.name} from ${effectiveDate}; created ${accounts.length} account(s)`,
        oldValue: { enabled: false },
        newValue: { enabled: true, enabledFrom: effectiveDate, accountsCreated: accounts.map((a) => a.code) },
      });
    } else {
      const dependants = pack.features.filter((f) => f.requires.includes(code) && isOn(f.code));
      if (dependants.length > 0) {
        throw validation(`Switch off ${dependants.map((d) => d.name).join(", ")} first.`);
      }
      // Accounts, balances and past postings are deliberately left untouched.
      await tx.companyFeature.update({ where: key, data: { enabled: false, disabledFrom: date } });
      await writeAudit(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        action: "feature.disable",
        entityType: "feature",
        entityId: code,
        summary: `Switched off ${feature.name} from ${effectiveDate}`,
        oldValue: { enabled: true },
        newValue: { enabled: false, disabledFrom: effectiveDate },
      });
    }
  });
}
