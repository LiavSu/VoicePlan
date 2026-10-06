import type { NextAuthOptions } from "next-auth";
import type { JWT } from "next-auth/jwt";
import GoogleProvider from "next-auth/providers/google";

if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
  console.warn(
    "[VoicePlan] MISSING ENV VARS — add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.local"
  );
}
if (!process.env.NEXTAUTH_SECRET) {
  console.warn("[VoicePlan] MISSING ENV VAR — add NEXTAUTH_SECRET to .env.local");
}

interface GoogleRefreshResponse {
  access_token: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
  id_token?: string;
  refresh_token?: string;
}

// Refresh the Google access token using the stored refresh token.
// Returns a new JWT — on failure, preserves the old fields and stamps `error`
// so the client can prompt a manual re-sign-in.
async function refreshGoogleAccessToken(token: JWT): Promise<JWT> {
  try {
    if (!token.refreshToken) throw new Error("Missing refresh_token");

    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        grant_type: "refresh_token",
        refresh_token: token.refreshToken,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });

    const refreshed = (await response.json()) as GoogleRefreshResponse & { error?: string };

    if (!response.ok) {
      throw new Error(refreshed.error ?? `Refresh failed with HTTP ${response.status}`);
    }

    return {
      ...token,
      accessToken: refreshed.access_token,
      // Google omits refresh_token on rotation — fall back to the existing one.
      refreshToken: refreshed.refresh_token ?? token.refreshToken,
      expiresAt: Date.now() + refreshed.expires_in * 1000,
      error: undefined,
    };
  } catch (err) {
    console.error("[VoicePlan] Failed to refresh Google access token:", err);
    return { ...token, error: "RefreshAccessTokenError" };
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      authorization: {
        params: {
          scope: [
            "openid",
            "email",
            "profile",
            "https://www.googleapis.com/auth/calendar.events",
          ].join(" "),
          access_type: "offline",
          prompt: "consent",
          response_type: "code",
        },
      },
    }),
  ],
  callbacks: {
    async jwt({ token, account }) {
      // Initial sign-in: persist Google tokens. `account.expires_at` is a Unix
      // timestamp in seconds; normalise to ms so the expiry check is a plain
      // `Date.now()` comparison.
      if (account) {
        return {
          ...token,
          accessToken: account.access_token,
          refreshToken: account.refresh_token,
          expiresAt: account.expires_at ? account.expires_at * 1000 : undefined,
          error: undefined,
        };
      }

      // Token still valid — return as-is. 60s of slack avoids racing the
      // expiry boundary against in-flight Google API calls.
      if (token.expiresAt && Date.now() < token.expiresAt - 60_000) {
        return token;
      }

      // Expired (or expiry unknown): try to refresh. If there is no refresh
      // token at all, there is nothing to do — surface the error so the UI
      // can ask the user to sign in again.
      if (!token.refreshToken) {
        return { ...token, error: "RefreshAccessTokenError" };
      }

      return refreshGoogleAccessToken(token);
    },
    async session({ session, token }) {
      session.accessToken = token.accessToken as string | undefined;
      session.error = token.error as string | undefined;
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
