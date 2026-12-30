import { NextResponse } from "next/server";
import { DEMO_MODE } from "@/lib/demo/config";

export const runtime = "edge";

function sanitizeRedirect(raw: string | null, fallback: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  return raw;
}

export async function GET(request: Request) {
  if (DEMO_MODE) return NextResponse.redirect(new URL("/", request.url));

  const { searchParams, origin } = new URL(request.url);
  const redirect = sanitizeRedirect(searchParams.get("redirect"), "/");
  const state = crypto.randomUUID();
  const googleClientId = process.env.GOOGLE_CLIENT_ID;

  if (!googleClientId) {
    return NextResponse.redirect(`${origin}/login?error=oauth_misconfigured`);
  }

  const googleUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  googleUrl.searchParams.set("client_id", googleClientId);
  googleUrl.searchParams.set("redirect_uri", `${origin}/auth/callback`);
  googleUrl.searchParams.set("response_type", "code");
  googleUrl.searchParams.set("scope", "openid email profile");
  googleUrl.searchParams.set("state", state);
  googleUrl.searchParams.set("prompt", "select_account");

  const response = NextResponse.redirect(googleUrl.toString());
  response.cookies.set("oauth_state", state, {
    httpOnly: true,
    secure: true,
    maxAge: 600,
    sameSite: "lax",
    path: "/",
  });
  response.cookies.set("oauth_redirect", redirect, {
    httpOnly: true,
    secure: true,
    maxAge: 600,
    sameSite: "lax",
    path: "/",
  });
  return response;
}
