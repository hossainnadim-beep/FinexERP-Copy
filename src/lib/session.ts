import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AppError } from "@/lib/errors";
import { can, type Actor, type Permission } from "@/lib/rbac";
import { getUserBySessionToken, type SessionUser } from "@/modules/auth/service";
import { getActor } from "@/modules/companies/service";

/**
 * Data Access Layer for the web app. Every page and every server action goes
 * through `requireUser()` / `requireActor()`; nothing trusts the browser.
 */
const COOKIE = "finex_session";

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function readSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(COOKIE)?.value;
}

export async function clearSessionCookie() {
  (await cookies()).delete(COOKIE);
}

export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  return getUserBySessionToken(await readSessionToken());
});

export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** The signed-in user's Actor for a company, or a 404 if they are not a member. */
export const requireActor = cache(async (companyId: string): Promise<{ user: SessionUser; actor: Actor }> => {
  const user = await requireUser();
  try {
    return { user, actor: await getActor(user.id, companyId) };
  } catch (e) {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
});

/** For pages: a signed-in member who lacks the permission gets a 404, not an error page. */
export function requirePagePermission(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) notFound();
}
