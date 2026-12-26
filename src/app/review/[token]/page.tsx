"use client";

import { type ReactNode, useRef, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { usePersistentReviewDraft } from "@/hooks/usePersistentReviewDraft";
import { useReviewPosition } from "@/hooks/useReviewPosition";
import { readReviewResume, reviewDraftKey, rememberReviewerName, rememberedReviewerName } from "@/lib/review-drafts";
import { postReview } from "@/lib/review-request";
import { DraftIndicator } from "@/components/reviews/DraftIndicator";
import { ReviewInbox } from "@/components/reviews/ReviewInbox";
import "./review.css";
import { ReviewChanges } from "./ReviewChanges";
import { feedbackName, FEEDBACK_NAME_ERROR } from "@/lib/reviewer-name";
import { subjectIsChosen } from "@/lib/review-flow";
import { formatAppDateTime } from "@/lib/format-time";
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
  renderAssetDoc,
  type AssetKind,
  type BodyFormat,
} from "@/lib/asset-kinds";
import {
  buildAutomationTree,
  type FlowTreeNode,
  coercePresentation,
  type FlowStepRecord,
} from "@/lib/automation-map";
import { isCopyQuote } from "@/lib/copy-quote";
import { AbVariantBar } from "@/components/AbVariantBar";
import { abSplitNote, emailIsAb } from "@/lib/ab-test";
import { formatPacificSend } from "@/lib/period";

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
  reviewDigest: string;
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

function FitEmail({ storageKey }: { storageKey?: string }) {
  const [fit, setFit] = useState(false);
  useEffect(() => {
    if (!storageKey) return;
    try { setFit(localStorage.getItem(`${storageKey}:reading-fit`) === "1"); } catch { /* Use reading size. */ }
  }, [storageKey]);
  useEffect(() => {
    if (!fit) return;
    const frame = document.querySelector<HTMLElement>(".split-review .preview-frame-wrap");
    if (!frame) return;
    const container = frame.parentElement!;
    const dialog = frame.closest("dialog");
    const resize = () => {
      const available = (dialog?.clientHeight || window.innerHeight) - 230;
      frame.style.width = container.clientWidth + "px";
      frame.style.zoom = String(Math.min(1, Math.max(80, available) / frame.offsetHeight));
      frame.scrollIntoView({ block: "center" });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    observer.observe(container);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      frame.style.removeProperty("zoom");
      frame.style.removeProperty("width");
    };
  }, [fit]);
  return (
    <button className="fit-email" aria-pressed={fit} onClick={() => {
      setFit(!fit);
      try { if (storageKey) localStorage.setItem(`${storageKey}:reading-fit`, fit ? "0" : "1"); } catch { /* Optional preference. */ }
      if (fit) requestAnimationFrame(() => document.querySelector(".preview-frame-wrap")?.scrollIntoView({ block: "start" }));
    }}>
      {fit ? "Reading size" : "Fit whole email"}
    </button>
  );
}

function ReviewWindow({ popup, title, close, children }: {
  popup: boolean;
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [popup]);
  if (!popup) return <>{children}</>;
  return (
    <dialog ref={ref} className="review-window" aria-label={title}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <button className="review-dismiss" aria-label="Close review" onClick={close}>×</button>
      {children}
    </dialog>
  );
}

