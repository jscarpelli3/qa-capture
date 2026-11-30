import "server-only";
import { del } from "@vercel/blob";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function removeFinalizedDraft(admin: ReturnType<typeof createSupabaseAdminClient>, reviewId: string) {
  const { data: assets, error } = await admin.from("review_assets").select("storage_path").eq("review_id", reviewId);
  if (error) {
    console.error("QAWELL could not inspect finalized draft assets.", { reviewId, error: error.message });
    return;
  }
  try {
    const paths = (assets || []).map((asset) => asset.storage_path);
    if (paths.length) await del(paths);
    const [assetDelete, noteDelete] = await Promise.all([
      admin.from("review_assets").delete().eq("review_id", reviewId),
      admin.from("review_notes").delete().eq("review_id", reviewId),
    ]);
    if (assetDelete.error || noteDelete.error) {
      console.error("QAWELL could not remove finalized draft rows.", { reviewId, assetError: assetDelete.error?.message, noteError: noteDelete.error?.message });
    }
  } catch (cleanupError) {
    console.error("QAWELL retained a finalized draft for later cleanup.", { reviewId, error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError) });
  }
}
