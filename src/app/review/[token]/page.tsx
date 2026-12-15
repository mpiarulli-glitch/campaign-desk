"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import "./review.css";
import { ReviewChanges } from "./ReviewChanges";
import { subjectIsChosen } from "@/lib/review-flow";
import { Brand } from "@/components/Brand";
import { SkipLink } from "@/components/SkipLink";
import { SendPlanDisclosure } from "@/components/SendPlanDisclosure";
import {
  EmailPreview,
  type InlineFeedbackPayload,
} from "@/components/EmailPreview";
import { EmailLinks } from "@/components/EmailLinks";
import { AutomationMap } from "@/components/AutomationMap";
import {
  approvalChannelForAssets,
  clientApproveCta,
  kindLabel,
  kindNoun,
  kindUsesSubjects,
  packageItemCountLabel,
  renderAssetDoc,
  type AssetKind,
  type BodyFormat,
} from "@/lib/asset-kinds";
import { coercePresentation, type FlowStepRecord } from "@/lib/automation-map";
import { isCopyQuote } from "@/lib/copy-quote";
import { AbVariantBar } from "@/components/AbVariantBar";
import { abSplitNote, emailIsAb } from "@/lib/ab-test";
import { formatPacificSend } from "@/lib/period";
import { formatAppDateTime } from "@/lib/format-time";
import {
  clientReviewCopy,
  finalApproveGate,
  isFullName,
} from "@/lib/review-flow";
import { sendPlanSummary } from "@/lib/send-plan-summary";
import { isLandingPageAsset, landingPreviewUrl } from "@/lib/email-preview";

type Attachment = {
  id: string;
  mime: string;
  width: number | null;
  height: number | null;
};

type Reply = {
  id: string;
  author_name: string;
  body: string;
  is_admin: number;
  created_at: string;
};

type Comment = {
  id: string;
  email_id: string | null;
  author_name: string;
  body: string;
  type: "general" | "inline";
  pin_x: number | null;
  pin_y: number | null;
  quote_text: string | null;
  quote_ordinal: number | null;
  resolved: number;
  variant?: "a" | "b";
  created_at: string;
  attachments?: Attachment[];
  replies?: Reply[];
};

type LocalImage = {
  id: string;
  dataUrl: string;
  base64: string;
  mime: string;
  width: number;
  height: number;
};

const MAX_IMAGES = 6;
const MAX_EDGE = 1600;

// Compress a picked image in the browser so uploads stay small: scale the
// longest edge down to MAX_EDGE and re-encode as JPEG. Returns base64 (no
// data: prefix) plus a preview data URL.
function compressImage(file: File): Promise<LocalImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Could not load image"));
      img.onload = () => {
        let { width, height } = img;
        if (width > MAX_EDGE || height > MAX_EDGE) {
          const scale = MAX_EDGE / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas unsupported"));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        resolve({
          id:
            typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : `${file.name}-${width}x${height}`,
          dataUrl,
          base64: dataUrl.split(",")[1] || "",
          mime: "image/jpeg",
          width,
          height,
        });
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

// First letters of a reviewer's name, for the small round avatar on a comment.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2);
  return parts[0][0] + parts[parts.length - 1][0];
}

type SubjectOption = {
  id: string;
  subject: string;
  preview_text: string;
};

type EmailItem = {
  id: string;
  title: string;
  html_content: string;
  kind?: AssetKind;
  body_format?: BodyFormat;
  media_url?: string | null;
  sort_order: number;
  open_comments: number;
  approved_at: string | null;
  approved_by?: string | null;
  chosen_subject_id?: string | null;
  subjects?: SubjectOption[];
  delay_ms?: number;
  purpose?: string;
  scheduled_send_at?: string | null;
  html_content_b?: string;
  ab_hypothesis?: string;
  ab_split_pct?: number | null;
  ab_winning_metric?: string;
  ab_test?: boolean;
  ab_split_note?: string;
};

type Campaign = {
  id: string;
  title: string;
  client_name: string;
  description: string;
  status: string;
  updated_at: string;
  approved_at?: string | null;
  approved_by?: string | null;
  presentation?: string;
  trigger_label?: string;
  trigger_kind?: string;
  trigger_form_format?: string;
  trigger_form_html?: string;
  trigger_form_media_url?: string | null;
  internally_approved?: boolean;
};

