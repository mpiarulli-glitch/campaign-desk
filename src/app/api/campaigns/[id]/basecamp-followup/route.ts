import {reminder} from "@/lib/pending-reminder";
import { campaignAccountAllowed } from "@/lib/campaign-account-scope";
import { NextResponse } from "next/server";
import { isAdminAuthenticated, reviewUrl, sessionUserSlug } from "@/lib/auth";
import {
  SERVICE,
  asPerson,
  basecampConnected,
  basecampCardAppUrl,
  commentOnCard,
  findClientContact,
  getProjectPeopleForMention,
  hasConnection,
  mentionHtml,
} from "@/lib/basecamp";
import {
  resolveApprovalEmailTo,
  sendApprovalFollowupEmail,
} from "@/lib/approval-email";
import { NO_CONTACT_EMAIL, sawUnusableEmail } from "@/lib/email-address";
import { getCampaignById, listEmails, recordBasecampFollowUp } from "@/lib/campaigns";
import { approvalChannelForAssets, clientReviewFollowupHtml } from "@/lib/client-approval";
import { recordFailure, clearFailure } from "@/lib/failures";
import { markClientFollowUpSent } from "@/lib/lifecycle-board";
import { resolveCampaignClient } from "@/lib/campaign-card-sync";

type Params = { params: Promise<{ id: string }> };

/**
 * Comment on the campaign's existing Basecamp approval card asking the client
 * to review, and email the same follow-up. Does not create a card — send the
 * approval first.
 */
export async function POST(_request: Request, { params }: Params) {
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
  if (!campaign.basecamp_card_id) {
    return NextResponse.json(
      { error: "Send the approval first so there is a Basecamp card to follow up on." },
      { status: 400 }
    );
  }
  if (!basecampConnected()) {
    return NextResponse.json({ error: "Basecamp isn't connected." }, { status: 400 });
  }

  const client = resolveCampaignClient(campaign);
  if (!client?.basecamp_project_id) {
    return NextResponse.json(
      { error: "This campaign's client has no Basecamp project." },
      { status: 400 }
    );
  }

  const sender = await sessionUserSlug();
  const identity = sender && hasConnection(sender) ? asPerson(sender) : SERVICE;

  const people = await getProjectPeopleForMention(client.basecamp_project_id, identity);
  const recipient =
    (client.basecamp_contact_id
      ? people.find((person) => person.id === client.basecamp_contact_id)
      : null) ||
    findClientContact(people, client.contact_email, client.contact_name);
  if (!recipient) {
    return NextResponse.json(
      {
        error: client.contact_name
          ? `Could not match "${client.contact_name}" to someone on the Basecamp project, so the follow-up would ping nobody.`
          : "No client contact on this account, so the follow-up would ping nobody.",
      },
      { status: 400 }
    );
  }

  const messageInput = {
    clientContactName: recipient.name || client.contact_name || client.name,
    campaignTitle: campaign.title,
    previewUrl: reviewUrl(campaign.external_token),
    channel: approvalChannelForAssets(
      listEmails(campaign.id).map((email) => email.kind)
    ),
    itemCount: listEmails(campaign.id).length,
  };

  const html = clientReviewFollowupHtml(messageInput, mentionHtml(recipient));

  const result = await commentOnCard(
    client.basecamp_project_id,
    campaign.basecamp_card_id,
    html,
    identity
  );
  if (!result.ok) {
    recordFailure({
      kind: "basecamp_comment",
      subject: client.name,
      detail: result.error || "Could not comment the follow-up on the card.",
      hint: "The card may have been deleted. Send the approval again to make a fresh one.",
    });
    return NextResponse.json(
      { error: result.error || "Could not post the follow-up in Basecamp." },
      { status: 502 }
    );
  }

  clearFailure("basecamp_comment", client.name);
  if (campaign.client_id) markClientFollowUpSent(campaign.client_id);
  const updated = recordBasecampFollowUp(campaign.id);

  const emailTo = resolveApprovalEmailTo({
    contactEmail: client.contact_email,
    rosterEmail: recipient.email_address,
  });
  const email = await sendApprovalFollowupEmail({
    client,
    to: emailTo,
    senderSlug: sender,
    messageInput: {
      ...messageInput,
      previewUrl: basecampCardAppUrl(
        client.basecamp_project_id,
        campaign.basecamp_card_id,
        result.url || campaign.basecamp_card_url
      ),
    },
  });
  if (
    email.skipped === "no contact email" &&
    sawUnusableEmail(client.contact_email, recipient.email_address)
  ) {
    recordFailure({
      kind: "contact_unresolved",
      subject: client.name,
      detail: NO_CONTACT_EMAIL,
      hint: "Add a contact email on the client. The Basecamp follow-up already posted.",
    });
  }

  return NextResponse.json({
    ok: true,
    recipient: recipient.name,
    cardUrl: result.url || campaign.basecamp_card_url,
    followupCount: updated?.basecamp_followup_count ?? 0,
    followupLastAt: updated?.basecamp_followup_last_at ?? null,
    email,
  });
}


export async function PATCH(request:Request,{params}:Params){
 const {id}=await params;
 if(!(await isAdminAuthenticated())||!(await campaignAccountAllowed(id))||!(await sessionUserSlug()))return NextResponse.json({error:"Unauthorized"},{status:403});
 const body=await request.json();
 if(typeof body.enable!=="boolean"&&body.check!==true)return NextResponse.json({error:"Choose a reminder setting."},{status:400});
 return NextResponse.json(reminder(id,body.enable));
}
