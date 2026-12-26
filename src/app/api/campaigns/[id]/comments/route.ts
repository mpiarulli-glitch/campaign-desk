import { campaignAccountAllowed } from "@/lib/campaign-account-scope";
import { NextResponse } from "next/server";
import { can, isAdminAuthenticated, sessionActor } from "@/lib/auth";
import { actorLabel } from "@/lib/people";
import {
  addReply,
  deleteComment,
  getCampaignById,
  getCommentById,
  listComments,
  listCommentsWithAttachments,
  setCommentResolved,
} from "@/lib/campaigns";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  if (!(await can("tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const campaign = getCampaignById(id);
  if (!campaign) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const url = new URL(_request.url);
  const emailId = url.searchParams.get("emailId") || undefined;
  const variantParam = url.searchParams.get("variant");
  const variant =
    variantParam === "a" || variantParam === "b" ? variantParam : undefined;

  return NextResponse.json({
    comments: listComments(id, emailId, undefined, variant),
  });
}

export async function PATCH(request: Request, { params }: Params) {
  if (!(await can("tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const campaign = getCampaignById(id);
  if (!campaign) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const commentId = typeof body.commentId === "string" ? body.commentId : "";
  const resolved = Boolean(body.resolved);

  if (!commentId) {
    return NextResponse.json(
      { error: "commentId is required" },
      { status: 400 }
    );
  }

  const existing = getCommentById(commentId);
  if (!existing || existing.campaign_id !== id) {
    return NextResponse.json({ error: "Comment not found" }, { status: 404 });
  }

  const comment = setCommentResolved(commentId, resolved);
  return NextResponse.json({ comment });
}

export async function DELETE(request: Request, { params }: Params) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const campaign = getCampaignById(id);
  if (!campaign) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const commentId = typeof body.commentId === "string" ? body.commentId : "";
  if (!commentId) {
    return NextResponse.json(
      { error: "commentId is required" },
      { status: 400 }
    );
  }

  const comment = getCommentById(commentId);
  if (!comment || comment.campaign_id !== id) {
    return NextResponse.json({ error: "Comment not found" }, { status: 404 });
  }

  deleteComment(commentId);
  return NextResponse.json({ ok: true, deletedId: commentId });
}

// Admin posts a reply to a comment.
export async function POST(request: Request, { params }: Params) {
  if (!(await can("tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const campaign = getCampaignById(id);
  if (!campaign) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const commentId = typeof body.commentId === "string" ? body.commentId : "";
  const text = typeof body.body === "string" ? body.body.trim() : "";
  const actor = await sessionActor();
  const authorName = actor ? actorLabel(actor) :
    typeof body.authorName === "string" && body.authorName.trim()
      ? body.authorName.trim()
      : "Marketing Empire Group";

  if (!commentId || !text) {
    return NextResponse.json(
      { error: "commentId and body are required" },
      { status: 400 }
    );
  }

  const parent = listCommentsWithAttachments(id).find((c) => c.id === commentId);
  if (!parent) {
    return NextResponse.json({ error: "Comment not found" }, { status: 404 });
  }

  const reply = addReply({
    commentId,
    campaignId: id,
    authorName,
    body: text,
    isAdmin: true,
  });

  return NextResponse.json({ reply }, { status: 201 });
}