export default function ReviewPage() {
  const { token } = useParams<{ token: string }>();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [flow, setFlow] = useState<FlowStepRecord[]>([]);
  const [activeEmailId, setActiveEmailId] = useState<string | null>(null);
  const [previewVariant, setPreviewVariant] = useState<"a" | "b">("a");
  const [openedIds, setOpenedIds] = useState<string[]>([]);
  const [replyNoteId, setReplyNoteId] = useState<string | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [authorName, setAuthorName] = useState("");
  const [body, setBody] = useState("");
  const [mode, setMode] = useState<"general" | "pin">("general");
  const [activePinId, setActivePinId] = useState<string | null>(null);
  // Page-level notices cover the link itself and the approve actions, which
  // live at the top of the page. Form-level notices stay next to the compose
  // box in the rail so a reviewer never has to scroll to find the response.
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [formMessage, setFormMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [images, setImages] = useState<LocalImage[]>([]);
  const [imgBusy, setImgBusy] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  async function submitReply(commentId: string) {
    const text = (replyDrafts[commentId] || "").trim();
    if (!text) return;
    setReplyingId(commentId);
    const name = authorName.trim() || "Reviewer";
    localStorage.setItem("cd_reviewer_name", name);
    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ replyTo: commentId, body: text, authorName: name }),
    });
    setReplyingId(null);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFormError(data.error || "Could not send reply.");
      return;
    }
    setFormError("");
    setReplyDrafts((prev) => ({ ...prev, [commentId]: "" }));
    setReplyNoteId(commentId);
    load(activeEmailId, { silent: true });
  }

  async function addFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setFormError("");
    setImgBusy(true);
    try {
      const remaining = MAX_IMAGES - images.length;
      const files = Array.from(fileList)
        .filter((f) => f.type.startsWith("image/"))
        .slice(0, Math.max(0, remaining));
      const compressed: LocalImage[] = [];
      for (const f of files) {
        try {
          compressed.push(await compressImage(f));
        } catch {
          // Skip any file that fails to process.
        }
      }
      if (compressed.length > 0) {
        setImages((prev) => [...prev, ...compressed].slice(0, MAX_IMAGES));
      }
    } finally {
      setImgBusy(false);
    }
  }

  function removeImage(id: string) {
    setImages((prev) => prev.filter((i) => i.id !== id));
  }

  useEffect(() => {
    const saved = localStorage.getItem("cd_reviewer_name");
    if (saved) setAuthorName(saved);
  }, []);

  // silent = true skips the full-page loading state so a reply, approval, or
  // comment submit doesn't blank the whole screen out from under the client
  // mid-interaction; only the initial mount load shows it.
  async function load(keepEmailId?: string | null, opts?: { silent?: boolean }) {
    if (!opts?.silent) setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/review/${token}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "This review link is invalid or expired.");
        return;
      }
      const data = await res.json();
      setCampaign(data.campaign);
      setEmails(data.emails || []);
      setFlow(data.flow || []);
      setComments(data.comments || []);

      const nextId =
        keepEmailId &&
        (data.emails || []).some((e: EmailItem) => e.id === keepEmailId)
          ? keepEmailId
          : activeEmailId &&
              (data.emails || []).some((e: EmailItem) => e.id === activeEmailId)
            ? activeEmailId
            : data.emails?.[0]?.id || null;
      setActiveEmailId(nextId);
      const hiddenUntilClick = data.campaign?.presentation === "automation";
      if (nextId && !hiddenUntilClick) {
        setOpenedIds((prev) => (prev.includes(nextId) ? prev : [...prev, nextId]));
      }
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [token]);

  useEffect(() => {
    if (!previewOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setPreviewOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewOpen]);

  const activeEmail = useMemo(
    () => emails.find((e) => e.id === activeEmailId) || emails[0] || null,
    [emails, activeEmailId]
  );

  const activeIsAb = activeEmail ? emailIsAb(activeEmail) || Boolean(activeEmail.ab_test) : false;

  const emailComments = useMemo(
    () =>
      comments.filter((c) => {
        const onEmail = !activeEmail || c.email_id === activeEmail.id || !c.email_id;
        if (!onEmail) return false;
        if (!activeIsAb) return true;
        return (c.variant || "a") === previewVariant;
      }),
    [comments, activeEmail, activeIsAb, previewVariant]
  );

  const inlinePins = useMemo(
    () =>
      emailComments.filter(
        (c) => c.type === "inline" && c.pin_x !== null && c.pin_y !== null
      ),
    [emailComments]
  );

  const quoteComments = useMemo(
    () => emailComments.filter(isCopyQuote),
    [emailComments]
  );

  function selectEmail(emailId: string) {
    if (emailId !== activeEmailId) {
      if ((body.trim() || images.length) && !confirm("Discard your unsent feedback and change items?")) return false;
      setBody("");
      setImages([]);
      setFormMessage("");
      setFormError("");
      setRequesting(false);
    }
    setActiveEmailId(emailId);
    setPreviewVariant("a");
    setOpenedIds((prev) => (prev.includes(emailId) ? prev : [...prev, emailId]));
    setActivePinId(null);
    setMode("general");
    return true;
  }

  async function chooseSubject(emailId: string, subjectId: string) {
    const current = emails.find((e) => e.id === emailId);
    // Clicking the already-chosen option clears it (toggle off).
    const next = current?.chosen_subject_id === subjectId ? null : subjectId;
    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chooseSubject: { emailId, subjectId: next } }),
    });
    if (res.ok) load(emailId, { silent: true });
  }

  async function unapproveOneEmail(emailId: string) {
    setApproving(true);
    setError("");
    setMessage("");
    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unapproveEmail: emailId }),
    });
    setApproving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not undo approval.");
      return;
    }
    const data = await res.json();
    setMessage(data.message || "Approval undone.");
    load(emailId, { silent: true });
  }

  async function approveOneEmail(emailId: string) {
    const name = authorName.trim();
    if (!isFullName(name)) {
      setError("Enter your first and last name above to approve.");
      return;
    }
    const noun = kindNoun(emails.find((e) => e.id === emailId)?.kind ?? "email");
    if (
      !confirm(
        `Approve this ${noun}? This tells the team this one is good to go.`
      )
    ) {
      return;
    }
    setApproving(true);
    setError("");
    setMessage("");
    localStorage.setItem("cd_reviewer_name", name);
    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approveEmail: emailId, approverName: name }),
    });
    setApproving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || `Could not approve this ${noun}.`);
      return;
    }
    const data = await res.json();
    setMessage(
      data.message ||
        `${noun.charAt(0).toUpperCase() + noun.slice(1)} approved.`
    );
    load(emailId, { silent: true });
  }

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    if (!activeEmail) return;
    setSubmitting(true);
    setFormError("");
    setFormMessage("");

    if (!body.trim() && images.length === 0) {
      setFormError("Add a comment or attach an image.");
      setSubmitting(false);
      return;
    }

    const name = authorName.trim() || "Reviewer";
    localStorage.setItem("cd_reviewer_name", name);

    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        authorName: name,
        body,
        type: "general",
        emailId: activeEmail.id,
        variant: activeIsAb ? previewVariant : "a",
        images: images.map((i) => ({
          mime: i.mime,
          dataBase64: i.base64,
          width: i.width,
          height: i.height,
        })),
      }),
    });

    setSubmitting(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFormError(data.error || "Could not post comment.");
      return;
    }

    setBody("");
    setImages([]);
    setRequesting(false);
    setFormMessage("Feedback sent. The team can now review your note.");
    load(activeEmail.id, { silent: true });
  }

  async function submitInline(payload: InlineFeedbackPayload): Promise<boolean> {
    if (!activeEmail) return false;
    setFormError("");
    setFormMessage("");
    localStorage.setItem("cd_reviewer_name", payload.authorName);
    setAuthorName(payload.authorName);

    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        authorName: payload.authorName,
        body: payload.body,
        type: "inline",
        pinX: payload.pinX,
        pinY: payload.pinY,
        quoteText: payload.quote?.text,
        quoteOrdinal: payload.quote?.ordinal,
        emailId: activeEmail.id,
        variant: activeIsAb ? previewVariant : "a",
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFormError(data.error || "Could not post comment.");
      return false;
    }

    setRequesting(false);
    setFormMessage("Feedback sent. The team can now review your note.");
    setReplyNoteId(null);
    load(activeEmail.id, { silent: true });
    return true;
  }

  async function deleteFeedback(commentId: string) {
    if (!confirm("Delete this note? This cannot be undone.")) return;
    setFormError("");
    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deleteComment: commentId }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFormError(data.error || "Could not delete that note.");
      return;
    }
    if (activePinId === commentId) setActivePinId(null);
    load(activeEmailId, { silent: true });
  }

  async function approveEmail() {
    if (body.trim() || images.length) {
      setFormError("Send or clear your unsent feedback before approving.");
      if (campaign?.presentation === "automation") setPreviewOpen(true);
      reveal("body");
      return;
    }
    const name = authorName.trim();
    const gate = finalApproveGate({
      items: emails.map((email) => ({
        id: email.id,
        title: email.title,
        subjects: email.subjects,
        chosenSubjectId: email.chosen_subject_id,
      })),
      openedIds,
      approverName: name,
    });
    if (!gate.ok) {
      setError(gate.reason);
      return;
    }
    const channel = approvalChannelForAssets(emails.map((e) => e.kind));
    const noun =
      channel === "blog"
        ? emails.length === 1
          ? "blog post"
          : "blog posts"
        : "campaign";
    if (
      !confirm(
        channel === "blog"
          ? `This lets the team know ${
              emails.length === 1 ? "this blog post is" : "these blog posts are"
            } approved. Continue?`
          : "This will let the email team know this campaign is approved. Continue?"
      )
    ) {
      return;
    }
    setApproving(true);
    setError("");
    setMessage("");
    localStorage.setItem("cd_reviewer_name", name);
    const res = await fetch(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markApproved: true, approverName: name }),
    });
    setApproving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || `Could not approve this ${noun}.`);
      return;
    }
    setMessage(
      channel === "blog"
        ? "Got it. The team has been notified this is approved."
        : "Got it. The email team has been notified this is approved."
    );
    await load(activeEmailId, { silent: true });
    document.getElementById("review-start")?.scrollIntoView({block:"start"});
  }

  if (loading) {
    return (
      <div className="login-wrap">
        <p className="muted" role="status">Loading campaign...</p>
      </div>
    );
  }

  if (error && !campaign) {
    return (
      <div className="login-wrap">
        <div className="card login-card">
          <h1>{error.includes("Version B") ? "Not ready for review" : "Link not found"}</h1>
          <p className="muted" role="alert">{error}</p>
        </div>
      </div>
    );
  }

  if (!campaign || !activeEmail) return null;

  const locked = campaign.status === "approved";
  const activeIndex = emails.findIndex((e) => e.id === activeEmail.id);
  // Copy adapts per item so a blog/deck/mock-up isn't called an "email".
  const previewSource =
    previewVariant === "b" && activeIsAb
      ? { ...activeEmail, html_content: activeEmail.html_content_b || "" }
      : activeEmail;
  const activeDoc = renderAssetDoc(previewSource);
  const landingPreview = isLandingPageAsset(activeEmail);
  const landingUrl = landingPreview ? landingPreviewUrl(activeEmail) : null;
  const itemNoun = kindNoun(activeEmail.kind ?? "email");
  const isAutomation = coercePresentation(campaign.presentation) === "automation";
  const approvalChannel = approvalChannelForAssets(emails.map((e) => e.kind));
  const isBlogReview = approvalChannel === "blog";
  const approveCta = clientApproveCta(approvalChannel, emails.length);
  const packageCountLabel = packageItemCountLabel(
    emails.map((e) => e.kind),
    { automation: isAutomation }
  );
  const facing = clientReviewCopy(
    campaign.status,
    Boolean(campaign.internally_approved)
  );
  const approveGate = finalApproveGate({
    items: emails.map((email) => ({
      id: email.id,
      title: email.title,
      subjects: email.subjects,
      chosenSubjectId: email.chosen_subject_id,
    })),
    openedIds,
    approverName: authorName,
  });

  const seen = emails.filter(e=>openedIds.includes(e.id)).length;
  const unopened = emails.find(e=>!openedIds.includes(e.id));
  const undecided = emails.find(e=>!subjectIsChosen({id:e.id,title:e.title,subjects:e.subjects,chosenSubjectId:e.chosen_subject_id}));
  const nextAction = unopened ? "Next item" : undecided ? "Choose subject" : !isFullName(authorName) ? "Add name" : "Review approval";
  function reveal(id:string) {
    requestAnimationFrame(()=>{
      const el=document.getElementById(id);
      el?.scrollIntoView({block:"center"});
      el?.focus({preventScroll:true});
    });
  }
  function proceed() {
    const next=unopened || undecided;
    if(next && next.id!==activeEmailId){
      if (!selectEmail(next.id)) return;
    }
    if(isAutomation && (next||!isFullName(authorName))) {
      setPreviewOpen(true);
      if(!next && activeEmailId) selectEmail(activeEmailId);
    }
    reveal(unopened?"review-item":undecided?"review-subjects":!isFullName(authorName)?"name":"approve");
  }

  return (
    <div className={`app-shell review-page${landingPreview ? " is-landing-preview" : ""}`}>
      <SkipLink />
      <header className="topbar">
        <Brand />
        <span className={`rv-status is-${facing.tone}`}>{facing.label}</span>
      </header>

      <main id="main" className="container container-wide stack">
        <div className="rv-hero" id="review-start">
          {campaign.client_name && <div className="cr-client"><span aria-hidden="true">{campaign.client_name.split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase()}</span>{campaign.client_name}</div>}
          <div>
            <p className="eyebrow">{isAutomation ? "Automation review" : "Review"}</p>
            <h1 className="h1">{campaign.title}</h1>
          </div>
          <p className="rv-meta">
            <span>{packageCountLabel}</span>
            <span className="rv-meta-dot" aria-hidden />
            <span>
              Updated {formatAppDateTime(campaign.updated_at)}
            </span>
          </p>
          {locked ? <div className="cr-receipt" role="status">
            <strong>✓ Approval received{campaign.approved_by ? " from "+campaign.approved_by : ""}</strong>
            <p>The team has your approval. You can return to this link to see the final work and comments.</p>
          </div> : <p className="rv-hero-desc">{facing.detail}</p>}
          {!locked && emails.length>1 && <div className="cr-progress"><progress value={seen} max={emails.length}/><span>{seen} of {emails.length} opened</span></div>}
          {campaign.description ? (
            <p className="rv-hero-desc">{campaign.description}</p>
          ) : null}
        </div>

        <SendPlanDisclosure
          variant="review"
          headingId="send-schedule-heading"
          summary={sendPlanSummary(
            emails.map((email) => email.scheduled_send_at)
          )}
        >
          <ul className="rv-send-plan-list">
            {emails.map((email) => {
              const when = email.scheduled_send_at
                ? formatPacificSend(email.scheduled_send_at)
                : "";
              return (
                <li key={email.id} className="rv-send-plan-row">
                  <span className="rv-send-plan-name">{email.title}</span>
                  <span
                    className={
                      when ? "rv-send-plan-when" : "rv-send-plan-when is-open"
                    }
                  >
                    {when || "Not scheduled yet"}
                  </span>
                </li>
              );
            })}
          </ul>
        </SendPlanDisclosure>

        {isAutomation ? (
          <div className="card card-pad am-map-card">
            <AutomationMap
              triggerLabel={campaign.trigger_label}
              triggerKind={campaign.trigger_kind}
              triggerFormFormat={campaign.trigger_form_format}
              triggerFormHtml={campaign.trigger_form_html}
              triggerFormMediaUrl={campaign.trigger_form_media_url}
              emails={emails.map((email) => ({
                id: email.id,
                title: email.title,
                kind: email.kind,
                delay_ms: email.delay_ms,
                approved_at: email.approved_at,
                open_comments: email.open_comments,
                purpose: email.purpose,
                subject:
                  email.subjects?.find((s) => s.id === email.chosen_subject_id)
                    ?.subject ||
                  email.subjects?.[0]?.subject ||
                  null,
              }))}
              steps={flow}
              selectedId={previewOpen ? activeEmail.id : null}
              previewHint
              onSelectStep={(_stepId, emailId) => {
                if (!emailId) return;
                if (!selectEmail(emailId)) return;
                setPreviewOpen(true);
              }}
            />
          </div>
        ) : emails.length > 1 ? (
          <div className="card rv-switch">
            <span className="rv-switch-count">
              {itemNoun.charAt(0).toUpperCase() + itemNoun.slice(1)}{" "}
              {activeIndex + 1} of {emails.length}
            </span>
            <div className="rv-switch-tabs">
              {emails.map((email, index) => (
                <button
                  key={email.id}
                  type="button"
                  className={`email-tab ${
                    email.id === activeEmail.id ? "active" : ""
                  } ${email.approved_at ? "is-done" : ""}`}
                  onClick={() => selectEmail(email.id)}
                >
                  <span className="email-tab-num">
                    {email.approved_at ? "✓" : index + 1}
                  </span>
                  <span className="email-tab-label">{email.title}</span>
                </button>
              ))}
            </div>
            <div className="rv-switch-nav">
              <button
                className="rv-step"
                aria-label={`Previous ${itemNoun}`}
                disabled={activeIndex <= 0}
                onClick={() => selectEmail(emails[activeIndex - 1].id)}
              >
                ‹
              </button>
              <button
                className="rv-step"
                aria-label={`Next ${itemNoun}`}
                disabled={activeIndex >= emails.length - 1}
                onClick={() => selectEmail(emails[activeIndex + 1].id)}
              >
                ›
              </button>
            </div>
          </div>
        ) : null}

        {isAutomation && !previewOpen ? null : (
        <div
          className={isAutomation ? "modal-backdrop am-preview-layer" : undefined}
          role={isAutomation ? "dialog" : undefined}
          aria-modal={isAutomation ? true : undefined}
          aria-label={
            isAutomation
              ? `${kindLabel((activeEmail.kind ?? "email") as AssetKind)} preview`
              : undefined
          }
          onClick={isAutomation ? () => setPreviewOpen(false) : undefined}
        >
          <div
            className={isAutomation ? "card card-pad am-preview-modal" : undefined}
            onClick={isAutomation ? (e) => e.stopPropagation() : undefined}
          >
            {isAutomation ? (
              <div className="am-preview-head">
                <div>
                  <p className="eyebrow" style={{ margin: 0 }}>
                    {kindLabel((activeEmail.kind ?? "email") as AssetKind)} preview
                  </p>
                  <h2 className="h2" style={{ margin: "4px 0 0" }}>
                    {activeEmail.title}
                  </h2>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setPreviewOpen(false)}
                >
                  Close
                </button>
              </div>
            ) : null}

        <div className={`split-review${landingPreview ? " is-landing" : ""}`}>
          <div className="stack">
            <div className="rv-asset-head" id="review-item" tabIndex={-1}>
              <h2 className="h2">{activeEmail.title}</h2>
              {activeIsAb ? (
                <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                  One approval covers Version A and Version B.
                </p>
              ) : null}
              {activeEmail.approved_at ? (
                <div className="rv-asset-actions">
                  <span className="badge badge-approved">
                    {activeEmail.approved_by
                      ? `Approved by ${activeEmail.approved_by}`
                      : "Approved"}
                  </span>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => unapproveOneEmail(activeEmail.id)}
                    disabled={approving}
                  >
                    Undo
                  </button>
                </div>
              ) : !locked ? (
                <div className="rv-asset-actions">
                  <button
                    className="btn btn-approve btn-sm"
                    onClick={() => approveOneEmail(activeEmail.id)}
                    disabled={approving || !isFullName(authorName)}
                    title={
                      isFullName(authorName)
                        ? undefined
                        : "Add your first and last name to approve."
                    }
                  >
                    Approve this {itemNoun}
                  </button>
                </div>
              ) : null}
            </div>

            <ReviewChanges key={activeEmail.id+previewVariant} token={String(token)} item={activeEmail} variant={previewVariant} />
            {activeIsAb ? (
              <AbVariantBar
                hasB
                variant={previewVariant}
                onChange={(next) => {
                  setPreviewVariant(next);
                  setActivePinId(null);
                }}
                hypothesis={activeEmail.ab_hypothesis}
                splitNote={activeEmail.ab_split_note || abSplitNote(activeEmail)}
                showTestLabel
              />
            ) : null}

            {!locked ? (
              <div className="rv-modebar">
                <div className="rv-segment">
                  <button
                    type="button"
                    className={mode === "general" ? "active" : ""}
                    onClick={() => setMode("general")}
                  >
                    Highlight copy
                  </button>
                  <button
                    type="button"
                    className={mode === "pin" ? "active" : ""}
                    onClick={() => setMode("pin")}
                  >
                    Pin on {itemNoun}
                  </button>
                </div>
                <span className="rv-hint">
                  {mode === "pin"
                    ? `Click anywhere on the ${itemNoun} — a note box opens there.`
                    : "Select any copy — a note box opens on that line."}
                </span>
              </div>
            ) : null}

            <EmailPreview
              html={activeDoc.html}
              interactive={activeDoc.interactive}
              landing={landingPreview}
              pageUrl={landingUrl}
              pins={emailComments}
              activePinId={activePinId}
              pinMode={mode === "pin" && !locked}
              onSelectPin={setActivePinId}
              authorName={authorName}
              onAuthorNameChange={setAuthorName}
              onSubmitInline={locked ? undefined : submitInline}
              onDeleteComment={locked ? undefined : deleteFeedback}
              packageNav={
                emails.length > 1
                  ? {
                      items: emails.map((email) => ({
                        id: email.id,
                        title: email.title,
                      })),
                      activeId: activeEmail.id,
                      onSelect: selectEmail,
                      itemLabel: itemNoun,
                    }
                  : undefined
              }
            />

            {kindUsesSubjects(activeEmail.kind ?? "email") &&
            activeEmail.subjects &&
            activeEmail.subjects.length > 0 ? (
              <div className="card card-pad stack">
                <div>
                  <h2 className="h2" id="review-subjects" tabIndex={-1}>Pick a subject line</h2>
                  <p className="rv-form-sub">
                    Choose the subject line and preview text you want to send.
                    {locked ? "" : " Tap one to select it."}
                  </p>
                </div>
                <div className="subject-options">
                  {activeEmail.subjects.map((s) => {
                    const chosen = activeEmail.chosen_subject_id === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`subject-option ${chosen ? "chosen" : ""}`}
                        disabled={locked}
                        onClick={() => chooseSubject(activeEmail.id, s.id)}
                      >
                        <span className="subject-radio" aria-hidden>
                          {chosen ? "●" : "○"}
                        </span>
                        <span className="subject-text">
                          <span className="subject-line">
                            {s.subject || "(no subject)"}
                          </span>
                          {s.preview_text ? (
                            <span className="subject-preview">
                              {s.preview_text}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <EmailLinks html={activeDoc.html} itemNoun={itemNoun} />
          </div>

          <div className="rv-rail">
            {!locked ? (
              <form className="card card-pad stack" onSubmit={submitComment}>
                <div>
                  <h2 className="h2">{requesting ? "Request changes" : "General feedback"}</h2>
                  <p className="rv-form-sub">
                    Leave a note about <strong>{activeEmail.title}</strong>.
                    Highlight text or pin a note directly on the preview for a specific change.
                  </p>
                </div>

                <div className="field">
                  <label htmlFor="name">Your name</label>
                  <input
                    id="name"
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                    placeholder="First and last name"
                    autoComplete="name"
                  />
                  <span className="rv-label-note">Used to sign comments and approval.</span>
                </div>

                <div className="field">
                  <label htmlFor="body">Comment</label>
                  <textarea
                    id="body"
                    value={body}
                    aria-invalid={formError === "Add a comment or attach an image." || undefined}
                    aria-describedby={formError ? "review-form-error" : undefined}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder={
                      isBlogReview
                        ? "Overall thoughts, headline, accuracy, tone..."
                        : "Overall thoughts, tone, offer, CTA..."
                    }
                  />
                </div>

                <div className="field">
                  <label>
                    Attach images{" "}
                    <span className="rv-label-note">
                      (optional, up to {MAX_IMAGES})
                    </span>
                  </label>
                  {images.length > 0 ? (
                    <div className="rv-thumbs">
                      {images.map((img) => (
                        <div key={img.id} className="rv-thumb">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={img.dataUrl} alt="attachment preview" />
                          <button
                            type="button"
                            className="rv-thumb-x"
                            onClick={() => removeImage(img.id)}
                            aria-label="Remove image"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {images.length < MAX_IMAGES ? (
                    <label
                      className={`rv-filepick ${imgBusy ? "is-busy" : ""}`}
                    >
                      {imgBusy
                        ? "Processing images..."
                        : images.length > 0
                          ? "Add another image"
                          : "Choose images"}
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        disabled={imgBusy}
                        onChange={(e) => {
                          addFiles(e.target.files);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  ) : null}
                </div>

                {formError ? (
                  <p id="review-form-error" className="rv-notice rv-notice-bad" role="alert">{formError}</p>
                ) : null}
                {formMessage ? (
                  <p className="rv-notice rv-notice-ok" role="status">{formMessage}</p>
                ) : null}

                <button
                  className="btn"
                  type="submit"
                  disabled={submitting || imgBusy}
                >
                  {submitting ? "Sending..." : requesting ? "Send change request" : "Send feedback"}
                </button>
              </form>
            ) : null}

            <div className="card card-pad stack">
              <h2 className="h2">Comments on this {itemNoun}</h2>
              {emailComments.length === 0 ? (
                <div className="empty">No comments on this {itemNoun} yet.</div>
              ) : (
                <div className="comment-list">
                  {emailComments.map((c) => {
                    const pinNumber =
                      c.type === "inline" && c.pin_x !== null
                        ? inlinePins.findIndex((p) => p.id === c.id) + 1
                        : 0;
                    const quoteNumber = isCopyQuote(c)
                      ? quoteComments.findIndex((q) => q.id === c.id) + 1
                      : 0;
                    return (
                      <div
                        key={c.id}
                        className={`comment-card ${c.resolved ? "resolved" : ""} ${
                          activePinId === c.id ? "active" : ""
                        } ${c.type === "inline" ? "is-pinned" : ""}`}
                        onClick={() =>
                          (c.type === "inline" || isCopyQuote(c)) &&
                          setActivePinId(c.id)
                        }
                      >
                        <div className="rv-comment-head">
                          <span className="rv-avatar" aria-hidden>
                            {initials(c.author_name)}
                          </span>
                          <span className="rv-comment-who">
                            <span className="rv-comment-name">
                              {c.author_name}
                            </span>
                            <span className="rv-comment-when">
                              {formatAppDateTime(c.created_at)}
                            </span>
                          </span>
                          {c.resolved ? (
                            <span className="rv-chip is-resolved">Resolved</span>
                          ) : isCopyQuote(c) ? (
                            <span className="rv-chip is-quote">
                              Highlight {quoteNumber}
                            </span>
                          ) : c.type === "inline" ? (
                            <span className="rv-chip is-pin">
                              Pin {pinNumber}
                            </span>
                          ) : (
                            <span className="rv-chip">General</span>
                          )}
                        </div>

                        {isCopyQuote(c) ? (
                          <blockquote className="comment-quote">
                            {c.quote_text}
                          </blockquote>
                        ) : null}

                        {c.body ? (
                          <div className="comment-body">{c.body}</div>
                        ) : null}

                        {c.attachments && c.attachments.length > 0 ? (
                          <div className="rv-attachments">
                            {c.attachments.map((a) => (
                              <a
                                key={a.id}
                                href={`/api/attachments/${a.id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={`/api/attachments/${a.id}`}
                                  alt="feedback attachment"
                                />
                              </a>
                            ))}
                          </div>
                        ) : null}

                        {c.replies && c.replies.length > 0 ? (
                          <div className="reply-thread">
                            {c.replies.map((r) => (
                              <div
                                key={r.id}
                                className={`reply ${r.is_admin ? "reply-admin" : ""}`}
                              >
                                <div className="reply-head">
                                  {r.author_name}
                                  {r.is_admin ? " · Team" : ""} ·{" "}
                                  {formatAppDateTime(r.created_at)}
                                </div>
                                <div className="reply-body">{r.body}</div>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {!locked ? (
                          <div
                            className="reply-form"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              aria-label={`Reply to ${c.author_name}`}
                              value={replyDrafts[c.id] || ""}
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({
                                  ...prev,
                                  [c.id]: e.target.value,
                                }))
                              }
                              placeholder="Reply..."
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  submitReply(c.id);
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={
                                replyingId === c.id ||
                                !(replyDrafts[c.id] || "").trim()
                              }
                              onClick={() => submitReply(c.id)}
                            >
                              {replyingId === c.id ? "..." : "Reply"}
                            </button>
                            {c.type === "inline" || isCopyQuote(c) ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setActivePinId(c.id)}
                              >
                                Show in email
                              </button>
                            ) : null}
                            {replyNoteId === c.id ? (
                              <span className="rv-reply-sent" role="status">Reply sent</span>
                            ) : null}
                            {c.type === "inline" ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => deleteFeedback(c.id)}
                              >
                                Delete
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
          </div>
        </div>
        )}

        <section className="rv-approve rv-approve-summary" id="approve" tabIndex={-1} aria-label="Approval">
          <div className="rv-approve-copy">
            <span className="rv-approve-title">
              {locked ? facing.label : emails.length > 1 ? "Approve the package" : "Approve"}
            </span>
            <p className="rv-approve-sub">
              {locked
                ? `${campaign.approved_by ? `Approved by ${campaign.approved_by}. ` : ""}${facing.detail}`
                : isBlogReview && emails.length === 1
                  ? "Read the post, leave comments if anything needs a change, then approve."
                  : emails.length > 1
                    ? `This covers all ${emails.length} items. Open each one, then approve.`
                    : facing.detail}
            </p>
            {approveGate.ok && approveGate.subjects.length > 0 ? (
              <ul className="rv-approve-subjects">
                {approveGate.subjects.map((row) => (
                  <li key={row.title}>
                    <span>{emails.length > 1 ? row.title : "Subject"}</span>
                    {row.subject}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {locked ? null : (
            <div className="rv-approve-actions">
              {!approveGate.ok ? (
                <p className="rv-approve-hint" role="status">{approveGate.reason}</p>
              ) : null}
              <button
                className="btn btn-approve"
                type="button"
                onClick={approveEmail}
                disabled={approving || !approveGate.ok}
              >
                {approving ? "Sending..." : approveCta}
              </button>
            </div>
          )}
        </section>
        {message ? <p className="rv-notice rv-notice-ok" role="status">{message}</p> : null}
        {error ? <p className="rv-notice rv-notice-bad" role="alert">{error}</p> : null}
      </main>
      {!locked && !(isAutomation && previewOpen) && (
        <nav className="cr-actions" aria-label="Review actions">
          <span>{emails.length>1 ? packageCountLabel : activeEmail.title}</span>
          <button type="button" className="btn btn-ghost" onClick={()=>{
            setRequesting(true);
            if(isAutomation){selectEmail(activeEmail.id);setPreviewOpen(true)}
            reveal("body");
          }}>Request changes</button>
          <button type="button" className="btn cr-primary" onClick={proceed}>{nextAction} →</button>
        </nav>
      )}
    </div>
  );
}
