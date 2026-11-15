import { describe, expect, it } from "vitest";
import { getUserBySessionToken, login, logout, registerUser } from "@/modules/auth/service";
import { expectAppError, ownerDb, TEST_PASSWORD, uniqueEmail } from "../../../../tests/helpers/fixtures";

const register = (email: string, password = TEST_PASSWORD) =>
  registerUser({ name: "Rahim", email, password, organizationName: "Rahim & Co" });

describe("authentication", () => {
  it("registers a user as Owner of a new organization and signs them in", async () => {
    const email = uniqueEmail();
    const { userId, token } = await register(email.toUpperCase()); // email is normalised
    expect(await getUserBySessionToken(token)).toEqual({ id: userId, name: "Rahim", email });
    const org = await ownerDb.orgMembership.findFirstOrThrow({ where: { userId }, include: { organization: true } });
    expect(org).toMatchObject({ role: "OWNER", organization: { name: "Rahim & Co" } });
  });

  it("never stores the password or the session token in readable form", async () => {
    const email = uniqueEmail();
    const { userId, token } = await register(email);
    const user = await ownerDb.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(TEST_PASSWORD);
    const sessions = await ownerDb.session.findMany({ where: { userId } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0].tokenHash).not.toBe(token);
    expect(sessions[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects weak passwords, bad emails and duplicate emails", async () => {
    await expectAppError(register(uniqueEmail(), "short"), "VALIDATION", "at least 10");
    await expectAppError(register("not-an-email"), "VALIDATION", "valid email");
    const email = uniqueEmail();
    await register(email);
    await expectAppError(register(email), "CONFLICT");
  });

  it("logs in with the right password only, with the same error for unknown emails", async () => {
    const email = uniqueEmail();
    await register(email);
    const { token } = await login(email, TEST_PASSWORD);
    expect((await getUserBySessionToken(token))?.email).toBe(email);
    await expectAppError(login(email, "wrong-password-123"), "UNAUTHENTICATED", "Incorrect email or password");
    await expectAppError(login(uniqueEmail(), TEST_PASSWORD), "UNAUTHENTICATED", "Incorrect email or password");
  });

  it("rejects missing, forged, logged-out and expired sessions, and deactivated users", async () => {
    const email = uniqueEmail();
    const { userId, token } = await register(email);
    expect(await getUserBySessionToken(undefined)).toBeNull();
    expect(await getUserBySessionToken("forged-token")).toBeNull();

    const second = await login(email, TEST_PASSWORD);
    await logout(second.token);
    expect(await getUserBySessionToken(second.token)).toBeNull();
    expect(await getUserBySessionToken(token)).not.toBeNull(); // other session unaffected

    await ownerDb.session.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await getUserBySessionToken(token)).toBeNull();

    const third = await login(email, TEST_PASSWORD);
    await ownerDb.user.update({ where: { id: userId }, data: { isActive: false } });
    expect(await getUserBySessionToken(third.token)).toBeNull();
    await expectAppError(login(email, TEST_PASSWORD), "UNAUTHENTICATED");
  });
});
