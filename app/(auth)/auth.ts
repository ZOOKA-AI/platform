import { randomBytes } from "node:crypto";
import { compare } from "bcrypt-ts";
import NextAuth, { type DefaultSession } from "next-auth";
import type { DefaultJWT } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import FacebookProvider from "next-auth/providers/facebook";
import GoogleProvider from "next-auth/providers/google";
import MicrosoftEntraIDProvider from "next-auth/providers/microsoft-entra-id";
import { DUMMY_PASSWORD } from "@/lib/auth/dummy-password";
import { googleLoginChecks } from "@/lib/auth/google-transaction";
import { checkPasswordFactor } from "@/lib/auth/password-factor";
import { emailForPhone, readLoginTicket } from "@/lib/auth/phone-otp";
import { phoneLoginEnabled } from "@/lib/auth/sms";
import { loginAttemptAllowed, loginSucceeded } from "@/lib/auth/throttle";
import {
  adminDb,
  createGuestUser,
  createUser,
  ensureUserWorkspace,
  getUser,
} from "@/lib/db/queries";
import { platformAuditLog } from "@/lib/db/schema";
import { sendWelcomeEmail } from "@/lib/email/send";

/** Google sign-in uses its own non-sensitive client (openid/email/profile). */
export const googleLoginEnabled = Boolean(
  process.env.GOOGLE_LOGIN_CLIENT_ID && process.env.GOOGLE_LOGIN_CLIENT_SECRET
);

/** Facebook / Microsoft sign-in stay off until their credentials exist. */
export const facebookLoginEnabled = Boolean(
  process.env.FACEBOOK_LOGIN_CLIENT_ID &&
    process.env.FACEBOOK_LOGIN_CLIENT_SECRET
);
export const microsoftLoginEnabled = Boolean(
  process.env.MICROSOFT_LOGIN_CLIENT_ID &&
    process.env.MICROSOFT_LOGIN_CLIENT_SECRET
);

/** OAuth providers that open (or create) a regular local account. */
const OAUTH_PROVIDERS = new Set(["google", "facebook", "microsoft-entra-id"]);

import { authConfig } from "./auth.config";

export type UserType = "guest" | "regular";
export type OrganizationRole = "owner" | "admin" | "member";

declare module "next-auth" {
  interface Session extends DefaultSession {
    user: {
      id: string;
      type: UserType;
      organizationId: string;
      organizationRole: OrganizationRole;
    } & DefaultSession["user"];
  }

  interface User {
    id?: string;
    email?: string | null;
    type: UserType;
    organizationId?: string;
    organizationRole?: OrganizationRole;
  }
}

declare module "next-auth/jwt" {
  interface JWT extends DefaultJWT {
    id: string;
    type: UserType;
    organizationId: string;
    organizationRole: OrganizationRole;
  }
}

