import { campaignAccountAllowed, campaignClientWriteAllowed } from "@/lib/campaign-account-scope";
import { NextResponse } from "next/server";
import {
  canOrSync,
  isAdminOrSyncAuthenticated,
  isCampaignsReadAuthenticated,
  reviewUrl,
  sessionActor,
  sessionCampaignKind,
  sessionUserSlug,
} from "@/lib/auth";
import { actorLabel } from "@/lib/people";
import {
  deleteCampaign,
  getCampaignById,
  campaignFitsKindScope,
  listCommentsWithAttachments,
  listVersions,
  listEmails,
  listEmailsWithSubjects,
  listFlowSteps,
  ensureAutomationFlow,
  setEmailSubjects,
  setEmailApproved,
  setCampaignArchived,
  updateCampaign,
  unapproveCampaign,
  countOpenComments,
  markRevisionDone,
  markApproved,
  applyOperatorCampaignStatus,
} from "@/lib/campaigns";
import { isOperatorCampaignStatus } from "@/lib/campaign-status";
import { scheduleCampaign, suggestedSendForCampaign } from "@/lib/campaign-schedule";
import {
  listClientSendSchedule,
  setClientSendSchedule,
  type SendScheduleUpdate,
} from "@/lib/client-send-schedule";
import {
  actorBasecampIdentity,
  syncCampaignDeliverablesCard,
} from "@/lib/campaign-card-sync";
import { notifyCampaignRemoved } from "@/lib/notify";
import {
  coercePresentation,
  coerceTriggerKind,
  coerceTriggerFormFormat,
} from "@/lib/automation-map";
import {
  normalizeCampaignDescription,
  normalizeCampaignTitle,
} from "@/lib/campaign-copy";
import { getRevClient } from "@/lib/revenue";
import { isArchivedClient, recordShowsClient } from "@/lib/active-clients";

type Params = { params: Promise<{ id: string }> };

// Label for an admin-side approval, tagged "internal" so it can never be
// mistaken for the client's own typed sign-off on the review link.
async function internalApproverLabel(): Promise<string> {
  const tag = await sessionActor();
  return tag ? actorLabel(tag) : "Admin";
}

function emailsForAdmin(id: string) {
  const planned = new Map(
    listClientSendSchedule(id).map((row) => [row.emailId, row])
  );
  return listEmailsWithSubjects(id).map((email) => {
    const row = planned.get(email.id);
    return {
      ...email,
      open_comments: countOpenComments(id, email.id),
      planned_send_at: row?.scheduledSendAt ?? null,
      planned_send_source: row?.source ?? null,
    };
  });
}

async function syncCard(id: string, column: "approved" | "scheduled") {
  await syncCampaignDeliverablesCard(
    id,
    column,
    actorBasecampIdentity(await sessionUserSlug())
  );
}

