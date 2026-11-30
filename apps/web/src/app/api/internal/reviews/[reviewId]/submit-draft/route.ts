import { finalizeDurableDraft } from "@/lib/finalize-durable-draft";

export const maxDuration = 60;

export async function POST(request: Request, { params }: RouteContext<"/api/internal/reviews/[reviewId]/submit-draft">) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error:"Unauthorized" }, { status:401 });
  }
  const { reviewId } = await params;
  try {
    return Response.json(await finalizeDurableDraft(reviewId), { status:202 });
  } catch (error) {
    return Response.json({ error:error instanceof Error ? error.message : "The durable draft could not be submitted." }, { status:422 });
  }
}
