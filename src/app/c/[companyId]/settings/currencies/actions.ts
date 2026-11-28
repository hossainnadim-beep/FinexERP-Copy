"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import { runAction, text, type FormState } from "@/lib/form-state";
import { setExchangeRate } from "@/modules/currencies/rates";

export async function setExchangeRateAction(companyId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    await setExchangeRate(actor, {
      fromCurrency: text(form, "fromCurrency")!,
      toCurrency: text(form, "toCurrency")!,
      rateDate: text(form, "rateDate")!,
      rate: text(form, "rate")!,
      source: text(form, "source") || undefined,
    });
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/settings/currencies`);
  return { ok: "Exchange rate saved successfully." };
}
