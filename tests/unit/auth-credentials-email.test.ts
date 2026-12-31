import { compare, hashSync } from "bcrypt-ts";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { DUMMY_PASSWORD } from "@/lib/auth/dummy-password";
import { loginIpThrottle, loginThrottle } from "@/lib/auth/throttle";
import { DatabaseUnavailableError } from "@/lib/db/diagnostics";

type Authorize = (
  credentials: Record<string, unknown>,
  request?: Request
) => Promise<Record<string, unknown> | null>;
interface Provider {
  id: string;
  authorize?: Authorize;
  options?: { id?: string; authorize?: Authorize };
}
type JwtCallback = (params: {
  token: Record<string, unknown>;
  user?: { id: string; email: string; type: "regular" | "guest" };
  account?: { provider: string };
}) => Promise<Record<string, unknown> | null>;
interface AuthConfiguration {
  providers: Provider[];
  callbacks: { jwt: JwtCallback };
}

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  config: null as AuthConfiguration | null,
  readLoginCredential: vi.fn(),
  createGuestUser: vi.fn(),
  createUser: vi.fn(),
  ensureUserWorkspace: vi.fn(),
}));

// Keep the real Credentials provider, authorize callback, bcrypt comparisons and
// rate limiter. Only the NextAuth server bootstrap and data/other-login services
// are replaced: invoking authorize below exercises direct callback inputs.
vi.mock("next-auth", () => ({
  default: (config: AuthConfiguration) => {
    mocks.config = config;
    return {
      handlers: { GET: vi.fn(), POST: vi.fn() },
      auth: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
    };
  },
}));
vi.mock("bcrypt-ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("bcrypt-ts")>();
  return { ...actual, compare: vi.fn(actual.compare) };
});
vi.mock("@/lib/auth/dummy-password", () => ({
  DUMMY_PASSWORD: hashSync("synthetic-dummy-password", 4),
}));
vi.mock("@/lib/db/account-auth-v1", () => ({
  accountAuthV1Enabled: () => true,
  readLoginCredential: mocks.readLoginCredential,
}));
vi.mock("@/lib/db/queries", () => ({
  adminDb: () => ({
    execute: mocks.execute,
    transaction: (work: (tx: { execute: typeof mocks.execute }) => unknown) =>
      work({ execute: mocks.execute }),
  }),
  getUser: vi.fn(),
  createGuestUser: mocks.createGuestUser,
  createUser: mocks.createUser,
  ensureUserWorkspace: mocks.ensureUserWorkspace,
}));
vi.mock("@/lib/email/send", () => ({ sendWelcomeEmail: vi.fn() }));
vi.mock("@/lib/auth/phone-otp", () => ({
  emailForPhone: vi.fn(),
  readLoginTicket: vi.fn(),
}));
vi.mock("@/lib/auth/sms", () => ({ phoneLoginEnabled: false }));
vi.mock("@/lib/auth/google-transaction", () => ({
  googleLoginChecks: ["pkce", "state"],
}));

const EMAIL = "qa-credentials@example.invalid";
const UNKNOWN_EMAIL = "missing-credentials@example.invalid";
const PASSWORD = "  Synthetic-Case-Sensitive-Password!  ";
const IP = "203.0.113.77";
const user = { id: "qa-user", email: EMAIL, password: hashSync(PASSWORD, 4) };

function authorizer(id = "credentials") {
  const provider = mocks.config?.providers.find(
    (entry) => (entry.options?.id ?? entry.id) === id
  );
  const authorize = provider?.options?.authorize ?? provider?.authorize;
  if (!authorize) {
    throw new Error(`Missing provider: ${id}`);
  }
  return authorize;
}

function attempt(email: string, password = PASSWORD) {
  return authorizer()(
    { email, password },
    new Request(
      "https://preview.example.invalid/api/auth/callback/credentials",
      {
        method: "POST",
        headers: { "x-forwarded-for": `${IP}, 198.51.100.2` },
      }
    )
  );
}

function jwtCallback() {
  if (!mocks.config) {
    throw new Error("Auth configuration was not captured");
  }
  return mocks.config.callbacks.jwt;
}