export const {
  handlers: { GET, POST },
  auth,
  signIn,
  signOut,
} = NextAuth({
  ...authConfig,
  providers: [
    ...(googleLoginEnabled
      ? [
          GoogleProvider({
            clientId: process.env.GOOGLE_LOGIN_CLIENT_ID as string,
            clientSecret: process.env.GOOGLE_LOGIN_CLIENT_SECRET as string,
            checks: googleLoginChecks,
            authorization: {
              params: {
                prompt: "select_account",
                scope: "openid email profile",
              },
            },
            allowDangerousEmailAccountLinking: true,
          }),
        ]
      : []),
    ...(facebookLoginEnabled
      ? [
          FacebookProvider({
            clientId: process.env.FACEBOOK_LOGIN_CLIENT_ID as string,
            clientSecret: process.env.FACEBOOK_LOGIN_CLIENT_SECRET as string,
            authorization: {
              params: { scope: "email,public_profile" },
            },
            allowDangerousEmailAccountLinking: true,
          }),
        ]
      : []),
    ...(microsoftLoginEnabled
      ? [
          MicrosoftEntraIDProvider({
            clientId: process.env.MICROSOFT_LOGIN_CLIENT_ID as string,
            clientSecret: process.env.MICROSOFT_LOGIN_CLIENT_SECRET as string,
            authorization: {
              params: { scope: "openid profile email" },
            },
            allowDangerousEmailAccountLinking: true,
          }),
        ]
      : []),
    Credentials({
      credentials: {},
      async authorize(
        { email: rawEmail, password, factorCode }: any,
        request?: Request
      ) {
        // Registration stores normalized addresses. Apply the same casing and
        // whitespace rules here, including direct credentials callbacks.
        const email = String(rawEmail ?? "")
          .trim()
          .toLowerCase();
        // Bounded guessing. A throttled attempt does the same bcrypt work and
        // gives the same neutral failure, so it reveals nothing about the account.
        const forwarded = request?.headers?.get?.("x-forwarded-for") ?? "";
        const ip = forwarded.split(",")[0]?.trim() ?? "";
        if (!loginAttemptAllowed(String(email ?? ""), ip)) {
          await compare(String(password ?? ""), DUMMY_PASSWORD);
          return null;
        }

        const users = await getUser(email);

        if (users.length === 0) {
          await compare(password, DUMMY_PASSWORD);
          return null;
        }

        const [user] = users;

        if (!user.password) {
          await compare(password, DUMMY_PASSWORD);
          return null;
        }

        const passwordsMatch = await compare(password, user.password);

        if (!passwordsMatch) {
          return null;
        }

        if (
          !(await checkPasswordFactor(user.id, String(factorCode ?? "").trim()))
        ) {
          return null;
        }
        loginSucceeded(String(email ?? ""));
        return { ...user, type: "regular" };
      },
    }),
    ...(phoneLoginEnabled
      ? [
          Credentials({
            id: "phone-otp",
            credentials: { ticket: {} },
            async authorize({ ticket }: any) {
              const phone = readLoginTicket(String(ticket ?? ""));
              if (!phone) {
                return null;
              }
              // رقم مُتحقَّق منه فقط يصل إلى هنا عبر تذكرة موقّعة قصيرة العمر.
              const email = emailForPhone(phone);
              let [existing] = await getUser(email);
              if (!existing) {
                await createUser(email, randomBytes(24).toString("hex"));
                [existing] = await getUser(email);
              }
              if (!existing) {
                return null;
              }
              return { ...existing, type: "regular" };
            },
          }),
        ]
      : []),
    Credentials({
      id: "guest",
      credentials: {},
      async authorize() {
        const [guestUser] = await createGuestUser();
        return { ...guestUser, type: "guest" };
      },
    }),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      if (!account || !OAUTH_PROVIDERS.has(account.provider)) {
        return true;
      }
      const email = (profile?.email ?? user.email ?? "").toLowerCase();
      // Google يُرسل حالة تحقّق صريحة؛ فيسبوك ومايكروسوفت قد لا يُرسلانها.
      if (
        !email ||
        (account.provider === "google" && profile?.email_verified === false)
      ) {
        return false;
      }
      let [existing] = await getUser(email);
      if (!existing) {
        // First Google login: create the local account with an unguessable
        // password so the email/password path stays closed until a reset.
        await createUser(email, randomBytes(24).toString("hex"));
        [existing] = await getUser(email);
        // A delivery failure must not interrupt the first OAuth sign-in.
        sendWelcomeEmail(email, "ar").catch(() => false);
      }
      // Replace Google's subject id with our own user id for the JWT below.
      user.id = existing.id;
      user.email = existing.email;
      user.type = "regular";
      return true;
    },
    async jwt({ token, user, account }) {
      if (user) {
        token.id = user.id as string;
        token.type =
          account && OAUTH_PROVIDERS.has(account.provider)
            ? "regular"
            : user.type;
      }

      if (token.id) {
        const workspace = await ensureUserWorkspace({
          userId: token.id,
          email: user?.email ?? token.email ?? "My workspace",
        });
        // A token can outlive its account. Reject it instead of publishing a
        // user-shaped session with no workspace; the Auth.js session endpoint
        // clears the stale cookie when it processes this null result.
        if (workspace === null) {
          return null;
        }
        token.organizationId = workspace.id;
        token.organizationRole = workspace.role as OrganizationRole;
      }

      if (user && token.id && token.type === "regular") {
        try {
          await adminDb()
            .insert(platformAuditLog)
            .values({
              actorUserId: token.id,
              action: "account.sign_in",
              target: account?.provider ?? "account",
              outcome: "allowed",
            });
        } catch {
          console.warn("Sign-in history unavailable");
        }
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.type = token.type;
        session.user.organizationId = token.organizationId;
        session.user.organizationRole = token.organizationRole;
      }

      return session;
    },
  },
});
