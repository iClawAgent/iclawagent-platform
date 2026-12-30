import type { LlmByokProviderStatus, MemberLlmCredentialRow } from "@iclawagent/shared";
import { getSupabase } from "../env.js";
import { encrypt, decrypt } from "./crypto.js";

export async function upsertLlmCredential(
  memberId: string,
  provider: string,
  apiKey: string,
  options?: { baseUrl?: string; openrouterReferer?: string; openrouterTitle?: string },
): Promise<void> {
  const db = getSupabase();
  const now = new Date().toISOString();
  const { error } = await db.from("member_llm_credentials").upsert(
    {
      member_id: memberId,
      provider,
      api_key_enc: encrypt(apiKey, memberId),
      base_url: options?.baseUrl ?? null,
      openrouter_referer: options?.openrouterReferer ?? null,
      openrouter_title: options?.openrouterTitle ?? null,
      updated_at: now,
    } as Record<string, unknown>,
    { onConflict: "member_id,provider" },
  );
  if (error) throw new Error(`upsertLlmCredential: ${error.message}`);
}

export async function deleteLlmCredential(
  memberId: string,
  provider: string,
): Promise<void> {
  const db = getSupabase();
  const { error } = await db
    .from("member_llm_credentials")
    .delete()
    .eq("member_id", memberId)
    .eq("provider", provider);
  if (error) throw new Error(`deleteLlmCredential: ${error.message}`);
}

export async function getLlmCredential(
  memberId: string,
  provider: string,
): Promise<{ apiKey: string; baseUrl?: string; openrouterReferer?: string; openrouterTitle?: string } | null> {
  const db = getSupabase();
  const { data, error } = await db
    .from("member_llm_credentials")
    .select("api_key_enc, base_url, openrouter_referer, openrouter_title")
    .eq("member_id", memberId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw new Error(`getLlmCredential: ${error.message}`);
  if (!data) return null;
  const row = data as unknown as Pick<
    MemberLlmCredentialRow,
    "api_key_enc" | "base_url" | "openrouter_referer" | "openrouter_title"
  >;
  return {
    apiKey: decrypt(row.api_key_enc, memberId),
    baseUrl: row.base_url ?? undefined,
    openrouterReferer: row.openrouter_referer ?? undefined,
    openrouterTitle: row.openrouter_title ?? undefined,
  };
}

export async function listLlmCredentialStatuses(
  memberId: string,
): Promise<LlmByokProviderStatus[]> {
  const db = getSupabase();
  const { data, error } = await db
    .from("member_llm_credentials")
    .select("provider, updated_at")
    .eq("member_id", memberId);
  if (error) throw new Error(`listLlmCredentialStatuses: ${error.message}`);
  const rows = (data ?? []) as unknown as Array<Pick<MemberLlmCredentialRow, "provider" | "updated_at">>;
  return rows.map((r) => ({
    provider: r.provider,
    status: "set" as const,
    updated_at: r.updated_at,
  }));
}