beforeAll(async () => {
  // No configured OAuth services or real credentials are involved in this test.
  vi.stubEnv("GOOGLE_LOGIN_CLIENT_ID", "");
  vi.stubEnv("FACEBOOK_LOGIN_CLIENT_ID", "");
  vi.stubEnv("MICROSOFT_LOGIN_CLIENT_ID", "");
  await import("@/app/(auth)/auth");
});

afterAll(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.execute.mockReset().mockResolvedValue([{ installed: false }]);
  for (const email of [EMAIL, UNKNOWN_EMAIL]) {
    loginThrottle.reset(`login:${email}`);
  }
  loginIpThrottle.reset(`login:${IP}`);
  mocks.readLoginCredential.mockReset();
  mocks.readLoginCredential.mockImplementation(async (email: string) =>
    email === EMAIL ? user : null
  );
  mocks.createGuestUser.mockResolvedValue([
    { id: "guest-fixture", email: "guest-fixture" },
  ]);
  mocks.ensureUserWorkspace.mockReset();
  mocks.ensureUserWorkspace.mockResolvedValue({
    id: "qa-workspace",
    name: "QA workspace",
    role: "owner",
  });
});

describe("credentials email normalization", () => {
  it("requires a second factor after a normalized password login when enrolled", async () => {
    mocks.execute
      .mockResolvedValueOnce([{ installed: true }])
      .mockResolvedValueOnce([]) // lock the factor table
      .mockResolvedValueOnce([{ allowed: true, actor: user.id }])
      .mockResolvedValueOnce([{ user_id: user.id }]);
    expect(await attempt(EMAIL)).toBeNull();
    expect(mocks.execute).toHaveBeenCalledTimes(4);
  });
  it("refuses a mismatched transaction identity before any factor lookup", async () => {
    mocks.execute
      .mockResolvedValueOnce([{ installed: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ allowed: true, actor: "different-user" }]);
    await expect(attempt(EMAIL)).rejects.toThrow("factor_store_unavailable");
    expect(mocks.execute).toHaveBeenCalledTimes(3);
  });
  it.each([
    "Qa-Credentials@Example.Invalid",
    `  ${EMAIL}  `,
    "\tQA-CREDENTIALS@EXAMPLE.INVALID\n",
  ])(
    "authenticates the registered account from direct input %j",
    async (input) => {
      const result = await attempt(input);

      expect(result?.id).toBe(user.id);
      expect(result?.type).toBe("regular");
      expect(result).not.toHaveProperty("password");
      expect(mocks.readLoginCredential).toHaveBeenCalledWith(EMAIL);
      expect(compare).toHaveBeenCalledWith(PASSWORD, user.password);
      expect(mocks.createUser).not.toHaveBeenCalled();
    }
  );

  it("does not trim or otherwise normalize the password", async () => {
    expect(await attempt(EMAIL, PASSWORD.trim())).toBeNull();
    expect(await attempt(EMAIL, PASSWORD)).toMatchObject({
      id: user.id,
      type: "regular",
    });
  });

  it.each(["unknown account", "account without password"])(
    "keeps %s neutral and performs dummy bcrypt work",
    async (condition) => {
      const email = condition === "unknown account" ? UNKNOWN_EMAIL : EMAIL;
      if (condition === "account without password") {
        mocks.readLoginCredential.mockResolvedValue({
          ...user,
          password: null,
        });
      }

      expect(await attempt(email)).toBeNull();
      expect(compare).toHaveBeenCalledWith(PASSWORD, DUMMY_PASSWORD);
      expect(mocks.createUser).not.toHaveBeenCalled();
    }
  );

  it("shares the attempt limit across case and whitespace variants before lookup", async () => {
    for (let index = 0; index < 10; index++) {
      const email = index % 2 ? ` ${EMAIL.toUpperCase()} ` : EMAIL;
      expect(await attempt(email, "wrong-password")).toBeNull();
    }
    expect(mocks.readLoginCredential).toHaveBeenCalledTimes(10);

    expect(await attempt(` ${EMAIL.toUpperCase()} `)).toBeNull();
    expect(mocks.readLoginCredential).toHaveBeenCalledTimes(10);
    expect(compare).toHaveBeenLastCalledWith(PASSWORD, DUMMY_PASSWORD);
  });

  it("clears the same address budget after a successful normalized login", async () => {
    for (let index = 0; index < 9; index++) {
      expect(await attempt(EMAIL, "wrong-password")).toBeNull();
    }

    expect(await attempt(` ${EMAIL.toUpperCase()} `)).toMatchObject({
      id: user.id,
    });
    expect(await attempt(EMAIL, "wrong-password")).toBeNull();
    expect(mocks.readLoginCredential).toHaveBeenCalledTimes(11);
  });

  it("propagates lookup failures without treating them as invalid credentials", async () => {
    const failure = new Error("synthetic lookup unavailable");
    mocks.readLoginCredential.mockRejectedValueOnce(failure);

    await expect(attempt(EMAIL)).rejects.toBeInstanceOf(
      DatabaseUnavailableError
    );
    expect(compare).not.toHaveBeenCalled();
  });

  it("leaves the separate guest provider unchanged", async () => {
    expect(await authorizer("guest")({})).toEqual({
      id: "guest-fixture",
      email: "guest-fixture",
      type: "guest",
    });
    expect(mocks.createGuestUser).toHaveBeenCalledOnce();
    expect(mocks.readLoginCredential).not.toHaveBeenCalled();
  });
});

