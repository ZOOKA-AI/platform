import NextAuth, { type DefaultSession } from "next-auth";
import type { DefaultJWT } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import FacebookProvider from "next-auth/providers/facebook";
import GoogleProvider from "next-auth/providers/google";
import MicrosoftEntraIDProvider from "next-auth/providers/microsoft-entra-id";
import { googleLoginChecks } from "@/lib/auth/google-transaction";
import { authorizePasswordAccount } from "@/lib/auth/password-login";
import { emailForPhone, readLoginTicket } from "@/lib/auth/phone-otp";
import { phoneLoginEnabled } from "@/lib/auth/sms";

// The sign-in transports initialize before the account provider adapter.

import { resolveTrustedProviderAccount } from "@/lib/auth/provider-account";
import {
  adminDb,
  createGuestUser,
  ensureUserWorkspace,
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
      authorize: authorizePasswordAccount,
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
              const { identity } = await resolveTrustedProviderAccount(email);
              if (!identity) {
                return null;
              }
              return { ...identity, type: "regular" };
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
      const { identity, created } = await resolveTrustedProviderAccount(email);
      if (!identity) {
        return false;
      }
      if (created) {
        sendWelcomeEmail(email, "ar").catch(() => false);
      }
      // Replace Google's subject id with our own user id for the JWT below.
      user.id = identity.id;
      user.email = identity.email;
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
