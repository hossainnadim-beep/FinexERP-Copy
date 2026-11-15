import { AppError } from "@/lib/errors";

/** Result of a server action, shown by the form that called it. */
export type FormState = {
  error?: string;
  ok?: string;
  /** Error code, so a form can react (e.g. ask for the closing-date override). */
  code?: string;
};

/**
 * Run a server action body. Expected errors (validation, permission, …) come
 * back as a message for the form; anything else is a bug and is re-thrown.
 */
export async function runAction(fn: () => Promise<string | void>): Promise<FormState> {
  try {
    const ok = await fn();
    return ok ? { ok } : {};
  } catch (e) {
    if (e instanceof AppError) return { error: e.message, code: e.code };
    throw e;
  }
}

export const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
