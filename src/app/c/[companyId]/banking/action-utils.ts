import { revalidatePath } from "next/cache";
import { text } from "@/lib/form-state";

export const json = <T,>(form: FormData, key: string): T[] => {
  try {
    const v = JSON.parse(text(form, key));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
export function closingOverride(form: FormData) {
  const password = text(form, "closingPassword");
  const reason = text(form, "closingReason");
  return password || reason ? { password, reason } : null;
}
export function refresh(companyId: string) {
  revalidatePath(`/c/${companyId}`, "layout");
}

