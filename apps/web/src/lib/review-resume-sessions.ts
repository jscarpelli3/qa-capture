import "server-only";
import { hashToken, tokenMatches } from "@/lib/tokens";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

export function createResumeSession(admin: AdminClient, reviewId: string, resumeToken: string) {
  return admin.from("review_resume_sessions").insert({ review_id:reviewId, secret_hash:hashToken(resumeToken) });
}

export async function resumeTokenIsValid(admin: AdminClient, reviewId: string, resumeToken: string, legacyHash: string | null) {
  if (legacyHash && tokenMatches(resumeToken, legacyHash)) return true;
  const { data:session, error } = await admin.from("review_resume_sessions")
    .select("id")
    .eq("review_id", reviewId)
    .eq("secret_hash", hashToken(resumeToken))
    .maybeSingle();
  if (error || !session) return false;
  await admin.from("review_resume_sessions").update({ last_used_at:new Date().toISOString() }).eq("id", session.id);
  return true;
}