export async function GET(_request: Request, { params }: Params) {
  if (!(await isCampaignsReadAuthenticated()) && !(await isAdminOrSyncAuthenticated(_request))) {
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

  // Kind-scoped sessions cannot open a campaign that has none of that kind,
  // including by pasting a URL. The owner sets the scope on /admin/access.
  const kindScope = await sessionCampaignKind();
  if (kindScope && !campaignFitsKindScope(id, kindScope)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const emails = emailsForAdmin(id);
  if (campaign.presentation === "automation") {
    ensureAutomationFlow(id);
  }
  const flow = listFlowSteps(id);

  return NextResponse.json({
    campaign: {
      ...campaign,
      open_comments: countOpenComments(campaign.id),
      review_url: reviewUrl(campaign.magic_token),
      external_review_url: reviewUrl(campaign.external_token),
      email_count: emails.length,
      suggested_send: suggestedSendForCampaign(campaign),
      client_archived: campaign.client_id
        ? isArchivedClient(getRevClient(campaign.client_id))
        : !recordShowsClient(null, campaign.client_name),
    },
    emails,
    flow,
    comments: listCommentsWithAttachments(campaign.id),
    kindScope: kindScope || "all",
    versions: listVersions(campaign.id),
  });
}

export async function PATCH(request: Request, { params }: Params) {
  if (!(await canOrSync(request, "tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const existing = getCampaignById(id);
  if (!existing) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  if ((body.clientId === null || typeof body.clientId === "string") && !(await campaignClientWriteAllowed(body.clientId))) {
    return NextResponse.json({ error: "Choose one of your assigned client accounts." }, { status: 403 });
  }

  // Approve / un-approve a single email from the admin side.
  if (body.setEmailApproved && typeof body.setEmailApproved === "object") {
    const emailId =
      typeof body.setEmailApproved.emailId === "string"
        ? body.setEmailApproved.emailId
        : "";
    const approved = Boolean(body.setEmailApproved.approved);
    if (!emailId) {
      return NextResponse.json({ error: "emailId required" }, { status: 400 });
    }
    const approverLabel = approved ? await internalApproverLabel() : null;
    const { allApproved } = setEmailApproved(
      emailId,
      approved,
      approverLabel,
      "internal"
    );
    if (approved && allApproved && existing.status !== "approved") {
      markApproved(id, approverLabel, "internal", await sessionUserSlug());
      await syncCard(id, "approved");
    }
    if (!approved && existing.status === "approved") {
      unapproveCampaign(id);
    }
    return NextResponse.json({ emails: emailsForAdmin(id) });
  }

  // Save the subject-line / preview-text options for one email.
  if (body.setEmailSubjects && typeof body.setEmailSubjects === "object") {
    const emailId =
      typeof body.setEmailSubjects.emailId === "string"
        ? body.setEmailSubjects.emailId
        : "";
    const options = Array.isArray(body.setEmailSubjects.options)
      ? body.setEmailSubjects.options
      : [];
    if (!emailId) {
      return NextResponse.json({ error: "emailId required" }, { status: 400 });
    }
    setEmailSubjects(emailId, id, options);
    return NextResponse.json({ emails: emailsForAdmin(id) });
  }

  if (Array.isArray(body.setSendSchedule)) {
    const updates: SendScheduleUpdate[] = [];
    for (const item of body.setSendSchedule) {
      if (!item || typeof item !== "object") {
        return NextResponse.json({ error: "Invalid send schedule." }, { status: 400 });
      }
      const row = item as Record<string, unknown>;
      if (typeof row.emailId !== "string" || !row.emailId) {
        return NextResponse.json({ error: "emailId is required" }, { status: 400 });
      }
      updates.push({
        emailId: row.emailId,
        sendDate: typeof row.sendDate === "string" ? row.sendDate : "",
        sendTime: typeof row.sendTime === "string" ? row.sendTime : "",
      });
    }
    const saved = setClientSendSchedule(id, updates);
    if ("error" in saved) {
      return NextResponse.json({ error: saved.error }, { status: 400 });
    }
    return NextResponse.json({ emails: emailsForAdmin(id) });
  }

  if (typeof body.archived === "boolean") {
    const campaign = setCampaignArchived(id, body.archived);
    if (!campaign) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({
      campaign: {
        ...campaign,
        open_comments: countOpenComments(id),
        review_url: reviewUrl(campaign.magic_token),
      },
      message: body.archived ? "Campaign archived" : "Campaign restored",
    });
  }

  if (body.markRevisionDone === true) {
    const campaign = markRevisionDone(id);
    if (!campaign) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({
      campaign: {
        ...campaign,
        open_comments: countOpenComments(id),
        review_url: reviewUrl(campaign.magic_token),
      },
      message: "Revision marked done",
    });
  }

  if (body.markApproved === true) {
    const campaign = markApproved(
      id,
      await internalApproverLabel(),
      "internal",
      await sessionUserSlug()
    );
    if (!campaign) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    await syncCard(id, "approved");
    return NextResponse.json({
      campaign: {
        ...campaign,
        open_comments: countOpenComments(id),
        review_url: reviewUrl(campaign.magic_token),
      },
      message: "Campaign approved",
    });
  }

  // Title and description use the same rules as PATCH /details. Reject a bad
  // title before a status change in the same request can land.
  let nextTitle: string | undefined;
  if (typeof body.title === "string") {
    const title = normalizeCampaignTitle(body.title, existing.title);
    if (!title.ok) {
      return NextResponse.json({ error: title.error }, { status: 400 });
    }
    nextTitle = title.title;
  }
  let nextDescription: string | undefined;
  if (typeof body.description === "string") {
    const description = normalizeCampaignDescription(
      body.description,
      existing.description
    );
    if (!description.ok) {
      return NextResponse.json({ error: description.error }, { status: 400 });
    }
    nextDescription = description.description;
  }

  const statusChoice =
    typeof body.status === "string" && isOperatorCampaignStatus(body.status)
      ? body.status
      : undefined;
  let flippedToSent = false;
  if (statusChoice === "scheduled") {
    const sendDate = typeof body.sendDate === "string" ? body.sendDate : "";
    const sendTime = typeof body.sendTime === "string" ? body.sendTime : "";
    const sendId = typeof body.sendId === "string" ? body.sendId : undefined;
    const emails = Array.isArray(body.emails)
      ? body.emails
          .map((item: unknown) => {
            if (!item || typeof item !== "object") return null;
            const row = item as Record<string, unknown>;
            if (typeof row.id !== "string") return null;
            return {
              id: row.id,
              sendDate: typeof row.sendDate === "string" ? row.sendDate : "",
              sendTime: typeof row.sendTime === "string" ? row.sendTime : "",
            };
          })
          .filter(
            (
              item: { id: string; sendDate: string; sendTime: string } | null
            ): item is { id: string; sendDate: string; sendTime: string } =>
              item !== null
          )
      : undefined;
    const scheduled = scheduleCampaign(id, {
      sendDate,
      sendTime,
      sendId,
      emails,
    });
    if ("error" in scheduled) {
      return NextResponse.json({ error: scheduled.error }, { status: 400 });
    }
    flippedToSent = scheduled.flippedToSent;
  } else if (statusChoice) {
    applyOperatorCampaignStatus(
      id,
      statusChoice,
      await internalApproverLabel(),
      await sessionUserSlug()
    );
  }

  if (
    body.presentation !== undefined &&
    coercePresentation(body.presentation) === "automation" &&
    (await sessionCampaignKind()) === "blog"
  ) {
    return NextResponse.json(
      { error: "Blog campaigns go out as a review package, not an automation." },
      { status: 400 }
    );
  }

  const campaign = updateCampaign(id, {
    title: nextTitle,
    clientName:
      typeof body.clientName === "string" ? body.clientName : undefined,
    clientId:
      body.clientId === null || typeof body.clientId === "string"
        ? body.clientId
        : undefined,
    description: nextDescription,
    audience:
      typeof body.audience === "string" ? body.audience : undefined,
    htmlContent:
      typeof body.htmlContent === "string" ? body.htmlContent : undefined,
    emailId: typeof body.emailId === "string" ? body.emailId : undefined,
    versionNote:
      typeof body.versionNote === "string" ? body.versionNote : undefined,
    presentation:
      body.presentation !== undefined
        ? coercePresentation(body.presentation)
        : undefined,
    triggerLabel:
      typeof body.triggerLabel === "string" ? body.triggerLabel : undefined,
    triggerKind:
      body.triggerKind !== undefined
        ? coerceTriggerKind(body.triggerKind)
        : undefined,
    triggerFormFormat:
      body.triggerFormFormat !== undefined
        ? coerceTriggerFormFormat(body.triggerFormFormat)
        : undefined,
    triggerFormHtml:
      typeof body.triggerFormHtml === "string"
        ? body.triggerFormHtml
        : undefined,
    triggerFormMediaUrl:
      body.triggerFormMediaUrl === null ||
      typeof body.triggerFormMediaUrl === "string"
        ? body.triggerFormMediaUrl
        : undefined,
    boardPeriod:
      body.boardPeriod === null || typeof body.boardPeriod === "string"
        ? body.boardPeriod
        : undefined,
  });

  if (
    (statusChoice === "approved" || statusChoice === "approved_internally") &&
    existing.status !== "approved"
  ) {
    await syncCard(id, "approved");
  } else if (
    statusChoice === "scheduled" &&
    !flippedToSent &&
    existing.status !== "scheduled"
  ) {
    await syncCard(id, "scheduled");
  }

  const fresh = campaign || getCampaignById(id);
  return NextResponse.json({
    campaign: {
      ...fresh,
      open_comments: countOpenComments(id),
      review_url: reviewUrl(fresh!.magic_token),
      suggested_send: fresh ? suggestedSendForCampaign(fresh) : null,
    },
    emails: listEmails(id),
    flippedToSent,
  });
}

export async function DELETE(request: Request, { params }: Params) {
  if (!(await canOrSync(request, "tool.campaign_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await campaignAccountAllowed(id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const existing = getCampaignById(id);
  const ok = deleteCampaign(id);
  if (!ok) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (existing) {
    notifyCampaignRemoved({
      campaignTitle: existing.title,
      clientName: existing.client_name,
    });
  }

  return NextResponse.json({ ok: true });
}
