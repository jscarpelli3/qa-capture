import "server-only";
import { get } from "@vercel/blob";
import sharp from "sharp";
import { createZip } from "@qa-capture/aggregate";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { ingestReviewArchive } from "@/lib/review-ingest";
import { removeFinalizedDraft } from "@/lib/finalized-draft-cleanup";

export async function finalizeDurableDraft(reviewId: string) {
  const admin = createSupabaseAdminClient();
  const { data: review, error: reviewError } = await admin.from("reviews")
    .select("id,project_id,reviewer_name,created_at,draft_revision,status")
    .eq("id", reviewId)
    .maybeSingle();
  if (reviewError || !review || review.status !== "created") throw new Error("That durable draft is not available to submit.");

  const { data: claimed, error: claimError } = await admin.from("reviews")
    .update({ status:"uploading" })
    .eq("id", reviewId)
    .eq("status", "created")
    .eq("draft_revision", review.draft_revision)
    .select("id")
    .maybeSingle();
  if (claimError || !claimed) throw new Error("The draft changed while submission was starting. Try again after the reviewer stops editing.");

  try {
    const [{ data: project }, { data: notes, error: notesError }] = await Promise.all([
      admin.from("projects").select("name,environment_label").eq("id", review.project_id).single(),
      admin.from("review_notes").select("note_id,payload").eq("review_id", reviewId).order("sequence", { ascending:true }),
    ]);
    if (notesError || !notes?.length) throw new Error("The durable draft has no notes to submit.");
    const notePayloads = notes.map((note) => note.payload as Record<string, unknown>);
    const referencedAssetIds = Array.from(new Set(notePayloads.flatMap((note) => Array.isArray(note.assets) ? note.assets.filter((id): id is string => typeof id === "string") : [])));
    const { data: assetRows, error: assetError } = referencedAssetIds.length
      ? await admin.from("review_assets").select("asset_id,storage_path,mime_type").eq("review_id", reviewId).in("asset_id", referencedAssetIds)
      : { data: [], error:null };
    if (assetError || (assetRows || []).length !== referencedAssetIds.length) throw new Error("One or more saved screenshots are unavailable.");

    const archiveAssets: Array<{ id:string; kind:string; path:string; mime:string; width:number; height:number }> = [];
    const assetFiles: Array<{ name:string; data:Buffer }> = [];
    for (const asset of assetRows || []) {
      const stored = await get(asset.storage_path, { access:"private", useCache:false });
      if (!stored) throw new Error(`Saved screenshot ${asset.asset_id} is unavailable.`);
      const bytes = Buffer.from(await new Response(stored.stream).arrayBuffer());
      const metadata = await sharp(bytes).metadata();
      if (!metadata.width || !metadata.height) throw new Error(`Saved screenshot ${asset.asset_id} has no readable dimensions.`);
      const extension = asset.mime_type === "image/jpeg" ? "jpg" : asset.mime_type === "image/png" ? "png" : "webp";
      const path = `assets/${asset.asset_id}.${extension}`;
      archiveAssets.push({ id:asset.asset_id, kind:"reviewer-screenshot", path, mime:asset.mime_type, width:metadata.width, height:metadata.height });
      assetFiles.push({ name:path, data:bytes });
    }

    const firstNote = notePayloads[0] as { page?:Record<string, unknown>; viewport?:Record<string, unknown> };
    const now = new Date().toISOString();
    const qaReview = {
      schema:"qa-review/1",
      header:{
        id:`durable-${reviewId}`,
        generator:{ name:"QAWELL", version:"server-draft-finalizer/1", delivery:"durable-draft" },
        reviewer:{ name:review.reviewer_name || "Anonymous reviewer" },
        timing:{ startedAt:review.created_at, exportedAt:now },
        platform:{
          page:firstNote.page,
          browser:{ name:"Recovered durable browser session", version:null, userAgent:"" },
          operatingSystem:null,
          locale:null,
          timezone:null,
          online:true,
          touchPoints:0,
          viewport:firstNote.viewport,
          project:{ project:project?.name || "QAWELL project", environment:project?.environment_label || "Staging" },
        },
        privacy:{ excluded:["cookies", "existing-site-web-storage", "form-values", "request-headers", "request-bodies"] },
      },
      notes:notePayloads,
      assets:archiveAssets,
    };
    const archive = createZip([
      { name:"manifest.json", data:JSON.stringify({ schema:"qa-review/1", generator:qaReview.header.generator, reviewFile:"review.json" }, null, 2) },
      { name:"review.json", data:JSON.stringify(qaReview, null, 2) },
      ...assetFiles,
    ]);
    const result = await ingestReviewArchive(reviewId, archive, { deferDelivery:true });
    await removeFinalizedDraft(admin, reviewId);
    return { reviewId, notes:result.parsed.review.notes.length, assets:result.parsed.assetsById.size, queued:Boolean(result.delivery.queued) };
  } catch (error) {
    const { data: failed } = await admin.from("reviews").select("approved_path").eq("id", reviewId).maybeSingle();
    if (!failed?.approved_path) await admin.from("reviews").update({ status:"created", rejection_code:null, quarantine_path:null }).eq("id", reviewId);
    throw error;
  }
}
