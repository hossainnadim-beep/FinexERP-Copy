import { describe, expect, it } from "vitest";
import { login, registerUser } from "@/modules/auth/service";
import { createCompany, getActor, listCompaniesForUser } from "@/modules/companies/service";
import { addMember, listMembers, updateMember } from "@/modules/users/service";
import { expectAppError, makeCompany, makeMember, TEST_PASSWORD, uniqueEmail } from "../../../../tests/helpers/fixtures";

describe("company users", () => {
  it("the creator of a company is its Admin", async () => {
    const { actor, userId } = await makeCompany();
    expect(actor.role).toBe("ADMIN");
    const members = await listMembers(actor);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ userId, role: "ADMIN", isActive: true });
  });

  it("adds a new user with a temporary password; they can log in and see only that company", async () => {
    const { actor, company } = await makeCompany();
    const email = uniqueEmail("staff");
    await addMember(actor, { email, name: "Karim", role: "STANDARD", password: TEST_PASSWORD });
    const { userId } = await login(email, TEST_PASSWORD);
    const companies = await listCompaniesForUser(userId);
    expect(companies).toEqual([expect.objectContaining({ role: "STANDARD", company: expect.objectContaining({ id: company.id }) })]);
    // A user added to a client company does not own an organization, so cannot create companies.
    await expectAppError(createCompany(userId, { name: "Mine", countryPack: "BD" }), "FORBIDDEN");
  });

  it("adds an existing user (e.g. the firm's accountant) to a second company with a different role", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    const accountant = await makeMember(a.actor, "ACCOUNTANT");
    const user = (await listMembers(a.actor)).find((m) => m.userId === accountant.userId)!.user;
    await addMember(b.actor, { email: user.email, role: "VIEW_ONLY" });
    expect((await getActor(accountant.userId, a.company.id)).role).toBe("ACCOUNTANT");
    expect((await getActor(accountant.userId, b.company.id)).role).toBe("VIEW_ONLY");
    await expectAppError(addMember(b.actor, { email: user.email, role: "ADMIN" }), "CONFLICT");
  });

  it("validates new users", async () => {
    const { actor } = await makeCompany();
    await expectAppError(addMember(actor, { email: uniqueEmail(), role: "STANDARD", password: TEST_PASSWORD }), "VALIDATION", "Name");
    await expectAppError(addMember(actor, { email: uniqueEmail(), name: "X", role: "STANDARD", password: "short" }), "VALIDATION", "temporary password");
    await expectAppError(addMember(actor, { email: "nope", name: "X", role: "STANDARD", password: TEST_PASSWORD }), "VALIDATION");
  });

  it("changing a role takes effect immediately; a deactivated user loses access", async () => {
    const { actor, company } = await makeCompany();
    const viewer = await makeMember(actor, "VIEW_ONLY");
    const membership = (await listMembers(actor)).find((m) => m.userId === viewer.userId)!;

    await updateMember(actor, membership.id, { role: "ACCOUNTANT" });
    expect((await getActor(viewer.userId, company.id)).role).toBe("ACCOUNTANT");

    await updateMember(actor, membership.id, { isActive: false });
    await expectAppError(getActor(viewer.userId, company.id), "NOT_FOUND");
    expect(await listCompaniesForUser(viewer.userId)).toEqual([]);
  });

  it("a company always keeps at least one active Admin", async () => {
    const { actor } = await makeCompany();
    const own = (await listMembers(actor))[0];
    await expectAppError(updateMember(actor, own.id, { role: "ACCOUNTANT" }), "VALIDATION", "at least one active Admin");
    await expectAppError(updateMember(actor, own.id, { isActive: false }), "VALIDATION", "at least one active Admin");

    const second = await makeMember(actor, "ADMIN");
    await updateMember(second, own.id, { role: "ACCOUNTANT" }); // now allowed
    const secondMembership = (await listMembers(second)).find((m) => m.userId === second.userId)!;
    await expectAppError(updateMember(second, secondMembership.id, { isActive: false }), "VALIDATION");
  });

  it("a membership in another company cannot be changed from here", async () => {
    const a = await makeCompany();
    const b = await makeCompany();
    const bMembership = (await listMembers(b.actor))[0];
    await expectAppError(updateMember(a.actor, bMembership.id, { role: "VIEW_ONLY" }), "NOT_FOUND");
  });

  it("one firm owner can run several client companies from one login", async () => {
    const email = uniqueEmail("firm");
    const { userId } = await registerUser({ name: "Firm", email, password: TEST_PASSWORD, organizationName: "Books & Co" });
    await createCompany(userId, { name: "Client B", countryPack: "BD" });
    await createCompany(userId, { name: "Client A", countryPack: "GENERIC" });
    const list = await listCompaniesForUser(userId);
    expect(list.map((c) => [c.company.name, c.role])).toEqual([["Client A", "ADMIN"], ["Client B", "ADMIN"]]);
  });
});