describe("JWT workspace lifecycle", () => {
  it("invalidates an existing session when its underlying account no longer exists", async () => {
    mocks.ensureUserWorkspace.mockResolvedValue(null);
    const token = {
      id: user.id,
      email: EMAIL,
      type: "regular",
      organizationId: "",
      organizationRole: "member",
    };

    expect(await jwtCallback()({ token })).toBeNull();
    expect(mocks.ensureUserWorkspace).toHaveBeenCalledWith({
      userId: user.id,
      email: EMAIL,
    });
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it("keeps a real workspace and its current member role", async () => {
    mocks.ensureUserWorkspace.mockResolvedValue({
      id: "current-workspace",
      name: "Current workspace",
      role: "member",
    });
    const token = {
      id: user.id,
      email: EMAIL,
      type: "regular",
      organizationId: "previous-workspace",
      organizationRole: "owner",
      unrelatedClaim: "preserved",
    };

    expect(await jwtCallback()({ token })).toBe(token);
    expect(token).toMatchObject({
      id: user.id,
      type: "regular",
      organizationId: "current-workspace",
      organizationRole: "member",
      unrelatedClaim: "preserved",
    });
  });

  it.each(["regular", "guest"] as const)(
    "retains a newly resolved workspace for a %s sign-in",
    async (type) => {
      const token = { email: EMAIL };
      const result = await jwtCallback()({
        token,
        user: { id: user.id, email: EMAIL, type },
        account: { provider: type === "regular" ? "credentials" : "guest" },
      });

      expect(result).toMatchObject({
        id: user.id,
        type,
        organizationId: "qa-workspace",
        organizationRole: "owner",
      });
      expect(mocks.ensureUserWorkspace).toHaveBeenCalledWith({
        userId: user.id,
        email: EMAIL,
      });
    }
  );

  it("propagates workspace lookup or bootstrap errors instead of returning null", async () => {
    const failure = new Error("synthetic workspace service unavailable");
    mocks.ensureUserWorkspace.mockRejectedValue(failure);
    const token = {
      id: user.id,
      email: EMAIL,
      organizationId: "previous-workspace",
    };

    await expect(jwtCallback()({ token })).rejects.toBe(failure);
    expect(token.organizationId).toBe("previous-workspace");
  });

  it("does not broaden invalidation to tokens without an application user id", async () => {
    const token = { email: EMAIL };

    expect(await jwtCallback()({ token })).toBe(token);
    expect(mocks.ensureUserWorkspace).not.toHaveBeenCalled();
  });
});
