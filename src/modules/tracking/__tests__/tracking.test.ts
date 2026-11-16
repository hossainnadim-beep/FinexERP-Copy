import { beforeAll, describe, expect, it } from "vitest";
import { expectAppError, makeCompany } from "../../../../tests/helpers/fixtures";
import {
  createClass,
  getClass,
  listClasses,
  setClassActive,
  updateClass,
} from "../classes";
import {
  createLocation,
  getLocation,
  listLocations,
  setLocationActive,
  updateLocation,
} from "../locations";

type Ctx = Awaited<ReturnType<typeof makeCompany>>;

describe("Tracking Dimensions: Classes & Locations", () => {
  let c: Ctx;
  let other: Ctx;

  beforeAll(async () => {
    c = await makeCompany();
    other = await makeCompany();
  });

  describe("Classes", () => {
    it("creates root and child classes with proper hierarchy and fullName", async () => {
      const divisionRef = await createClass(c.actor, { name: "Commercial" });
      const division = await getClass(c.actor, divisionRef.id);
      expect(division.name).toBe("Commercial");
      expect(division.fullName).toBe("Commercial");
      expect(division.depth).toBe(0);

      const deptRef = await createClass(c.actor, { name: "Sales", parentId: division.id });
      const dept = await getClass(c.actor, deptRef.id);
      expect(dept.name).toBe("Sales");
      expect(dept.fullName).toBe("Commercial : Sales");
      expect(dept.depth).toBe(1);

      const subDeptRef = await createClass(c.actor, { name: "Field Ops", parentId: dept.id });
      const subDept = await getClass(c.actor, subDeptRef.id);
      expect(subDept.name).toBe("Field Ops");
      expect(subDept.fullName).toBe("Commercial : Sales : Field Ops");
      expect(subDept.depth).toBe(2);

      const list = await listClasses(c.actor);
      expect(list.some((r) => r.fullName === "Commercial : Sales : Field Ops")).toBe(true);
    });

    it("prevents circular references when updating class parent", async () => {
      const a = await createClass(c.actor, { name: "Class A" });
      const b = await createClass(c.actor, { name: "Class B", parentId: a.id });
      const cClass = await createClass(c.actor, { name: "Class C", parentId: b.id });

      // Setting parent to self
      await expectAppError(
        updateClass(c.actor, a.id, { name: "Class A", parentId: a.id }),
        "VALIDATION",
        "A class cannot be its own parent",
      );

      // Setting parent to a descendant (A's parent to C)
      await expectAppError(
        updateClass(c.actor, a.id, { name: "Class A", parentId: cClass.id }),
        "VALIDATION",
        "descendant",
      );
    });

    it("prevents duplicate class names within company", async () => {
      await createClass(c.actor, { name: "Marketing" });
      await expectAppError(
        createClass(c.actor, { name: "Marketing" }),
        "CONFLICT",
        "already exists",
      );
    });

    it("enables setting active status and filtering by active", async () => {
      const clsRef = await createClass(c.actor, { name: "Archived Division" });
      const cls = await getClass(c.actor, clsRef.id);
      expect(cls.isActive).toBe(true);

      await setClassActive(c.actor, cls.id, false);
      const updated = await getClass(c.actor, cls.id);
      expect(updated.isActive).toBe(false);

      const activeOnly = await listClasses(c.actor, false);
      expect(activeOnly.some((x) => x.id === cls.id)).toBe(false);

      const includeInactive = await listClasses(c.actor, true);
      expect(includeInactive.some((x) => x.id === cls.id)).toBe(true);
    });

    it("enforces tenant isolation for classes", async () => {
      const cClass = await createClass(c.actor, { name: "Private Div" });
      await expectAppError(getClass(other.actor, cClass.id), "NOT_FOUND", "not found");
      await expectAppError(
        createClass(other.actor, { name: "Child Div", parentId: cClass.id }),
        "NOT_FOUND",
        "Parent class not found",
      );
    });
  });

  describe("Locations", () => {
    it("creates, updates, and lists locations", async () => {
      const locRef = await createLocation(c.actor, { name: "Dhaka HQ" });
      const loc = await getLocation(c.actor, locRef.id);
      expect(loc.name).toBe("Dhaka HQ");
      expect(loc.isActive).toBe(true);

      await updateLocation(c.actor, loc.id, { name: "Dhaka Head Office" });
      const updated = await getLocation(c.actor, loc.id);
      expect(updated.name).toBe("Dhaka Head Office");

      const list = await listLocations(c.actor);
      expect(list.some((l) => l.name === "Dhaka Head Office")).toBe(true);
    });

    it("prevents duplicate location names within company", async () => {
      await createLocation(c.actor, { name: "Chittagong Warehouse" });
      await expectAppError(
        createLocation(c.actor, { name: "Chittagong Warehouse" }),
        "CONFLICT",
        "already exists",
      );
    });

    it("toggles active status on locations", async () => {
      const loc = await createLocation(c.actor, { name: "Sylhet Branch" });
      await setLocationActive(c.actor, loc.id, false);

      const activeList = await listLocations(c.actor, false);
      expect(activeList.some((l) => l.id === loc.id)).toBe(false);

      const allList = await listLocations(c.actor, true);
      expect(allList.some((l) => l.id === loc.id)).toBe(true);
    });

    it("enforces tenant isolation for locations", async () => {
      const loc = await createLocation(c.actor, { name: "Secret Hub" });
      await expectAppError(getLocation(other.actor, loc.id), "NOT_FOUND", "not found");
    });
  });
});
