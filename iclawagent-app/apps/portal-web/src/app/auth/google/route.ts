import { NextResponse } from "next/server";
import { DEMO_MODE } from "@/lib/demo/config";

export const runtime = "edge";

function sanitizeRedirect(raw: string | null, fallback: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  return raw;
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  if (DEMO_MODE) return NextResponse.redirect(`${origin}/dashboard`);

  const redirect = sanitizeRedirect(searchParams.get("redirect"), "/setup");
  const state = crypto.randomUUID();

  const googleUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  googleUrl.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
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
