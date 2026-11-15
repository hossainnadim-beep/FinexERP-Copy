"use server";

import { redirect } from "next/navigation";
import { runAction, text, type FormState } from "@/lib/form-state";
import { clearSessionCookie, readSessionToken, setSessionCookie } from "@/lib/session";
import { login, logout, registerUser } from "@/modules/auth/service";

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  const state = await runAction(async () => {
    const session = await login(text(form, "email"), text(form, "password"));
    await setSessionCookie(session.token, session.expiresAt);
  });
  if (state.error) return state;
  redirect("/companies");
}

export async function registerAction(_prev: FormState, form: FormData): Promise<FormState> {
  const state = await runAction(async () => {
    const session = await registerUser({
      name: text(form, "name"),
      email: text(form, "email"),
      password: text(form, "password"),
      organizationName: text(form, "organizationName"),
    });
    await setSessionCookie(session.token, session.expiresAt);
  });
  if (state.error) return state;
  redirect("/companies");
}

export async function logoutAction(): Promise<void> {
  await logout(await readSessionToken());
  await clearSessionCookie();
  redirect("/login");
}
