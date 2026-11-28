"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withCompany } from "@/lib/db";
import { requireActor } from "@/lib/session";
import { runAction, text, type FormState } from "@/lib/form-state";
import { calculateFxRevaluation, postFxRevaluation } from "@/modules/currencies/revaluation";

export async function previewRevaluationAction(
  companyId: string,
  asOfDate: string,
  closingRates: Record<string, string>,
) {
  const { actor } = await requireActor(companyId);
  return withCompany(companyId, async (tx) => {
    const preview = await calculateFxRevaluation(tx, actor, asOfDate, closingRates);
    return {
      asOfDate: preview.asOfDate,
      homeCurrency: preview.homeCurrency,
      items: preview.items.map((i) => ({
        type: i.type,
        docNo: i.docNo ?? null,
        partyName: i.partyName ?? null,
        accountCode: i.accountCode,
        accountName: i.accountName,
        currency: i.currency,
        foreignBalance: i.foreignBalance.toFixed(2),
        carryingRate: i.carryingRate.toFixed(4),
        carryingHomeBalance: i.carryingHomeBalance.toFixed(2),
        closingRate: i.closingRate.toFixed(4),
        revaluedHomeBalance: i.revaluedHomeBalance.toFixed(2),
        unrealizedGainLoss: i.unrealizedGainLoss.toFixed(2),
      })),
      totalUnrealizedGain: preview.totalUnrealizedGain.toFixed(2),
      totalUnrealizedLoss: preview.totalUnrealizedLoss.toFixed(2),
      netUnrealizedGainLoss: preview.netUnrealizedGainLoss.toFixed(2),
    };
  });
}

export async function postRevaluationAction(companyId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  let docId = "";
  const state = await runAction(async () => {
    const date = text(form, "date")!;
    const memo = text(form, "memo") || undefined;
    const ratesRaw = text(form, "ratesJson")!;
    const closingRates = JSON.parse(ratesRaw);

    const result = await postFxRevaluation(actor, {
      date,
      closingRates,
      memo,
    });
    docId = result.documentId;
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/accounting/revaluation`);
  revalidatePath(`/c/${companyId}/journals`);
  revalidatePath(`/c/${companyId}/reports`);
  redirect(`/c/${companyId}/journals/${docId}`);
}
