"use server";

import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { requireUser } from "@/lib/session";
import { createCompany } from "@/modules/companies/service";

export async function createCompanyAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  let companyId = "";
  const state = await runAction(async () => {
    const company = await createCompany(user.id, {
      name: text(form, "name"),
      countryPack: text(form, "countryPack"),
      fiscalYearStartMonth: text(form, "fiscalYearStartMonth") || undefined,
      homeCurrency: text(form, "homeCurrency") || undefined,
    });
    companyId = company.id;
  });
  if (state.error) return state;
  redirect(`/c/${companyId}`);
}
