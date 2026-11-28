"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import { runAction, text, type FormState } from "@/lib/form-state";
import { createStockCountAdjustment, createNrvWriteDown } from "@/modules/inventory/adjustments";

export async function stockAdjustmentAction(companyId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireActor(companyId);
  const state = await runAction(async () => {
    const mode = text(form, "mode");
    const itemId = text(form, "itemId");
    const date = text(form, "date");
    const reason = text(form, "reason");

    if (mode === "NRV") {
      await createNrvWriteDown(actor, {
        itemId,
        date,
        writeDownAmount: text(form, "writeDownAmount"),
        reason,
      });
    } else {
      await createStockCountAdjustment(actor, {
        itemId,
        date,
        physicalCount: text(form, "physicalCount"),
        reason,
      });
    }
  });

  if (state.error) return state;
  revalidatePath(`/c/${companyId}/inventory`);
  revalidatePath(`/c/${companyId}/journals`);
  redirect(`/c/${companyId}/inventory`);
}
