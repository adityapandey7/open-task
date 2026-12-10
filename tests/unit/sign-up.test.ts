import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestSignUp } from "../../src/app/sign-up/actions";
import { checkSignUp } from "../../src/lib/sign-up";
import { prepareSignUpEmail } from "../../src/server/auth/sign-up";
import {
  createWorkspaceWithAdmin,
  type IdentityDb,
} from "../../src/server/identity";

vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => void task(),
}));
vi.mock("../../src/server/auth/sign-up", () => ({
  prepareSignUpEmail: vi.fn(),
}));

const DETAILS = {
  businessName: "Brightlane Studio",
  name: "Priya Sharma",
  email: "priya@brightlane.in",
};

describe("sign-up validation", () => {
  it("trims the names and normalizes the address", () => {
    expect(
      checkSignUp({
        businessName: "  Brightlane Studio ",
        name: "\tPriya Sharma\n",
        email: " Priya@Brightlane.IN ",
      }),
    ).toEqual({ status: "ok", details: DETAILS });
  });

  it("asks for every missing field", () => {
    expect(checkSignUp({ businessName: "", name: "", email: "" })).toEqual({
      status: "invalid",
      errors: {
        businessName: "Enter your business name.",
        name: "Enter your name.",
        email: "Enter your email address.",
      },
    });
  });

  it("counts a name made only of spaces as missing", () => {
    expect(
      checkSignUp({ ...DETAILS, businessName: "   ", name: "  " }),
    ).toEqual({
      status: "invalid",
      errors: {
        businessName: "Enter your business name.",
        name: "Enter your name.",
      },
    });
  });

  it.each(["​​", "‮", "ㅤ ㅤ"])(
    "counts the invisible name %j as missing",
    (invisible) => {
      expect(checkSignUp({ ...DETAILS, businessName: invisible })).toEqual({
        status: "invalid",
        errors: { businessName: "Enter your business name." },
      });
    },
  );

  it.each(["\v", "\f", "\u007F", "\u0085"])(
    "reads a pasted %j as a space",
    (pasted) => {
      expect(
        checkSignUp({ ...DETAILS, businessName: `Brightlane${pasted}Studio` }),
      ).toEqual({ status: "ok", details: DETAILS });
    },
  );

  it.each(["businessName", "name"] as const)(
    "allows 100 characters in %s, and no more",
    (field) => {
      // Two UTF-16 units each: the limit is on characters.
      const longest = "\u{1F600}".repeat(100);
      expect(
        checkSignUp({ ...DETAILS, [field]: ` ${longest} ` }),
      ).toMatchObject({ status: "ok" });
      expect(checkSignUp({ ...DETAILS, [field]: `${longest}a` })).toEqual({
        status: "invalid",
        errors: { [field]: "Use 100 characters or fewer." },
      });
    },
  );

  it.each(["priya@brightlane", "a@b.in,c@d.in", "a\0@brightlane.in"])(
    "applies the sign-in email rules to %j",
    (email) => {
      expect(checkSignUp({ ...DETAILS, email })).toEqual({
        status: "invalid",
        errors: { email: "Enter a full email address, like you@company.com." },
      });
    },
  );

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["a string", "Brightlane"],
    ["a missing field", { businessName: "a", name: "b" }],
    ["an array value", { ...DETAILS, businessName: ["a"] }],
    ["an object value", { ...DETAILS, name: { set: "a" } }],
    ["a number", { ...DETAILS, email: 5 }],
    ["a NUL byte", { ...DETAILS, businessName: "Bright\0lane" }],
    ["a control character", { ...DETAILS, name: "Priya\u0007" }],
    ["a line break inside", { ...DETAILS, name: "Priya\r\nSharma" }],
    ["half a surrogate pair", { ...DETAILS, name: "Priya\ud800" }],
  ])("rejects %s as malformed", (_label, input) => {
    expect(checkSignUp(input)).toEqual({ status: "malformed" });
  });
});

describe("Admin assignment", () => {
  function fakeDb(existing: unknown) {
    const tx = {
      user: {
        findUnique: vi.fn().mockResolvedValue(existing),
        create: vi.fn().mockResolvedValue({ id: "new-user" }),
        update: vi.fn(),
      },
      session: { deleteMany: vi.fn() },
      workspace: { create: vi.fn().mockResolvedValue({ id: "new-workspace" }) },
      membership: { create: vi.fn() },
    };
    return { tx, db: tx as unknown as IdentityDb };
  }

  it("makes a new person the Admin of the new workspace", async () => {
    const { tx, db } = fakeDb(null);

    await createWorkspaceWithAdmin(db, DETAILS);

    expect(tx.user.create.mock.calls[0][0].data).toMatchObject({
      email: DETAILS.email,
      name: DETAILS.name,
    });
    expect(tx.workspace.create.mock.calls[0][0].data).toEqual({
      name: DETAILS.businessName,
    });
    expect(tx.membership.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        workspaceId: "new-workspace",
        userId: "new-user",
        role: "ADMIN",
      },
    });
  });

  it("reuses a user without a membership and ends their old sessions", async () => {
    const { tx, db } = fakeDb({ id: "old-user", membership: null });

    await createWorkspaceWithAdmin(db, DETAILS);

    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.session.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: "old-user" },
    });
    expect(tx.membership.create.mock.calls[0][0].data).toMatchObject({
      userId: "old-user",
      role: "ADMIN",
    });
  });

  it("creates nothing for someone who already has a workspace", async () => {
    const { tx, db } = fakeDb({ id: "old-user", membership: { id: "m" } });

    await expect(createWorkspaceWithAdmin(db, DETAILS)).rejects.toMatchObject({
      code: "ACCOUNT_EXISTS",
    });

    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.workspace.create).not.toHaveBeenCalled();
    expect(tx.membership.create).not.toHaveBeenCalled();
  });
});

describe("requestSignUp", () => {
  let logged: string[];
  beforeEach(() => {
    logged = [];
    vi.mocked(prepareSignUpEmail).mockReset();
    vi.spyOn(console, "error").mockImplementation((...parts) => {
      logged.push(parts.map(String).join(" "));
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does no work for missing or malformed input", async () => {
    await expect(
      requestSignUp({ ...DETAILS, name: " " }),
    ).resolves.toMatchObject({ status: "invalid" });
    await expect(requestSignUp({ ...DETAILS, name: 1 })).resolves.toEqual({
      status: "failed",
    });
    expect(prepareSignUpEmail).not.toHaveBeenCalled();
  });

  it.each([
    ["prepare", "sign-up-request-failed", "failed"],
    ["deliver", "sign-up-email-not-sent", "sent"],
  ])(
    "logs only a code when %s fails",
    async (step, event, status) => {
      const failure = Object.assign(
        new Error(`${DETAILS.email} ${DETAILS.businessName}`),
        { code: "ECONNREFUSED" },
      );
      vi.mocked(prepareSignUpEmail).mockImplementation(async () => {
        if (step === "prepare") throw failure;
        return () => Promise.reject(failure);
      });

      await expect(requestSignUp(DETAILS)).resolves.toMatchObject({ status });

      await vi.waitFor(() =>
        expect(logged).toEqual([`[auth] event=${event} code=ECONNREFUSED`]),
      );
    },
  );
});
