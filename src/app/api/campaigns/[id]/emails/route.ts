import { campaignAccountAllowed } from "@/lib/campaign-account-scope";
import { NextResponse } from "next/server";
import { parseSplitPct, parseWinningMetric } from "@/lib/ab-test";
import { coerceKind, coerceFormat, isBodyFormat } from "@/lib/asset-kinds";
import { kindAllowedForCampaignScope } from "@/lib/people";
import { canOrSync, sessionCampaignKind } from "@/lib/auth";
import {
  addEmail,
  deleteEmail,
  getCampaignById,
  getEmailById,
  listEmails,
  updateEmail,
  countOpenComments,
} from "@/lib/campaigns";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  if (!(await canOrSync(request, "tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!getCampaignById(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const emails = listEmails(id).map((e) => ({
    ...e,
    open_comments: countOpenComments(id, e.id),
  }));

  return NextResponse.json({ emails });
}

export async function POST(request: Request, { params }: Params) {
  if (!(await canOrSync(request, "tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!getCampaignById(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const title =
    typeof body.title === "string" && body.title.trim()
      ? body.title.trim()
      : `Item ${listEmails(id).length + 1}`;
  const htmlContent =
    typeof body.htmlContent === "string" ? body.htmlContent : "";
  const kind = coerceKind(body.kind);
  const kindScope = await sessionCampaignKind();
  if (!kindAllowedForCampaignScope(kind, kindScope)) {
    return NextResponse.json(
      {
        error:
          kindScope === "blog"
            ? "You can only add blog posts to a package."
            : kindScope === "no_blog"
              ? "Blog posts are handled by the SEO team."
              : "That item type isn't available for your account.",
      },
      { status: 400 }
    );
  }
  const bodyFormat = coerceFormat(kind, body.bodyFormat);
  const mediaUrl = typeof body.mediaUrl === "string" ? body.mediaUrl : "";

  const needsMedia = bodyFormat === "image" || bodyFormat === "figma";
  if (needsMedia && !mediaUrl.trim()) {
    return NextResponse.json(
      { error: "An image or Figma link is required" },
      { status: 400 }
    );
  }
  if (!needsMedia && !htmlContent.trim()) {
    return NextResponse.json(
      { error: "Content is required" },
      { status: 400 }
    );
  }

  const delayMs =
    typeof body.delayMs === "number" && Number.isFinite(body.delayMs)
      ? body.delayMs
      : undefined;
  const htmlContentB =
    typeof body.htmlContentB === "string" ? body.htmlContentB : "";
  const abHypothesis =
    typeof body.abHypothesis === "string" ? body.abHypothesis.trim() : "";
  if (htmlContentB.trim() && !abHypothesis) {
    return NextResponse.json(
      { error: "Add the A/B test hypothesis so reviewers know what to compare." },
      { status: 400 }
    );
  }

  const email = addEmail({
    campaignId: id,
    title,
    htmlContent,
    kind,
    bodyFormat,
    mediaUrl,
    delayMs,
    htmlContentB,
    abHypothesis,
    abSplitPct: parseSplitPct(body.abSplitPct) ?? null,
    abWinningMetric: parseWinningMetric(body.abWinningMetric) || "clicks",
  });

  return NextResponse.json({ email }, { status: 201 });
}

export async function PATCH(request: Request, { params }: Params) {
  if (!(await canOrSync(request, "tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!getCampaignById(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const emailId = typeof body.emailId === "string" ? body.emailId : "";
  if (!emailId) {
    return NextResponse.json({ error: "emailId is required" }, { status: 400 });
  }

  const existing = getEmailById(emailId);
  if (!existing || existing.campaign_id !== id) {
    return NextResponse.json({ error: "Email not found" }, { status: 404 });
  }

  const htmlContentB =
    typeof body.htmlContentB === "string" ? body.htmlContentB : undefined;
  const abHypothesis =
    typeof body.abHypothesis === "string" ? body.abHypothesis : undefined;
  const nextB =
    htmlContentB !== undefined ? htmlContentB : existing.html_content_b;
  const nextHypothesis =
    abHypothesis !== undefined ? abHypothesis.trim() : existing.ab_hypothesis;
  if ((nextB || "").trim() && !nextHypothesis) {
    return NextResponse.json(
      { error: "Add the A/B test hypothesis so reviewers know what to compare." },
      { status: 400 }
    );
  }

  const email = updateEmail(emailId, {
    title: typeof body.title === "string" ? body.title : undefined,
    htmlContent:
      typeof body.htmlContent === "string" ? body.htmlContent : undefined,
    purpose: typeof body.purpose === "string" ? body.purpose : undefined,
    versionNote:
      typeof body.versionNote === "string" ? body.versionNote : undefined,
    bodyFormat: isBodyFormat(body.bodyFormat) ? body.bodyFormat : undefined,
    mediaUrl: typeof body.mediaUrl === "string" ? body.mediaUrl : undefined,
    delayMs:
      typeof body.delayMs === "number" && Number.isFinite(body.delayMs)
        ? body.delayMs
        : undefined,
    htmlContentB,
    abHypothesis,
    abSplitPct: parseSplitPct(body.abSplitPct),
    abWinningMetric: parseWinningMetric(body.abWinningMetric),
  });

  return NextResponse.json({ email });
}

export async function DELETE(request: Request, { params }: Params) {
  if (!(await canOrSync(request, "tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!getCampaignById(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const emailId = typeof body.emailId === "string" ? body.emailId : "";
  if (!emailId) {
    return NextResponse.json({ error: "emailId is required" }, { status: 400 });
  }

  const existing = getEmailById(emailId);
  if (!existing || existing.campaign_id !== id) {
    return NextResponse.json({ error: "Email not found" }, { status: 404 });
  }

  const ok = deleteEmail(emailId);
  if (!ok) {
    return NextResponse.json(
      { error: "A package must keep at least one email." },
      { status: 400 }
    );
  }

  return NextResponse.json({ ok: true, emails: listEmails(id) });
}