export default function ReviewPage() {
  const { token } = useParams<{ token: string }>();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [flow, setFlow] = useState<FlowStepRecord[]>([]);
  const [activeEmailId, setActiveEmailId] = useState<string | null>(null);
  const [previewVariant, setPreviewVariant] = useState<"a" | "b">("a");
  const [loadedToken, setLoadedToken] = useState<string | null>(null);
  const [reviewerScope, setReviewerScope] = useState<string | null>(null);
  const [internalViewer, setInternalViewer] = useState(false);
  const [focusReview, setFocusReview] = useState(false);
  const [changingEmail, setChangingEmail] = useState(false);
  const initialContext = useRef<string | null>(null);
  const inlineDraftWriter = useRef<(() => Promise<boolean>) | null>(null);
  const registerInlineDraft = useCallback((writer: (() => Promise<boolean>) | null) => { inlineDraftWriter.current = writer; }, []);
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
  const [inlineSubmitting, setInlineSubmitting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [images, setImages] = useState<LocalImage[]>([]);
  const [imgBusy, setImgBusy] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const workspaceKey = reviewerScope && loadedToken === token ? reviewDraftKey(reviewerScope, token, "workspace", "a", "resume") : null;
  const draftKey = reviewerScope && loadedToken === token && activeEmailId ? reviewDraftKey(reviewerScope, token, activeEmailId, previewVariant) : null;
  const draftValue = useMemo(() => ({ body, images, replyDrafts, authorName }), [body, images, replyDrafts, authorName]);
  const draft = usePersistentReviewDraft(draftKey, draftValue, saved => {
    setBody(typeof saved?.body === "string" ? saved.body : "");
    setImages(Array.isArray(saved?.images) ? saved.images : []);
    if ((saved as (typeof saved & { imagesNeedReattaching?: boolean }))?.imagesNeedReattaching) setFormError("Your text draft was recovered, but the images need to be attached again.");
    setReplyDrafts(saved?.replyDrafts && typeof saved.replyDrafts === "object" ? saved.replyDrafts : {});
    if (typeof saved?.authorName === "string" && saved.authorName) setAuthorName(saved.authorName);
    if (saved?.body || saved?.images?.length) setRequesting(true);
  }, value => Boolean(value.body.trim() || value.images.length || Object.values(value.replyDrafts).some(text => text.trim())));
  useReviewPosition(!loading && workspaceKey ? workspaceKey : null, { emailId: activeEmailId || "", variant: previewVariant, focus: focusReview });
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [stage, setStage] = useState("Start");
  const [ready, setReady] = useState<Record<string, string>>({});
  const [signature, setSignature] = useState("");
  const [reviewed, setReviewed] = useState<string[]>([]);
  const [savingChoice, setSavingChoice] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  async function submitReply(commentId: string) {
    const text = (replyDrafts[commentId] || "").trim();
    if (!text) return;
    setReplyingId(commentId);
    const name = feedbackName(authorName);
    if (!name) {
      setFormError(FEEDBACK_NAME_ERROR);
      setReplyingId(null);
      return;
    }
    if (!guided) rememberReviewerName(token, name);
    const res = await postReview(`/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        replyTo: commentId,
        body: text,
        authorName: name,
      }),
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
    const saved = rememberedReviewerName(token);
    setAuthorName(feedbackName(saved) || "");
  }, [token]);

  // silent = true skips the full-page loading state so a reply, approval, or
  // comment submit doesn't blank the whole screen out from under the client
  // mid-interaction; only the initial mount load shows it.
  async function load(
    keepEmailId?: string | null,
    opts?: { silent?: boolean },
  ) {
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
      const scope = data.viewer?.scope || "guest";
      setLoadedToken(token); setReviewerScope(scope); setInternalViewer(data.viewer?.internal === true);
      const contextKey = reviewDraftKey(scope, token, "workspace", "a", "resume");
      const resume = initialContext.current !== token ? readReviewResume(contextKey) : null;
      if (initialContext.current !== token) {
        initialContext.current = token;
        if (resume) { setPreviewVariant(resume.variant); setFocusReview(resume.focus); }
      }
      setCampaign(data.campaign);
      setEmails(data.emails || []);
      setFlow(data.flow || []);
      setComments(data.comments || []);

      const nextId =
        keepEmailId &&
        (data.emails || []).some((e: EmailItem) => e.id === keepEmailId)
          ? keepEmailId
          : resume?.emailId && (data.emails || []).some((e: EmailItem) => e.id === resume.emailId) ? resume.emailId
          : activeEmailId &&
              (data.emails || []).some((e: EmailItem) => e.id === activeEmailId)
            ? activeEmailId
            : data.emails?.[0]?.id || null;
      setActiveEmailId(nextId);
      const hiddenUntilClick = data.campaign?.presentation === "automation";
      if (nextId && !hiddenUntilClick) {
        setOpenedIds((prev) =>
          prev.includes(nextId) ? prev : [...prev, nextId],
        );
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
    [emails, activeEmailId],
  );

  const activeIsAb = activeEmail
    ? emailIsAb(activeEmail) || Boolean(activeEmail.ab_test)
    : false;

  const emailComments = useMemo(
    () =>
      comments.filter((c) => {
        const onEmail =
          !activeEmail || c.email_id === activeEmail.id || !c.email_id;
        if (!onEmail) return false;
        if (!activeIsAb) return true;
        return (c.variant || "a") === previewVariant;
      }),
    [comments, activeEmail, activeIsAb, previewVariant],
  );

  const inlinePins = useMemo(
    () =>
      emailComments.filter(
        (c) => c.type === "inline" && c.pin_x !== null && c.pin_y !== null,
      ),
    [emailComments],
  );

  const quoteComments = useMemo(
    () => emailComments.filter(isCopyQuote),
    [emailComments],
  );

  async function changeEmail(emailId: string) {
    if (changingEmail || emailId === activeEmailId) return;
    setChangingEmail(true);
    try {
      const saved = await draft.saveNow();
      const pinSaved = inlineDraftWriter.current ? await inlineDraftWriter.current() : true;
      if (!saved || !pinSaved) {
        setFormError("Your draft could not be saved. Keep this email open and try again.");
        return;
      }
      selectEmail(emailId);
    } finally { setChangingEmail(false); }
  }
  function selectEmail(emailId: string) {
    if (emailId !== activeEmailId) {
      if (!draft.ready) return false;
      if (draft.status === "unavailable" && (body.trim() || images.length)) {
        setFormError("Your draft could not be saved. Keep this email open until you send the feedback.");
        return false;
      }
      setBody("");
      setImages([]);
      setFormMessage("");
      setFormError("");
      setRequesting(false);
    }
    setStage("Design");
    setMessage("");
    setError("");
    setActiveEmailId(emailId);
    setPreviewVariant("a");
    setOpenedIds((prev) =>
      prev.includes(emailId) ? prev : [...prev, emailId],
    );
    setActivePinId(null);
    setMode("general");
    return true;
  }

  async function chooseSubject(emailId: string, subjectId: string) {
    if (savingChoice) return;
    setSavingChoice(true);
    setError("");
    try {
      const current = emails.find((e) => e.id === emailId);
      // Clicking the already-chosen option clears it (toggle off).
      const next = current?.chosen_subject_id === subjectId ? null : subjectId;
      const res = await postReview(`/api/review/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chooseSubject: { emailId, subjectId: next } }),
      });
      if (res.ok) await load(emailId, { silent: true });
      else setError("Could not save your subject. Try again.");
    } catch {
      setError("Could not save your subject. Check your connection.");
    } finally {
      setSavingChoice(false);
    }
  }

  async function unapproveOneEmail(emailId: string) {
    setApproving(true);
    setError("");
    setMessage("");
    const res = await postReview(`/api/review/${token}`, {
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
    const noun = kindNoun(
      emails.find((e) => e.id === emailId)?.kind ?? "email",
    );
    if (
      !confirm(
        `Approve this ${noun}? This tells the team this one is good to go.`,
      )
    ) {
      return;
    }
    setApproving(true);
    setError("");
    setMessage("");
    try {
      if (!guided) rememberReviewerName(token, name);
      const res = await postReview(`/api/review/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approveEmail: emailId,
          approverName: name,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || `Could not approve this ${noun}.`);
        return;
      }
      const data = await res.json();
      setMessage(
        data.message ||
          `${noun.charAt(0).toUpperCase() + noun.slice(1)} approved.`,
      );
      await load(emailId, { silent: true });
    } catch {
      setError("Could not confirm approval. Refresh to check its status.");
    } finally {
      setApproving(false);
    }
  }

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    if (!activeEmail || !draft.ready) return;
    setSubmitting(true);
    setFormError("");
    setFormMessage("");

    if (!body.trim() && images.length === 0) {
      setFormError("Add a comment or attach an image.");
      setSubmitting(false);
      return;
    }

    const name = feedbackName(authorName);
    if (!name) {
      setFormError(FEEDBACK_NAME_ERROR);
      setSubmitting(false);
      return;
    }
    if (!guided) rememberReviewerName(token, name);

    const res = await postReview(`/api/review/${token}`, {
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
    setMode("general");
    setFormMessage("Feedback sent. The team can now review your note.");
    if (guided) {
      setReady((prev) => ({ ...prev, [activeEmail.id]: "" }));
      if (isFlow) {
        await load(activeEmail.id, { silent: true });
        return;
      }
      goToStep("Design");
    }
    load(activeEmail.id, { silent: true });
  }

  async function submitInline(
    payload: InlineFeedbackPayload,
  ): Promise<boolean> {
    if (!activeEmail || !draft.ready) return false;
    setFormError("");
    setFormMessage("");
    if (!feedbackName(payload.authorName)) {
      setFormError(FEEDBACK_NAME_ERROR);
      return false;
    }
    setAuthorName(payload.authorName);
    if (!guided) rememberReviewerName(token, payload.authorName);

    setInlineSubmitting(true);
    try {
      const res = await postReview(`/api/review/${token}`, {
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
      const result = await res.json();
      if (!res.ok || !result.comment?.id) {
        setFormError(result.error || "Could not save your note. Please try again.");
        return false;
      }
      // The save response is authoritative. Do not reload the preview or reset
      // pin mode: the reviewer should be able to place the next note immediately.
      setComments(prev => [...prev.filter(c => c.id !== result.comment.id), result.comment]);
      if (result.campaign) setCampaign(result.campaign);
      setRequesting(false);
      setFormMessage("Note saved. You can add another note without refreshing.");
      if (guided) setReady(prev => ({ ...prev, [activeEmail.id]: "" }));
      setReplyNoteId(null);
      return true;
    } catch {
      setFormError("Could not save your note. Your draft is still here; please try again.");
      return false;
    } finally { setInlineSubmitting(false); }
  }

  async function deleteFeedback(commentId: string) {
    const note = comments.find((c) => c.id === commentId);
    if (!confirm(note?.replies?.length
      ? "Delete this note and its replies? This cannot be undone."
      : "Delete this note? This cannot be undone.")) return;
    setFormError("");
    const res = await postReview(`/api/review/${token}`, {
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
    await load(activeEmailId, { silent: true });
    setFormMessage("");
    if (guided) setMode("general");
  }

  async function approveEmail() {
    if (body.trim() || images.length) {
      setRequesting(true);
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
          : "This will let the email team know this campaign is approved. Continue?",
      )
    ) {
      return;
    }
    setApproving(true);
    setError("");
    setMessage("");
    if (!guided) rememberReviewerName(token, name);
    const res = await postReview(`/api/review/${token}`, {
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
        : "Got it. The email team has been notified this is approved.",
    );
    await load(activeEmailId, { silent: true });
    document.getElementById("review-start")?.scrollIntoView({ block: "start" });
  }

  if (loading) {
    return (
      <div className="login-wrap">
        <p className="muted" role="status">
          Loading campaign...
        </p>
      </div>
    );
  }

  if (error && !campaign) {
    return (
      <div className="login-wrap">
        <div className="card login-card">
          <h1>
            {error.includes("Version B")
              ? "Not ready for review"
              : "Link not found"}
          </h1>
          <p className="muted" role="alert">
            {error}
          </p>
        </div>
      </div>
    );
  }

  if (!campaign || !activeEmail) return null;

  const locked = campaign.status === "approved";
  // Copy adapts per item so a blog/deck/mock-up isn't called an "email".
  const previewSource =
    previewVariant === "b" && activeIsAb
      ? { ...activeEmail, html_content: activeEmail.html_content_b || "" }
      : activeEmail;
  const activeDoc = renderAssetDoc(previewSource);
  const landingPreview = isLandingPageAsset(activeEmail);
  const landingUrl = landingPreview ? landingPreviewUrl(activeEmail) : null;
  const itemNoun = kindNoun(activeEmail.kind ?? "email");
  const isFlow = coercePresentation(campaign.presentation) === "automation";
  const approvalChannel = approvalChannelForAssets(emails.map((e) => e.kind));
  const isBlogReview = approvalChannel === "blog";
  const approveCta = clientApproveCta(approvalChannel, emails.length);
  const facing = clientReviewCopy(
    campaign.status,
    Boolean(campaign.internally_approved),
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

  const guided = isFlow || emails.every((e) => (e.kind ?? "email") === "email");
  const isAutomation = isFlow && locked;
  const overview = isFlow && !locked && stage === "Start";
  const summary = stage === "Summary";
  const tree = buildAutomationTree({
    triggerKind: campaign.trigger_kind,
    triggerLabel: campaign.trigger_label,
    emails,
    steps: flow,
  });
  const flowItems = new Set<string>();
  function visit(nodes: FlowTreeNode[]) {
    for (const node of nodes) {
      if (node.type === "condition") {
        visit(node.yes);
        visit(node.no);
      } else if (node.type === "email") {
        flowItems.add(node.emailId);
      }
    }
  }
  if (isFlow) visit(tree.nodes);
  const hasSubject =
    !!activeEmail.subjects?.length &&
    kindUsesSubjects(activeEmail.kind ?? "email");
  const stages = hasSubject
    ? ["Design", "Subject", "Sign-off"]
    : ["Design", "Sign-off"];
  const currentEmail = activeEmail;
  const chosenSubject =
    activeEmail.subjects?.length === 1
      ? activeEmail.subjects[0]
      : activeEmail.subjects?.find(
          (s) => s.id === activeEmail.chosen_subject_id,
        );
  const hasNotes = (e: EmailItem) =>
    e.open_comments > 0 ||
    comments.some((c) => c.email_id === e.id && !c.resolved);
  const pendingFeedback = hasNotes(activeEmail) || !!formMessage;
  const draftPending = !!body.trim() || images.length > 0;
  const design = !guided || stage === "Design" || stage === "Start" || locked;
  const isReady = (e: EmailItem) =>
    !!ready[e.id] &&
    ready[e.id] === e.reviewDigest &&
    !hasNotes(e) &&
    !e.approved_at;
  const signing = emails.filter(isReady);
  const flowReady =
    emails.every(
      (e) =>
        !hasNotes(e) && (isReady(e) || !!e.approved_at) && flowItems.has(e.id),
    ) && !comments.some((c) => !c.resolved);
  const nextReview = emails.find(
    (e) => !e.approved_at && !isReady(e) && !hasNotes(e),
  );
  const approvedCount = emails.filter(
    (e) => !hasNotes(e) && (isReady(e) || e.approved_at),
  ).length;
  const canSign = isFlow ? flowReady : signing.length > 0;
  async function signReview() {
    if (!canSign || !isFullName(signature) || approving) return;
    setApproving(true);
    setError("");
    setMessage("");
    try {
      const selected = isFlow ? emails : signing;
      const res = await fetch("/api/review/" + token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approverName: signature.trim(),
          signReview: selected.map((e) => ({
            id: e.id,
            digest: e.reviewDigest,
          })),
        }),
      });
      const result = await res.json();
      if (!res.ok) {
        setError(result.error || "Could not confirm approval.");
        return;
      }
      setReady({});
      setSignature("");
      await load(currentEmail.id, { silent: true });
      if (!result.allApproved)
        setMessage(
          "Approval received. Emails with feedback or pending review stay open.",
        );
    } catch {
      setError(
        "Could not confirm approval. Refresh to check the latest status.",
      );
    } finally {
      setApproving(false);
    }
  }
  function reviewItem(e: EmailItem) {
    if (approving || !selectEmail(e.id)) return;
    setReviewed((prev) => prev.filter((id) => id !== e.id));
    goToStep("Design");
  }
  function goToStep(step: string) {
    setStage(step);
    setMode("general");
    setRequesting(false);
    requestAnimationFrame(() => {
      if (isFlow && (step === "Design" || step === "Subject")) {
        document.querySelector(".review-window")?.scrollTo(0, 0);
      } else {
        document.getElementById("review-start")?.scrollIntoView({ block: "start" });
      }
    });
  }
  function returnToMap() {
    setStage("Start");
    setRequesting(false);
    setMode("general");
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>(
        `[data-review-email="${CSS.escape(currentEmail.id)}"]`,
      );
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  function advance() {
    if (
      !pendingFeedback &&
      !currentEmail.approved_at &&
      (!hasSubject || stage === "Subject")
    ) {
      setReady((prev) => ({
        ...prev,
        [currentEmail.id]: currentEmail.reviewDigest,
      }));
    }
    if (isFlow) return returnToMap();
    const visited = [...reviewed, currentEmail.id];
    setReviewed(visited);
    const next = emails.find(
      (e) => !visited.includes(e.id) && !e.approved_at && !isReady(e),
    );
    if (next) {
      if (selectEmail(next.id)) goToStep("Design");
    } else goToStep("Summary");
  }
  function feedback() {
    setMode("general");
    setRequesting(true);
    reveal("body");
  }
  const seen = emails.filter((e) => openedIds.includes(e.id)).length;
  const unopened = emails.find((e) => !openedIds.includes(e.id));
  const undecided = emails.find(
    (e) =>
      !subjectIsChosen({
        id: e.id,
        title: e.title,
        subjects: e.subjects,
        chosenSubjectId: e.chosen_subject_id,
      }),
  );
  const nextAction = unopened
    ? "Next item"
    : undecided
      ? "Choose subject"
      : "Review approval";
  function reveal(id: string) {
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      el?.scrollIntoView({ block: id === "review-item" ? "start" : "center" });
      el?.focus({ preventScroll: true });
    });
  }
  function proceed() {
    const next = unopened || undecided;
    if (next && next.id !== activeEmailId) {
      if (!selectEmail(next.id)) return;
    }
    if (isAutomation && next) {
      setPreviewOpen(true);
    }
    reveal(
      unopened
        ? "review-item"
        : undecided
          ? "review-subjects"
          : !isFullName(authorName)
            ? "approval-name"
            : "approve",
    );
  }

  return (
    <div
      className={`app-shell review-page${focusReview ? " is-focus-review" : ""}${isAutomation ? "" : " cr-simple"}${requesting ? " cr-editing" : ""}${landingPreview ? " is-landing-preview" : ""}`}
    >
      <SkipLink />
      <header className="topbar">
        <Brand />
        <span className={`rv-status is-${facing.tone}`}>{facing.label}</span>
      </header>

      <main id="main" className="container container-wide stack">
        {internalViewer && <ReviewInbox currentId={campaign.id} revision={campaign.status} disabled={submitting || inlineSubmitting || approving || savingChoice || Boolean(replyingId) || changingEmail} beforeNavigate={async () => (await draft.saveNow()) && (inlineDraftWriter.current ? await inlineDraftWriter.current() : true)} />}
        <div className="rv-hero" id="review-start">
          {campaign.client_name && (
            <div className="cr-client">
              <span aria-hidden="true">
                {campaign.client_name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((w) => w[0])
                  .join("")
                  .toUpperCase()}
              </span>
              {campaign.client_name}
            </div>
          )}
          <div>
            <p className="eyebrow">{isFlow ? "Automation review" : "Review"}</p>
            <h1 className="h1">{campaign.title}</h1>
          </div>
          {locked ? (
            <div className="cr-receipt" role="status">
              <strong>
                ✓ Approval received
                {campaign.approved_by ? " from " + campaign.approved_by : ""}
              </strong>
              <p>
                The team has your approval. You can return to this link to see
                the final work and comments.
              </p>
            </div>
          ) : campaign.status === "in_review" ? null : (
            <p className="rv-hero-desc">{facing.detail}</p>
          )}
          {!guided && !locked && emails.length > 1 && (
            <div className="cr-progress">
              <progress value={seen} max={emails.length} />
              <span>
                {seen} of {emails.length} opened
              </span>
            </div>
          )}
          {campaign.description ? (
            <p className="rv-hero-desc">{campaign.description}</p>
          ) : null}
        </div>

        {isFlow && !locked && !summary && (
          <section className="mg-guide">
            <h2 className="h2">Review the sequence</h2>
            <p>
              Follow the map below. Review each email, then sign once for the
              entire automation.
            </p>
          </section>
        )}
        {isFlow ? (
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
                open_comments: email.open_comments || (hasNotes(email) ? 1 : 0),
                purpose: email.purpose,
                reviewReady: locked ? undefined : isReady(email),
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
                if (!locked) {
                  const item = emails.find((e) => e.id === emailId);
                  if (item) reviewItem(item);
                  return;
                }
                if (!selectEmail(emailId)) return;
                setPreviewOpen(true);
              }}
            />
          </div>
        ) : null}

        {guided && (locked || summary) && (
          <section className="mg-guide">
            <h2 className="h2">
              {locked
                ? "Review summary"
                : isFlow
                  ? "Automation sign-off"
                  : "Final review"}
            </h2>
            {!locked && (
              <p>
                {isFlow
                  ? "Sign once for the full email sequence. MEG manages timing."
                  : "Only emails marked ready will be approved. MEG manages scheduling."}
              </p>
            )}
            {emails.map((e) => (
              <div key={e.id} className="mg-choice">
                <button
                  disabled={approving}
                  className="mg-row"
                  onClick={() => {
                    if (locked) {
                      selectEmail(e.id);
                      if (isFlow) setPreviewOpen(true);
                      reveal("review-item");
                    } else reviewItem(e);
                  }}
                >
                  <span>
                    {e.title}
                    <small>
                      {
                        (e.subjects?.length === 1
                          ? e.subjects[0]
                          : e.subjects?.find(
                              (s) => s.id === e.chosen_subject_id,
                            )
                        )?.subject
                      }
                    </small>
                  </span>
                  <strong>
                    {e.approved_at || locked
                      ? "Approved"
                      : hasNotes(e)
                        ? "Feedback sent"
                        : isReady(e)
                          ? "Ready"
                          : "Pending"}{" "}
                    ›
                  </strong>
                </button>
                {isReady(e) && !locked && (
                  <button
                    className="mg-remove"
                    disabled={approving}
                    aria-label={"Review " + e.title + " later"}
                    onClick={() =>
                      setReady((prev) => ({ ...prev, [e.id]: "" }))
                    }
                  >
                    Review later
                  </button>
                )}
              </div>
            ))}
            {!locked && !canSign && (
              <p role="status">
                {isFlow
                  ? "Approval is on hold until every email is reviewed and all feedback is resolved."
                  : "Nothing is ready to sign yet. Select an email to review it."}
              </p>
            )}
            {!locked && canSign && (
              <>
                <label className="field">
                  First and last name
                  <input
                    placeholder="Your full name"
                    autoComplete="name"
                    disabled={approving}
                    value={signature}
                    onChange={(e) => setSignature(e.target.value)}
                  />
                </label>
                <button
                  className="btn mg-sign"
                  disabled={approving || !isFullName(signature)}
                  onClick={signReview}
                >
                  {approving
                    ? "Signing…"
                    : isFlow
                      ? "Approve automation"
                      : "Approve " +
                        signing.length +
                        (signing.length === 1 ? " email" : " emails") +
                        " & finish"}
                </button>
              </>
            )}
          </section>
        )}
        <ReviewWindow popup={isFlow && !locked && !overview && !summary}
          title={activeEmail.title} close={() => {
            if (submitting || inlineSubmitting || savingChoice || approving) return;
            if (!draft.ready) return;
            returnToMap();
          }}>
        {guided && !locked && !overview && !summary && (
          <section className="mg-guide">
            {!isFlow && emails.length > 1 && (
              <nav className="batch-emails" aria-label={`Browse all ${emails.length} emails`}>
                {emails.map((email, index) => {
                  const status = hasNotes(email) ? "Feedback sent"
                    : email.approved_at ? "Approved" : isReady(email) ? "Ready" : "";
                  return (
                    <button
                      type="button"
                      key={email.id}
                      title={email.title}
                      aria-current={email.id === activeEmail.id ? "step" : undefined}
                      disabled={submitting || inlineSubmitting || savingChoice || approving || changingEmail || !draft.ready}
                      onClick={() => {
                        if (email.id === activeEmail.id) return;
                        void changeEmail(email.id);
                      }}
                    >
                      Email {index + 1}
                      {status && <small>{status}</small>}
                    </button>
                  );
                })}
              </nav>
            )}
            <div className="mg-title" aria-live="polite">
              <span>
                Email {emails.indexOf(activeEmail) + 1} of {emails.length}
              </span>
              <strong>{activeEmail.title}</strong>
            </div>
            <ol aria-label="Review progress">
              {stages.map((label, i) => (
                <li
                  key={label}
                  aria-current={i === (design ? 0 : 1) ? "step" : undefined}
                  className={i <= (design ? 0 : 1) ? "passed" : ""}
                >
                  {isFlow && label === "Sign-off" ? "Map" : label}
                </li>
              ))}
            </ol>
            {pendingFeedback && !activeEmail.approved_at && (
              <p role="status">
                {isFlow
                  ? "Feedback sent. Add more notes or choose Done with feedback to return to the map."
                  : "Feedback sent. This email will stay pending while the team reviews your notes."}
              </p>
            )}
          </section>
        )}
        {!locked && !overview && !summary && (!guided || design) && !activeEmail.approved_at && (
              <div className="review-feedback-tools" role="group" aria-label="Review feedback tools">
                <div className="review-workspace-controls"><button type="button" aria-pressed={focusReview} onClick={() => setFocusReview(value => !value)}>{focusReview ? "Exit focus review" : "Focus review"}</button>{changingEmail ? <span role="status">Saving before switching…</span> : <DraftIndicator status={draft.status} hasDraft={Boolean(body.trim() || images.length || Object.values(replyDrafts).some(text => text.trim()))} />}</div>
                <div className="mg-feedback">
                  {!isFlow && pendingFeedback && emailComments.length > 0 && (
                    <button onClick={() => reveal("review-notes")}>View notes</button>
                  )}
                  <button
                    disabled={!draft.ready || submitting}
                    aria-pressed={mode === "pin"}
                    onClick={() => {
                      setRequesting(false);
                      setMode(mode === "pin" ? "general" : "pin");
                    }}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" />
                      <circle cx="12" cy="10" r="3" />
                    </svg>
                    {mode === "pin" ? "Stop pinning" : "Pin feedback"}
                  </button>
                  <button type="button" disabled={!draft.ready || submitting} onClick={() => { setRequesting(false); setMode("general"); }}>Highlight copy</button>
                  <button type="button" onClick={() => feedback()}>
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      <path d="M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-6 4V5Z" />
                    </svg>
                    General feedback
                  </button>
                </div>
                <p>
                  {mode === "pin"
                    ? "Tap the exact spot on the email to leave a note."
                    : "Pin a note to a specific spot or leave a comment about the whole email."}
                </p>
              </div>
            )}
        {overview ||
        (isAutomation && !previewOpen) ||
        (guided && stage === "Summary" && !locked) ? null : (
          <div
            className={
              isAutomation ? "modal-backdrop am-preview-layer" : undefined
            }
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
              className={
                isAutomation ? "card card-pad am-preview-modal" : undefined
              }
              onClick={isAutomation ? (e) => e.stopPropagation() : undefined}
            >
              {isAutomation ? (
                <div className="am-preview-head">
                  <div>
                    <p className="eyebrow" style={{ margin: 0 }}>
                      {kindLabel((activeEmail.kind ?? "email") as AssetKind)}{" "}
                      preview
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

              <div
                className={`split-review${landingPreview ? " is-landing" : ""}`}
              >
                <div className="stack">
                  {design && (
                    <>
                      <div
                        className="rv-asset-head"
                        id="review-item"
                        tabIndex={-1}
                      >
                        {!isAutomation &&
                          emails.length === 1 &&
                          activeEmail.title !== campaign.title && (
                            <h2 className="h2">{activeEmail.title}</h2>
                          )}
                        {activeIsAb ? (
                          <p
                            className="muted"
                            style={{ margin: "4px 0 0", fontSize: 13 }}
                          >
                            One approval covers Version A and Version B.
                          </p>
                        ) : null}
                      </div>

                      <ReviewChanges
                        key={activeEmail.id + previewVariant}
                        token={String(token)}
                        item={activeEmail}
                        variant={previewVariant}
                      />
                      {activeIsAb ? (
                        <AbVariantBar
                          hasB
                          variant={previewVariant}
                          onChange={(next) => {
                            setPreviewVariant(next);
                            setActivePinId(null);
                          }}
                          hypothesis={activeEmail.ab_hypothesis}
                          splitNote={
                            activeEmail.ab_split_note ||
                            abSplitNote(activeEmail)
                          }
                          showTestLabel
                        />
                      ) : null}

                      {!guided && !locked && (isAutomation || requesting) ? (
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

                      {guided && !locked && mode !== "pin" && !requesting && (activeEmail.kind ?? "email") === "email" && (
                        <FitEmail key={activeEmail.id + previewVariant} storageKey={workspaceKey || undefined} />
                      )}
                      <EmailPreview
                        key={activeEmail.id}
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
                        feedbackDraftKey={draft.ready && draftKey ? `${draftKey}:inline` : undefined}
                        onRestoreFeedbackMode={restoredMode => { setMode(restoredMode); setRequesting(false); }}
                        onDraftWriter={registerInlineDraft}
                        onSubmitInline={
                          locked || (guided && !!activeEmail.approved_at)
                            ? undefined
                            : submitInline
                        }
                        onDeleteComment={locked ? undefined : deleteFeedback}
                        packageNav={
                          (!guided || locked || focusReview) && emails.length > 1
                            ? {
                                items: emails.map((email) => ({
                                  id: email.id,
                                  title: email.title,
                                })),
                                activeId: activeEmail.id,
                                onSelect: emailId => { void changeEmail(emailId); },
                                disabled: changingEmail || submitting || inlineSubmitting || approving || savingChoice || !draft.ready,
                                itemLabel: itemNoun,
                              }
                            : undefined
                        }
                      />
                    </>
                  )}
                  {(!guided || locked || stage === "Subject") &&
                  kindUsesSubjects(activeEmail.kind ?? "email") &&
                  activeEmail.subjects &&
                  activeEmail.subjects.length > 0 ? (
                    <div className="card card-pad stack">
                      <div>
                        <h2 className="h2" id="review-subjects" tabIndex={-1}>
                          {activeEmail.subjects.length === 1
                            ? "Review the subject line"
                            : "Pick a subject line"}
                        </h2>
                        <p className="rv-form-sub">
                          {activeEmail.subjects.length === 1
                            ? "Check the subject and preview text before continuing."
                            : "Choose the subject line and preview text you want to send."}
                        </p>
                      </div>
                      <div className="subject-options">
                        {activeEmail.subjects.map((s) => {
                          const chosen =
                            activeEmail.subjects?.length === 1 ||
                            activeEmail.chosen_subject_id === s.id;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              className={`subject-option ${chosen ? "chosen" : ""}`}
                              disabled={
                                locked ||
                                savingChoice ||
                                !!activeEmail.approved_at ||
                                activeEmail.subjects?.length === 1
                              }
                              onClick={() =>
                                chooseSubject(activeEmail.id, s.id)
                              }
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

                  {!guided && !locked && emails.length > 1 && (
                    <details className="cr-individual" key={activeEmail.id}>
                      <summary>
                        {activeEmail.approved_at
                          ? "Approved · View details"
                          : "Approve just this " + itemNoun}
                      </summary>
                      {!activeEmail.approved_at && (
                        <label className="field">
                          First and last name
                          <input
                            value={authorName}
                            onChange={(e) => setAuthorName(e.target.value)}
                            autoComplete="name"
                          />
                        </label>
                      )}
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
                    </details>
                  )}
                  {design && /<a\s[^>]*href=/i.test(activeDoc.html) && (
                    <EmailLinks html={activeDoc.html} itemNoun={itemNoun} />
                  )}
                </div>

                {!requesting && !isAutomation && formError && (
                  <p role="alert">{formError}</p>
                )}
                {!guided && !requesting && !isAutomation && formMessage && (
                  <p role="status">{formMessage}</p>
                )}
                <div className="rv-rail">
                  {!locked && (requesting || isAutomation) ? (
                    <form
                      className="card card-pad stack review-general-form"
                      onSubmit={submitComment}
                    >
                      <div>
                        {requesting && !isAutomation && (
                          <button
                            type="button"
                            className="cr-back"
                            onClick={() => {
                              setRequesting(false);
                              setMode("general");
                              reveal("review-start");
                            }}
                          >
                            ← Back to preview
                          </button>
                        )}
                        <h2 className="h2">General feedback</h2>
                        <p className="rv-form-sub">
                          Leave a note about{" "}
                          <strong>{activeEmail.title}</strong>. Highlight text
                          or pin a note directly on the preview for a specific
                          change.
                        </p>
                      </div>

                      {(
                        <div className="field">
                          <label htmlFor="name">First and last name (required)</label>
                          <input
                            id="name"
                            disabled={!draft.ready}
                            required
                            maxLength={120}
                            value={authorName}
                            onChange={(e) => setAuthorName(e.target.value)}
                            placeholder="First and last name"
                            autoComplete="name"
                          />
                          <span className="rv-label-note">
                            Used to sign comments and approval.
                          </span>
                        </div>
                      )}

                      <div className="field">
                        <label htmlFor="body">Comment</label>
                        <textarea
                          id="body"
                          disabled={!draft.ready}
                          value={body}
                          aria-invalid={
                            formError === "Add a comment or attach an image." ||
                            undefined
                          }
                          aria-describedby={
                            formError ? "review-form-error" : undefined
                          }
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
                                <img
                                  src={img.dataUrl}
                                  alt="attachment preview"
                                />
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
                        <p
                          id="review-form-error"
                          className="rv-notice rv-notice-bad"
                          role="alert"
                        >
                          {formError}
                        </p>
                      ) : null}
                      {formMessage ? (
                        <p className="rv-notice rv-notice-ok" role="status">
                          {formMessage}
                        </p>
                      ) : null}

                      <button
                        className="btn"
                        type="submit"
                        disabled={submitting || imgBusy}
                      >
                        {submitting ? "Sending..." : "Send feedback"}
                      </button>
                    </form>
                  ) : null}

                  <div
                    className="card card-pad stack"
                    id="review-notes"
                    tabIndex={-1}
                    hidden={!emailComments.length || !design}
                  >
                    <h2 className="h2">Comments on this {itemNoun}</h2>
                    {emailComments.length === 0 ? (
                      <div className="empty">
                        No comments on this {itemNoun} yet.
                      </div>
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
                                  <span className="rv-chip is-resolved">
                                    Resolved
                                  </span>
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
                                  <input aria-label="Your first and last name for this reply" placeholder="First and last name (required)" autoComplete="name" value={authorName} onChange={e => setAuthorName(e.target.value)} required />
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
                                    <span
                                      className="rv-reply-sent"
                                      role="status"
                                    >
                                      Reply sent
                                    </span>
                                  ) : null}
                                  {c.type === "inline" || (guided && c.email_id === activeEmail.id && !c.resolved) ? (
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

        {!guided && (
          <>
            <SendPlanDisclosure
              variant="review"
              headingId="send-schedule-heading"
              summary={sendPlanSummary(
                emails.map((email) => email.scheduled_send_at),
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
                          when
                            ? "rv-send-plan-when"
                            : "rv-send-plan-when is-open"
                        }
                      >
                        {when || "Not scheduled yet"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </SendPlanDisclosure>

            <section
              className="rv-approve rv-approve-summary"
              id="approve"
              tabIndex={-1}
              aria-label="Approval"
            >
              <div className="rv-approve-copy">
                <span className="rv-approve-title">
                  {locked
                    ? facing.label
                    : emails.length > 1
                      ? "Approve the package"
                      : "Approve"}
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
                  <label className="field" htmlFor="approval-name">
                    First and last name
                    <input
                      id="approval-name"
                      autoComplete="name"
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                    />
                  </label>
                  {!approveGate.ok && isFullName(authorName) ? (
                    <p className="rv-approve-hint" role="status">
                      {approveGate.reason}
                    </p>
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
          </>
        )}
        {message ? (
          <p className="rv-notice rv-notice-ok" role="status">
            {message}
          </p>
        ) : null}
        {error ? (
          <p className="rv-notice rv-notice-bad" role="alert">
            {error}
          </p>
        ) : null}
      {guided && !locked && !overview && !summary && !requesting && (
        <nav className="cr-actions mg-actions" aria-label="Email review">
          {isFlow && pendingFeedback && design && !draftPending ? (
            <button className="btn btn-ghost" onClick={() => reveal("review-notes")}>
              View notes
            </button>
          ) : design ? (
            <button
              disabled={draftPending || submitting}
              className="btn btn-ghost"
              onClick={() => isFlow ? returnToMap() : goToStep("Summary")}
            >
              {isFlow ? "Back to map" : "Summary"}
            </button>
          ) : (
            <button
              className="btn btn-ghost"
              disabled={approving || savingChoice}
              onClick={() => goToStep("Design")}
            >
              Back
            </button>
          )}
          {draftPending ? (
            <button className="btn cr-primary" onClick={() => feedback()}>
              Finish feedback
            </button>
          ) : activeEmail.approved_at ? (
            <>
              <button
                className="btn btn-ghost"
                disabled={approving}
                onClick={() => unapproveOneEmail(activeEmail.id)}
              >
                Undo approval
              </button>
              <button className="btn cr-primary" onClick={advance}>
                Continue →
              </button>
            </>
          ) : pendingFeedback ? (
            <button
              disabled={submitting}
              className="btn cr-primary"
              onClick={advance}
            >
              {isFlow ? "Done with feedback" : "Continue without approving →"}
            </button>
          ) : (
            <button
              className="btn cr-primary"
              disabled={
                approving ||
                submitting ||
                savingChoice ||
                mode === "pin" ||
                (!design && hasSubject && !chosenSubject) ||
                (isFlow && !flowItems.has(activeEmail.id))
              }
              onClick={() =>
                design && hasSubject ? goToStep("Subject") : advance()
              }
            >
              {design && hasSubject
                ? "Looks good →"
                : isFlow ? "Approve email ✓" : "Mark ready & continue →"}
            </button>
          )}
        </nav>
      )}
        </ReviewWindow>
      </main>
      {overview && (
        <nav className="cr-actions mg-actions">
          <span role="status">{approvedCount} of {emails.length} approved</span>
          <button
            className="btn cr-primary"
            onClick={() => nextReview ? reviewItem(nextReview) : goToStep("Summary")}
          >
            {nextReview
              ? approvedCount || emails.some(hasNotes) ? "Review next email →" : "Start reviewing →"
              : flowReady ? "Final sign-off →" : "View summary →"}
          </button>
        </nav>
      )}
      {!guided && !locked && !(isAutomation && previewOpen) && (
        <nav className="cr-actions" aria-label="Review actions">
          <span>{activeEmail.title}</span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (requesting && !isAutomation) {
                setRequesting(false);
                setMode("general");
                reveal("review-start");
                return;
              }
              setRequesting(true);
              if (isAutomation) {
                selectEmail(activeEmail.id);
                setPreviewOpen(true);
              }
              reveal("body");
            }}
          >
            {requesting && !isAutomation
              ? "Back to preview"
              : "General feedback"}
          </button>
          <button type="button" className="btn cr-primary" onClick={proceed}>
            {nextAction} →
          </button>
        </nav>
      )}
    </div>
  );
}
