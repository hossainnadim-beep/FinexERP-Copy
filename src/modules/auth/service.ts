import { createHash, randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AppError, conflict, isUniqueViolation, validation } from "@/lib/errors";

/**
 * Email/password authentication with server-side sessions.
 *  - Passwords are hashed with Argon2id; the plain password is never stored.
 *  - The browser holds a random session token in an httpOnly cookie; the
 *    database stores only its SHA-256 hash, so a database leak cannot be
 *    replayed as a login.
 */

export const SESSION_DAYS = 14;

const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  password: z.string().min(10, "Password must be at least 10 characters").max(200),
  organizationName: z.string().trim().min(1, "Firm or business name is required").max(160),
});

export type RegisterInput = z.input<typeof registerSchema>;

export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Invalid input";
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password); // Argon2id with library defaults
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await prisma.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

/** Create a user together with their own organization (they become its Owner). */
export async function registerUser(input: RegisterInput) {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) throw validation(firstIssue(parsed.error));
  const { name, email, password, organizationName } = parsed.data;
  const passwordHash = await hashPassword(password);
  try {
    const user = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { name, email, passwordHash } });
      const org = await tx.organization.create({ data: { name: organizationName } });
      await tx.orgMembership.create({ data: { userId: u.id, organizationId: org.id, role: "OWNER" } });
      return u;
    });
    const session = await createSession(user.id);
    return { userId: user.id, ...session };
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("An account with this email already exists.");
    throw e;
  }
}

export async function login(email: string, password: string) {
  const invalid = new AppError("UNAUTHENTICATED", "Incorrect email or password.");
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user || !user.isActive) {
    // Still spend the hashing time, so response time does not reveal which emails exist.
    await hashPassword(password);
    throw invalid;
  }
  if (!(await verifyPassword(user.passwordHash, password))) throw invalid;
  const session = await createSession(user.id);
  return { userId: user.id, ...session };
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

/** Resolve a session token to its user, or null if missing / expired / deactivated. */
export async function getUserBySessionToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt <= new Date() || !session.user.isActive) return null;
  const { id, name, email } = session.user;
  return { id, name, email };
}

export async function logout(token: string | undefined): Promise<void> {
  if (!token) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}
