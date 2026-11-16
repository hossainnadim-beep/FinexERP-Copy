import { withCompany, type Prisma, type Tx } from "@/lib/db";
import { validation } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac";
import { parseISODate } from "@/ledger/dates";
import { currencyDecimals, Decimal, parseAmount, sum, ZERO } from "@/ledger/money";
import { taxFeatureActiveOn } from "./common";
import { calculateLineTax, type ComponentRate } from "./engine/calculate";
import { resolveRates } from "./engine/rates";

/**
 * Applies the optional VAT / SD engine to ONE document (CLAUDE.md L2).
 *
 * Sales (OUTPUT):
 *   Invoice        Dr AR gross | Cr Revenue net, Cr Output VAT Payable, Cr SD Payable
 *   Credit note    the mirror image
 * Purchases (INPUT):
 *   Bill           Dr Expense (net + SD + non-rebatable VAT), Dr Input VAT Receivable (rebatable VAT) | Cr AP gross
 *   Vendor credit  the mirror image
 *
 * With VAT off for the document date, nothing here runs and the document posts
 * exactly as it did before Phase 6 (L0.1). Tax is optional per line (L0.2): a
 * line with no tax code carries no tax and never blocks saving.
 */

export type TaxSide = "SALES" | "PURCHASES";
export type PriceMode = "EXCLUSIVE" | "INCLUSIVE";

export interface TaxLineInput {
  taxCodeId?: string | null;
  /** The amount typed on the line: quantity × rate, or the amount of a category line. */
  amount: Decimal;
  quantity: Decimal;
  /** Purchase lines: is the VAT rebatable? Defaults to the tax code's setting. */
  rebatable?: boolean | null;
}

export interface TaxedLine {
  taxCodeId: string | null;
  net: Decimal;
  sd: Decimal;
  vat: Decimal;
  gross: Decimal;
  vatRate: ComponentRate | null;
  sdRate: ComponentRate | null;
  rebatable: boolean;
}

export interface TaxedDocument {
  priceMode: PriceMode;
  lines: TaxedLine[];
  gross: Decimal;
  vat: Decimal;
  sd: Decimal;
}

export interface TaxAccounts {
  outputVat: string | null;
  sdPayable: string | null;
  inputVat: string | null;
}

async function systemAccounts(tx: Tx, companyId: string): Promise<TaxAccounts> {
  const rows = await tx.account.findMany({
    where: { companyId, systemRole: { in: ["VAT_OUTPUT_PAYABLE", "SD_PAYABLE", "VAT_INPUT_RECEIVABLE"] } },
    select: { id: true, systemRole: true },
  });
  const by = (r: string) => rows.find((x) => x.systemRole === r)?.id ?? null;
  return { outputVat: by("VAT_OUTPUT_PAYABLE"), sdPayable: by("SD_PAYABLE"), inputVat: by("VAT_INPUT_RECEIVABLE") };
}

/**
 * Compute the tax of a document. Returns null when no tax applies (VAT off for
 * the date, or no line has a tax code), so callers keep their old behaviour.
 * `keepCodeIds`: tax codes already on the document stay usable after being deactivated.
 */
