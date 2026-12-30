import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { DEMO_MODE } from "@/lib/demo/config";
import { createClient } from "@/lib/supabase/server";

export const runtime = "edge";

function sanitizeRedirect(raw: string | null, fallback: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  return raw;
}

export async function GET(request: Request) {
  if (DEMO_MODE) return NextResponse.redirect(new URL("/", request.url));

  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const googleClientId = process.env.GOOGLE_CLIENT_ID;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;

  const redirectToLogin = (error: string) => {
    const response = NextResponse.redirect(`${origin}/login?error=${error}`);
    response.cookies.delete("oauth_state");
    response.cookies.delete("oauth_redirect");
    return response;
  };

  const cookieStore = await cookies();
  const savedState = cookieStore.get("oauth_state")?.value;
  const redirect = sanitizeRedirect(
    cookieStore.get("oauth_redirect")?.value ?? null,
    "/",
  );

  if (!googleClientId || !googleClientSecret) {
    return redirectToLogin("oauth_misconfigured");
  }

  if (!code || !state || !savedState || state !== savedState) {
    return redirectToLogin("auth_failed");
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: googleClientId,
      client_secret: googleClientSecret,
      redirect_uri: `${origin}/auth/callback`,
      grant_type: "authorization_code",
    }),
  });

  const tokens = (await tokenRes.json()) as {
    id_token?: string;
    error?: string;
  };
  if (!tokenRes.ok) {
    return redirectToLogin(
      tokens.error === "invalid_client" ? "oauth_misconfigured" : "auth_failed",
    );
  }

  if (!tokens.id_token) {
    return redirectToLogin("auth_failed");
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: tokens.id_token,
  });

  if (error || !data.user) {
    return redirectToLogin("auth_failed");
  }

  const { data: userRow } = await supabase
    .from("users")
    .select("role")
    .eq("id", data.user.id)
    .single();

  if (!userRow || userRow.role !== "admin") {
    await supabase.auth.signOut();
    return redirectToLogin("not_admin");
  }

  const response = NextResponse.redirect(`${origin}${redirect}`);
  response.cookies.delete("oauth_state");
  response.cookies.delete("oauth_redirect");
  return response;
}
