import { campaignAccountAllowed } from "@/lib/campaign-account-scope";
import { canSendReview } from "@/lib/review-sender";
import { NextResponse } from "next/server";
import { isAdminAuthenticated, sessionUserSlug } from "@/lib/auth";
import { asPerson, hasConnection, SERVICE } from "@/lib/basecamp";
import {
  INTERNAL_REVIEW_MESSAGE_MAX_CHARS,
  assignCampaignAccountManager,
  internalReviewState,
  sendCampaignForInternalReview,
} from "@/lib/internal-review";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  if (!(await canSendReview((await params).id))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const sender = await sessionUserSlug();
  const identity = sender && hasConnection(sender) ? asPerson(sender) : SERVICE;
  const state = await internalReviewState(id, identity);
  if (!state) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(state);
}

export async function POST(request: Request, { params }: Params) {
  if (!(await canSendReview((await params).id))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const body = await request.json().catch(() => ({}));
  const reviewerId =
    Number.isInteger(body.reviewerId) && body.reviewerId > 0
      ? (body.reviewerId as number)
      : 0;
  if (!reviewerId) {
    return NextResponse.json(
      { error: "Pick the account manager who should review this." },
      { status: 400 }
    );
  }
  const dueOn =
    typeof body.dueOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.dueOn.trim())
      ? body.dueOn.trim()
      : null;

  let message: string | null = null;
  if (typeof body.message === "string") {
    const trimmed = body.message.replace(/\r\n/g, "\n").trim();
    if (trimmed.length > INTERNAL_REVIEW_MESSAGE_MAX_CHARS) {
      return NextResponse.json(
        { error: "That review note is too long to send." },
        { status: 400 }
      );
    }
    message = trimmed || null;
  }

  const sender = await sessionUserSlug();
  const identity = sender && hasConnection(sender) ? asPerson(sender) : SERVICE;
  const result = await sendCampaignForInternalReview({
    campaignId: id,
    reviewerId,
    dueOn,
    identity,
    message,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result);
}

export async function PATCH(request: Request, { params }: Params) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const body = await request.json().catch(() => ({}));
  const accountManager = typeof body.accountManager === "string" ? body.accountManager : "";
  const sender = await sessionUserSlug();
  const identity = sender && hasConnection(sender) ? asPerson(sender) : SERVICE;
  const result = await assignCampaignAccountManager({
    campaignId: id,
    accountManager,
    identity,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  const state = await internalReviewState(id, identity);
  return NextResponse.json({ ...result, state });
}