export async function computeDocumentTax(
  tx: Tx,
  companyId: string,
  opts: {
    side: TaxSide;
    date: string;
    currency: string;
    priceMode?: PriceMode | null;
    lines: TaxLineInput[];
    keepCodeIds?: Set<string>;
  },
): Promise<TaxedDocument | null> {
  const date = parseISODate(opts.date, "date");
  const coded = opts.lines.some((l) => l.taxCodeId);
  const active = await taxFeatureActiveOn(tx, companyId, "VAT", date);
  if (!active) {
    if (coded) throw validation("VAT is not switched on for this date. Remove the tax codes from the lines.");
    return null;
  }
  if (!coded) return null;

  const settings = await tx.taxSettings.findUnique({ where: { companyId } });
  const priceMode: PriceMode = opts.priceMode ?? settings?.defaultPriceMode ?? "EXCLUSIVE";
  const decimals = currencyDecimals(opts.currency);
  const codes = new Map<string, Awaited<ReturnType<typeof tx.taxCode.findFirst>>>();
  const rates = new Map<string, Awaited<ReturnType<typeof resolveRates>>>();

  const lines: TaxedLine[] = [];
  for (const [i, l] of opts.lines.entries()) {
    const n = `Line ${i + 1}`;
    if (!l.taxCodeId) {
      lines.push({ taxCodeId: null, net: l.amount, sd: ZERO, vat: ZERO, gross: l.amount, vatRate: null, sdRate: null, rebatable: true });
      continue;
    }
    if (!codes.has(l.taxCodeId)) codes.set(l.taxCodeId, await tx.taxCode.findFirst({ where: { companyId, id: l.taxCodeId } }));
    const code = codes.get(l.taxCodeId);
    if (!code) throw validation(`${n}: tax code not found.`);
    if (!code.isActive && !opts.keepCodeIds?.has(code.id)) throw validation(`${n}: tax code ${code.code} is inactive.`);
    if (code.scope !== "BOTH" && code.scope !== opts.side) {
      throw validation(`${n}: tax code ${code.code} is for ${code.scope === "SALES" ? "sales" : "purchases"} only.`);
    }
    const key = `${l.taxCodeId}`;
    if (!rates.has(key)) rates.set(key, await resolveRates(tx, companyId, l.taxCodeId, date));
    const r = rates.get(key)!;
    const calc = calculateLineTax({ amount: l.amount, quantity: l.quantity, priceMode, vat: r.vat, sd: r.sd, decimals });
    lines.push({
      taxCodeId: code.id,
      net: calc.net, sd: calc.sd, vat: calc.vat, gross: calc.gross,
      vatRate: r.vat, sdRate: r.sd,
      rebatable: opts.side === "PURCHASES" ? (l.rebatable ?? code.isRebatableDefault) : true,
    });
  }
  return {
    priceMode,
    lines,
    gross: sum(lines.map((l) => l.gross)),
    vat: sum(lines.map((l) => l.vat)),
    sd: sum(lines.map((l) => l.sd)),
  };
}

/** Amount of each tax account a document moves, and what each line posts to its own account. */
export interface TaxPosting {
  /** Per line: the amount posted to the line's own account (income net; expense net + SD + non-rebatable VAT). */
  lineAmounts: Decimal[];
  /** Sales: VAT / SD owed. Purchases: rebatable VAT claimed (inputVat). */
  outputVat: Decimal;
  sdPayable: Decimal;
  inputVat: Decimal;
  accounts: TaxAccounts;
}

export async function taxPosting(tx: Tx, companyId: string, side: TaxSide, taxed: TaxedDocument): Promise<TaxPosting> {
  const accounts = await systemAccounts(tx, companyId);
  const need = (id: string | null, name: string) => {
    if (!id) throw new Error(`System account ${name} is missing`);
  };
  if (side === "SALES") {
    if (taxed.vat.greaterThan(0)) need(accounts.outputVat, "Output VAT Payable");
    if (taxed.sd.greaterThan(0)) need(accounts.sdPayable, "Supplementary Duty Payable");
    return { lineAmounts: taxed.lines.map((l) => l.net), outputVat: taxed.vat, sdPayable: taxed.sd, inputVat: ZERO, accounts };
  }
  const rebatableVat = sum(taxed.lines.filter((l) => l.rebatable).map((l) => l.vat));
  if (rebatableVat.greaterThan(0)) need(accounts.inputVat, "Input VAT Receivable");
  return {
    // SD on purchases is part of cost (Q4); non-rebatable VAT is added to the line's own account (Q3).
    lineAmounts: taxed.lines.map((l) => l.net.plus(l.sd).plus(l.rebatable ? ZERO : l.vat)),
    outputVat: ZERO, sdPayable: ZERO, inputVat: rebatableVat, accounts,
  };
}

/** Replace the stored tax rows of a document with those of its current version. */
export async function writeTaxLines(
  tx: Tx,
  p: {
    companyId: string; documentId: string; date: string; side: TaxSide; sign: 1 | -1;
    taxed: TaxedDocument | null; lineAccountIds: string[]; accounts?: TaxAccounts;
  },
) {
  await tx.documentTaxLine.deleteMany({ where: { companyId: p.companyId, documentId: p.documentId } });
  if (!p.taxed) return;
  const accounts = p.accounts ?? (await systemAccounts(tx, p.companyId));
  const taxDate = parseISODate(p.date, "date");
  const direction = p.side === "SALES" ? ("OUTPUT" as const) : ("INPUT" as const);
  const rows: Prisma.DocumentTaxLineCreateManyInput[] = [];
  for (const [i, l] of p.taxed.lines.entries()) {
    if (!l.taxCodeId) continue;
    const lineAccount = p.lineAccountIds[i];
    const vatAccount = p.side === "SALES" ? accounts.outputVat : l.rebatable ? accounts.inputVat : lineAccount;
    const common = { companyId: p.companyId, documentId: p.documentId, lineNo: i + 1, taxCodeId: l.taxCodeId, direction, sign: p.sign, isRebatable: l.rebatable, taxDate };
    // A VAT row always exists for a coded line (zero-rated and exempt lines report at 0).
    rows.push({
      ...common, component: "VAT", baseAmount: l.net.plus(l.sd), rateApplied: l.vatRate?.rate ?? ZERO,
      basis: l.vatRate?.basis ?? "PERCENT", amount: l.vat, accountId: vatAccount ?? lineAccount,
    });
    if (l.sdRate) {
      rows.push({
        ...common, component: "SD", baseAmount: l.net, rateApplied: l.sdRate.rate, basis: l.sdRate.basis,
        amount: l.sd, accountId: (p.side === "SALES" ? accounts.sdPayable : lineAccount) ?? lineAccount,
      });
    }
  }
  if (rows.length) await tx.documentTaxLine.createMany({ data: rows });
}

// ───────────────────────── Live preview for the forms (read-only) ─────────────────────────

export interface TaxPreviewInput {
  side: TaxSide;
  date: string;
  priceMode?: PriceMode | null;
  lines: { taxCodeId?: string | null; quantity?: string; unitPrice?: string; amount?: string; rebatable?: boolean | null }[];
}

export interface TaxPreview {
  active: boolean;
  priceMode: PriceMode;
  lines: { net: string; sd: string; vat: string; gross: string }[];
  totals: { net: string; sd: string; vat: string; gross: string };
  error?: string;
}

/** Same engine as saving, so the figures on the form match what will be posted. Never writes. */
export async function previewDocumentTax(actor: Actor, input: TaxPreviewInput): Promise<TaxPreview> {
  assertCan(actor, input.side === "SALES" ? "sales.view" : "purchases.view");
  return withCompany(actor.companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { homeCurrency: true } });
    const dp = currencyDecimals(company.homeCurrency);
    const fmt = (d: Decimal) => d.toFixed(dp);
    const fmt0 = (d: Decimal) => d.toFixed(dp);
    const zeroResult = (error: string): TaxPreview => ({
      active: false, priceMode: "EXCLUSIVE",
      lines: input.lines.map(() => ({ net: fmt0(ZERO), sd: fmt0(ZERO), vat: fmt0(ZERO), gross: fmt0(ZERO) })),
      totals: { net: fmt0(ZERO), sd: fmt0(ZERO), vat: fmt0(ZERO), gross: fmt0(ZERO) }, error,
    });
    try {
      const amounts = input.lines.map((l) => {
        const qty = parseAmount(l.quantity ?? "1", { maxDecimals: 4 });
        const amount = l.amount !== undefined ? parseAmount(l.amount, { maxDecimals: dp }) : parseAmount(l.unitPrice ?? "", { maxDecimals: 4 }).times(qty);
        return { qty, amount: amount.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP) };
      });
      const taxed = await computeDocumentTax(tx, actor.companyId, {
        side: input.side, date: input.date, currency: company.homeCurrency, priceMode: input.priceMode,
        keepCodeIds: new Set(input.lines.map((l) => l.taxCodeId).filter((x): x is string => !!x)),
        lines: input.lines.map((l, i) => ({ taxCodeId: l.taxCodeId, amount: amounts[i].amount, quantity: amounts[i].qty, rebatable: l.rebatable })),
      });
      if (!taxed) {
        const total = sum(amounts.map((a) => a.amount));
        return { active: false, priceMode: "EXCLUSIVE", lines: amounts.map((a) => ({ net: fmt(a.amount), sd: fmt(ZERO), vat: fmt(ZERO), gross: fmt(a.amount) })), totals: { net: fmt(total), sd: fmt(ZERO), vat: fmt(ZERO), gross: fmt(total) } };
      }
      return {
        active: true, priceMode: taxed.priceMode,
        lines: taxed.lines.map((l) => ({ net: fmt(l.net), sd: fmt(l.sd), vat: fmt(l.vat), gross: fmt(l.gross) })),
        totals: { net: fmt(sum(taxed.lines.map((l) => l.net))), sd: fmt(taxed.sd), vat: fmt(taxed.vat), gross: fmt(taxed.gross) },
      };
    } catch (e) {
      return zeroResult(e instanceof Error ? e.message : "Tax could not be calculated.");
    }
  });
}
