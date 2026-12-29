"use client";

import { CampaignCopyFields } from "@/components/CampaignCopyFields";
import { Crumbs } from "@/components/Crumbs";
import { PushToGhl } from "@/components/PushToGhl";
import { PushToKlaviyo } from "@/components/PushToKlaviyo";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { EmailPreview, type EmailEditHandle, type PendingEdit } from "@/components/EmailPreview";
import { applyTextEdits } from "@/lib/inline-edit";
import { usableEmail } from "@/lib/email-address";
import { EmailLinks } from "@/components/EmailLinks";
import { isCopyQuote, quotedFeedback } from "@/lib/copy-quote";
import { SendPlanDisclosure } from "@/components/SendPlanDisclosure";
import { StatusBadge } from "@/components/StatusBadge";
import {
  OPERATOR_STATUS_OPTIONS,
  operatorStatusLabel,
  operatorStatusValue,
  statusAfterMarkRevisionDone,
} from "@/lib/campaign-status";
import { formatTimeLabel, zonedLocalToUtc } from "@/lib/forecast-time";
import { countsForMonth } from "@/lib/campaign-month-desk";
import { APP_TIME_ZONE, currentPeriod, periodLabel, shiftPeriod } from "@/lib/period";
import { formatAppDateTime } from "@/lib/format-time";
import {
  campaignNextAction,
  clientVisibleStatusNote,
} from "@/lib/review-flow";
import { sendPlanSummary } from "@/lib/send-plan-summary";
import { isLandingPageAsset, landingPreviewUrl } from "@/lib/email-preview";

function AutomationSmsPreview({ text }: { text: string }) {
  const body = text.trim();
  const chars = body.length;
  const segments = chars === 0 ? 0 : chars <= 160 ? 1 : Math.ceil(chars / 153);
  return (
    <div className="am-sms-stage">
      <div className="am-sms-phone">
        <div className="am-sms-ear" aria-hidden />
        <div className="am-sms-screen">
          {body ? (
            <p className="am-sms-bubble">{body}</p>
          ) : (
            <p className="am-sms-empty">No message written yet.</p>
          )}
          <p className="am-sms-meta">
            {chars} character{chars === 1 ? "" : "s"} · {segments} segment
            {segments === 1 ? "" : "s"}
          </p>
        </div>
      </div>
    </div>
  );
}

function countMonthOptions(createdAt?: string, selected?: string | null): string[] {
  const keys = new Set<string>();
  const now = currentPeriod();
  for (let i = -2; i <= 3; i++) keys.add(shiftPeriod(now, i));
  const created = createdAt?.slice(0, 7) || "";
  if (/^\d{4}-\d{2}$/.test(created)) keys.add(created);
  if (selected && /^\d{4}-\d{2}$/.test(selected)) keys.add(selected);
  return [...keys].sort();
}
import {Reminder} from "@/components/lifecycle/Reminder";
import { FollowUpButton } from "@/components/lifecycle/FollowUpButton";
import { AssetContentFields } from "@/components/AssetContentFields";
import { GoogleDocImport } from "@/components/GoogleDocImport";
import { MarkdownEditor } from "@/components/MarkdownEditor";
import { AbVariantBar } from "@/components/AbVariantBar";
import {
  abSplitPct,
  abWinningMetric,
  bStartedIdsFromVersions,
  clientReviewBlockMessage,
  emailIsAb,
} from "@/lib/ab-test";
import {
  ASSET_KINDS,
  renderAssetDoc,
  kindLabel,
  kindNoun,
  kindUsesSubjects,
  packageItemCountLabel,
  coerceFormat,
  type AssetKind,
  type BodyFormat,
} from "@/lib/asset-kinds";
import { assetKindsForCampaignScope, isCampaignKindScope, type CampaignKindScope } from "@/lib/people";
import {
  AutomationMap,
  DelayPicker,
} from "@/components/AutomationMap";
import {
  buildAutomationTree,
  delayLabel,
  delayToMs,
  summarizeFlow,
  type DelayUnit,
  type Presentation,
  type FlowStepType,
} from "@/lib/automation-map";
import type {
  ConditionDraft,
  FlowInsertAt,
  TriggerDraft,
  WaitDraft,
} from "@/components/AutomationMap";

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
  channel: "internal" | "external";
  variant?: "a" | "b";
  created_at: string;
  attachments?: Attachment[];
  replies?: Reply[];
};

type Version = {
  html_content?: string;
  id: string;
  email_id?: string | null;
  note: string;
  variant?: "a" | "b" | string;
  created_at: string;
};

/**
 * Copy an email's HTML to the clipboard.
 *
 * Confirms in the button itself and settles back after a moment: a copy with no
 * feedback leaves you pressing it twice to be sure. Falls back to saying so when
 * the clipboard is unavailable — it needs a secure context, so plain http would
 * otherwise fail silently.
 */
function CopyHtmlButton({ html }: { html: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      title="Copy this email's full HTML to the clipboard"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(html);
          setState("done");
        } catch {
          setState("failed");
        }
      }}
    >
      {state === "done" ? "Copied" : state === "failed" ? "Couldn't copy" : "Copy HTML"}
    </button>
  );
}

type SubjectOption = {
  id: string;
  subject: string;
  preview_text: string;
};

type FlowStep = {
  id: string;
  parent_id: string | null;
  branch: string;
  sort_order: number;
  step_type: string;
  delay_ms: number;
  email_id: string | null;
  condition_kind: string;
  condition_label: string;
};

type EmailItem = {
  id: string;
  title: string;
  html_content: string;
  kind?: AssetKind;
  body_format?: BodyFormat;
  media_url?: string | null;
  purpose?: string;
  sort_order: number;
  open_comments: number;
  approved_at?: string | null;
  approved_by?: string | null;
  approved_channel?: string | null;
  chosen_subject_id?: string | null;
  subjects?: SubjectOption[];
  delay_ms?: number;
  html_content_b?: string;
  ab_hypothesis?: string;
  ab_split_pct?: number | null;
  ab_winning_metric?: string;
  scheduled_send_at?: string | null;
  planned_send_at?: string | null;
  planned_send_source?: "email" | "calendar" | null;
};

type SuggestedSend = {
  sendDate: string;
  sendTime: string;
  sendId: string | null;
  title: string | null;
  source: "calendar" | "saved";
};

type Campaign = {
  id: string;
  title: string;
  client_name: string;
  client_id: string | null;
  client_archived?: boolean;
  description: string;
  audience: string;
  status: string;
  magic_token: string;
  updated_at: string;
  review_url: string;
  external_review_url: string;
  open_comments: number;
  email_count?: number;
  archived_at?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  approved_channel?: string | null;
  presentation?: Presentation;
  trigger_label?: string;
  trigger_kind?: string;
  trigger_form_format?: string;
  trigger_form_html?: string;
  trigger_form_media_url?: string | null;
  scheduled_send_at?: string | null;
  scheduled_send_id?: string | null;
  created_at?: string;
  board_period?: string | null;
  basecamp_due_on?: string | null;
  suggested_send?: SuggestedSend | null;
};

type BasecampPerson = {
  id: number;
  name: string;
  email: string;
  isClient: boolean;
  mentionable: boolean;
};

type BasecampApprovalState = {
  ready: boolean;
  missing: string[];
  clientId: string | null;
  clientName: string;
  recipient: string;
  contactEmail?: string;
  emailTo?: string;
  emailConfigured?: boolean;
  projectConfigured: boolean;
  message: string;
  alreadySent: boolean;
  lastSentAt: string | null;
  cardUrl: string | null;
  followupCount: number;
  followupLastAt: string | null;
  people: BasecampPerson[];
  peopleReason: string;
  defaultRecipientId: number | null;
  dueOn: string;
};

type InternalReviewState = {
  ready: boolean;
  missing: string[];
  clientName: string;
  accountManager: string;
  managerChoices?: Array<{ value: string; label: string }>;
  people: Array<{ id: number; name: string; email: string; isClient: boolean }>;
  peopleReason: string;
  defaultReviewerId: number | null;
  todoUrl: string | null;
  todoId: string | null;
  deskTodoId: string | null;
  forecastUrl: string | null;
  assigneeSlug: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  message: string;
};

function firstNameOf(name: string): string {
  const cleaned = (name || "").trim();
  if (!cleaned) return "there";
  return cleaned.split(/\s+/)[0];
}

function withApprovalGreeting(text: string, fullName: string): string {
  if (!text || !fullName.trim()) return text;
  if (!/^Hi\s+[^,\n]+,/.test(text)) return text;
  return text.replace(/^Hi\s+[^,\n]+,/, `Hi ${firstNameOf(fullName)},`);
}

function withoutApprovalGreeting(text: string): string {
  return text.replace(/^Hi\s+[^,\n]+,\s*/, "");
}

function withInternalReviewGreeting(text: string, fullName: string): string {
  if (!text || !fullName.trim()) return text;
  const first = firstNameOf(fullName);
  if (/^Hey,/.test(text)) return text.replace(/^Hey,/, `@${first},`);
  if (/^@[^\s,]+,/.test(text)) return text.replace(/^@[^\s,]+,/, `@${first},`);
  return text;
}

function withoutInternalReviewGreeting(text: string): string {
  return text.replace(/^(@[^\s,]+|Hey),\s*/, "");
}

function pacificDateTimeParts(at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}

function fmtYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function scheduleIsPast(sendDate: string, sendTime: string): boolean {
  const at = zonedLocalToUtc(sendDate, sendTime, APP_TIME_ZONE);
  return Boolean(at && at.getTime() <= Date.now());
}

function isSchedulableKind(kind?: string | null): boolean {
  const k = (kind || "email").trim() || "email";
  return k === "email" || k === "interactive";
}

function sendPlanFromEmails(list: EmailItem[]): Array<{
  id: string;
  title: string;
  sendDate: string;
  sendTime: string;
  source: "email" | "calendar" | null;
}> {
  return list.map((email) => {
    const iso = email.planned_send_at || "";
    const when = iso ? new Date(iso) : null;
    const parts =
      when && !Number.isNaN(when.getTime()) ? pacificDateTimeParts(when) : null;
    return {
      id: email.id,
      title: email.title,
      sendDate: parts?.date || "",
      sendTime: parts?.time || "",
      source: email.planned_send_source || null,
    };
  });
}

function sendLabel(iso: string): string {
  const parts = pacificDateTimeParts(new Date(iso));
  return `${fmtYmd(parts.date)} at ${formatTimeLabel(parts.time)} PT`;
}

export default function AdminCampaignPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [activeEmailId, setActiveEmailId] = useState<string | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [editingCopy, setEditingCopy] = useState(false);
  const [pendingEdits, setPendingEdits] = useState<PendingEdit[]>([]);
  const [editDirty, setEditDirty] = useState(false);
  const emailEditRef = useRef<EmailEditHandle>(null);
  // Bumped to remount the preview and throw away edits on discard.
  const [previewNonce, setPreviewNonce] = useState(0);
  const [htmlDraft, setHtmlDraft] = useState("");
  const [htmlDraftB, setHtmlDraftB] = useState("");
  const [abHypothesisDraft, setAbHypothesisDraft] = useState("");
  const [abSplitDraft, setAbSplitDraft] = useState(50);
  const [abMetricDraft, setAbMetricDraft] = useState<"clicks" | "opens">("clicks");
  const [previewVariant, setPreviewVariant] = useState<"a" | "b">("a");
  const [emailTitleDraft, setEmailTitleDraft] = useState("");
  const [versionNote, setVersionNote] = useState("");
  const [status, setStatus] = useState("draft");
  const [tab, setTab] = useState<"feedback" | "html" | "versions">("feedback");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [statusConfirm, setStatusConfirm] = useState<string | null>(null);
  const [replyNoteId, setReplyNoteId] = useState<string | null>(null);
  const [copiedExternal, setCopiedExternal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addingEmail, setAddingEmail] = useState(false);
  const [newEmailTitle, setNewEmailTitle] = useState("");
  const [newEmailHtml, setNewEmailHtml] = useState("");
  const [newEmailHtmlB, setNewEmailHtmlB] = useState("");
  const [newAbHypothesis, setNewAbHypothesis] = useState("");
  const [newEmailKind, setNewEmailKind] = useState<AssetKind>("email");
  const [kindScope, setKindScope] = useState<CampaignKindScope | null>(null);
  const allowedNewKinds = assetKindsForCampaignScope(kindScope);
  const newKindChoices = allowedNewKinds
    ? ASSET_KINDS.filter((k) => allowedNewKinds.includes(k.kind))
    : ASSET_KINDS;
  const blogOnly = kindScope === "blog";
  const [newEmailFormat, setNewEmailFormat] = useState<BodyFormat>("html");
  const [newEmailMedia, setNewEmailMedia] = useState("");
  const [aiLoadingCommentId, setAiLoadingCommentId] = useState<string | null>(
    null
  );
  const [aiChat, setAiChat] = useState<{
    commentId: string;
    emailId: string;
    variant: "a" | "b";
    originalHtml: string;
    currentHtml: string;
    messages: Array<{ role: "user" | "assistant"; content: string }>;
    model: string;
  } | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [subjectRows, setSubjectRows] = useState<
    { subject: string; preview: string }[]
  >([]);
  const [savingSubjects, setSavingSubjects] = useState(false);
  const [purposeDraft, setPurposeDraft] = useState("");
  const [savingPurpose, setSavingPurpose] = useState(false);
  const [savingTrigger, setSavingTrigger] = useState(false);
  const [newEmailDelayAmount, setNewEmailDelayAmount] = useState(1);
  const [newEmailDelayUnit, setNewEmailDelayUnit] = useState<DelayUnit>("days");
  const [flow, setFlow] = useState<FlowStep[]>([]);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [mapPreviewId, setMapPreviewId] = useState<string | null>(null);
  const [savingStep, setSavingStep] = useState(false);
  const [basecampApproval, setBasecampApproval] =
    useState<BasecampApprovalState | null>(null);
  const [sendingBasecampApproval, setSendingBasecampApproval] = useState(false);
  // Two-step confirm lives in the page rather than a native confirm() dialog.
  // A browser that has suppressed dialogs for the tab returns false from
  // confirm() instantly, which made this button look dead with no error.
  const [confirmingBasecampApproval, setConfirmingBasecampApproval] =
    useState(false);
  const [matchingBasecamp, setMatchingBasecamp] = useState(false);
  // The send form's own choices. They start from what the server suggests and
  // are only sent when the sender has actually seen the form, so a send from a
  // stale tab cannot silently reassign a card.
  const [approvalRecipientId, setApprovalRecipientId] = useState<number | "">("");
  const [approvalAssigneeIds, setApprovalAssigneeIds] = useState<number[]>([]);
  const [approvalDueOn, setApprovalDueOn] = useState("");
  const [approvalMessage, setApprovalMessage] = useState("");
  const [internalReview, setInternalReview] = useState<InternalReviewState | null>(
    null
  );
  const [internalReviewerId, setInternalReviewerId] = useState<number | "">("");
  const [managerChoice, setManagerChoice] = useState("");
  const [savingManager, setSavingManager] = useState(false);
  const [internalReviewDueOn, setInternalReviewDueOn] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [internalReviewMessage, setInternalReviewMessage] = useState("");
  const [sendingInternalReview, setSendingInternalReview] = useState(false);
  const [sendingInternalFollowup, setSendingInternalFollowup] = useState(false);
  // Send forms stay collapsed until needed — the status chip and action
  // buttons stay visible on the header row.
  const [internalSendOpen, setInternalSendOpen] = useState(false);
  const [clientSendOpen, setClientSendOpen] = useState(false);
  const [schedulePromptOpen, setSchedulePromptOpen] = useState(false);
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("09:00");
  const [scheduleSendId, setScheduleSendId] = useState("");
  const [scheduleFromCalendar, setScheduleFromCalendar] = useState(false);
  const [scheduleCalendarTitle, setScheduleCalendarTitle] = useState("");
  const [scheduleEmailRows, setScheduleEmailRows] = useState<
    Array<{
      id: string;
      title: string;
      sendDate: string;
      sendTime: string;
      ghlName: string;
    }>
  >([]);
  const [ghlChecking, setGhlChecking] = useState(false);
  const [ghlHint, setGhlHint] = useState("");
  const [sendPlan, setSendPlan] = useState<
    Array<{
      id: string;
      title: string;
      sendDate: string;
      sendTime: string;
      source: "email" | "calendar" | null;
    }>
  >([]);
  const [sendPlanDirty, setSendPlanDirty] = useState(false);

  async function submitReply(commentId: string) {
    const text = (replyDrafts[commentId] || "").trim();
    if (!text) return;
    setReplyingId(commentId);
    const res = await fetch(`/api/campaigns/${id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commentId, body: text }),
    });
    setReplyingId(null);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not send reply.");
      return;
    }
    setReplyDrafts((prev) => ({ ...prev, [commentId]: "" }));
    setReplyNoteId(commentId);
    setMessage("Reply sent.");
    load(activeEmailId);
  }

  async function load(preferredEmailId?: string | null) {
    try {
      const res = await fetch(`/api/campaigns/${id}`);
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) {
        setError("Campaign not found.");
        return;
      }
      const data = await res.json();
      setCampaign(data.campaign);
      setEmails(data.emails || []);
      setComments(data.comments || []);
      setVersions(data.versions || []);
      setStatus(data.campaign.status);
      setFlow(data.flow || []);
      const scope = isCampaignKindScope(data.kindScope) ? data.kindScope : null;
      setKindScope(scope);
      if (scope === "blog") {
        setNewEmailKind("blog");
        setNewEmailFormat("markdown");
      }
      loadBasecampApproval();
      loadInternalReview();

      const nextId =
        preferredEmailId &&
        (data.emails || []).some((e: EmailItem) => e.id === preferredEmailId)
          ? preferredEmailId
          : activeEmailId &&
              (data.emails || []).some((e: EmailItem) => e.id === activeEmailId)
            ? activeEmailId
            : data.emails?.[0]?.id || null;

      setActiveEmailId(nextId);
      const active = (data.emails || []).find((e: EmailItem) => e.id === nextId);
      if (active) {
        setHtmlDraft(active.html_content);
        setHtmlDraftB(active.html_content_b || "");
        setAbHypothesisDraft(active.ab_hypothesis || "");
        setAbSplitDraft(abSplitPct(active));
        setAbMetricDraft(abWinningMetric(active));
        setEmailTitleDraft(active.title);
      }
    } catch {
      setError("Network error. Check your connection and try again.");
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  const sendPlanSignature = emails
    .map((email) => `${email.id}|${email.title}|${email.planned_send_at || ""}|${email.planned_send_source || ""}`)
    .join("\n");

  useEffect(() => {
    if (sendPlanDirty) return;
    setSendPlan(sendPlanFromEmails(emails));
  }, [sendPlanSignature, sendPlanDirty, emails]);

  useEffect(() => {
    if (!schedulePromptOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setSchedulePromptOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [schedulePromptOpen]);

  async function loadBasecampApproval() {
    const res = await fetch(`/api/campaigns/${id}/basecamp-approval`);
    if (!res.ok) {
      setBasecampApproval(null);
      return;
    }
    const data: BasecampApprovalState = await res.json();
    setBasecampApproval(data);
    // Seed the form from the server's view, but never overwrite a choice the
    // sender has already made: this reloads after a send and after a save.
    setApprovalRecipientId((current) =>
      current === "" ? (data.defaultRecipientId ?? "") : current
    );
    setApprovalDueOn((current) => current || data.dueOn || "");
    setApprovalMessage((current) => (current ? current : data.message || ""));
  }

  async function loadInternalReview() {
    const res = await fetch(`/api/campaigns/${id}/internal-review`);
    if (!res.ok) {
      setInternalReview(null);
      return;
    }
    const data: InternalReviewState = await res.json();
    setInternalReview(data);
    setInternalReviewerId((current) =>
      current === "" ? (data.defaultReviewerId ?? "") : current
    );
    setManagerChoice((current) => {
      if (current) return current;
      const saved = data.accountManager.trim().toLowerCase();
      const hit = (data.managerChoices || []).find(
        (m) => m.value.toLowerCase() === saved || m.label.toLowerCase() === saved
      );
      return hit?.value || "";
    });
    setInternalReviewMessage((current) =>
      current ? current : data.message || ""
    );
  }

  async function saveAccountManager() {
    if (!managerChoice) {
      setError("Choose Kyle, Cassidy, or Luis.");
      return;
    }
    setSavingManager(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}/internal-review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountManager: managerChoice }),
    });
    const data = await res.json().catch(() => ({}));
    setSavingManager(false);
    if (!res.ok) {
      setError(data.error || "Could not save the account manager.");
      return;
    }
    if (data.state) {
      setInternalReview(data.state);
      setInternalReviewerId(data.state.defaultReviewerId ?? "");
      setInternalReviewMessage((current) => current || data.state.message || "");
    } else {
      await loadInternalReview();
    }
    setMessage(
      data.addedToProject
        ? `${data.basecampName || managerChoice} is the account manager on this account and on the Basecamp project.`
        : data.warning || `${managerChoice} is saved on this account.`
    );
  }

  async function matchBasecampProject() {
    if (matchingBasecamp) return;
    setMatchingBasecamp(true);
    setError("");
    const res = await fetch("/api/basecamp/automatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    setMatchingBasecamp(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not match Basecamp projects.");
      return;
    }
    const data = await res.json();
    const linked = Array.isArray(data.linked) ? data.linked.length : 0;
    setMessage(
      linked
        ? `Linked ${linked} client${linked === 1 ? "" : "s"} to Basecamp.`
        : "No new Basecamp matches. Check the client name matches the Growth OS project."
    );
    await loadBasecampApproval();
    await loadInternalReview();
  }

  useEffect(() => {
    const name =
      basecampApproval?.people.find((person) => person.id === approvalRecipientId)
        ?.name || "";
    if (!name) return;
    setApprovalMessage((current) => withApprovalGreeting(current, name));
  }, [approvalRecipientId, basecampApproval?.people]);

  useEffect(() => {
    const name =
      internalReview?.people.find((person) => person.id === internalReviewerId)
        ?.name || "";
    if (!name) return;
    setInternalReviewMessage((current) =>
      withInternalReviewGreeting(current, name)
    );
  }, [internalReviewerId, internalReview?.people]);

  const [revClients, setRevClients] = useState<{ id: string; name: string }[]>([]);
  const [clientQuery, setClientQuery] = useState("");
  const [savingClient, setSavingClient] = useState(false);
  useEffect(() => {
    fetch("/api/revenue/clients?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setRevClients(d.clients));
  }, []);

  useEffect(() => {
    if (!campaign) return;
    if (campaign.client_id) {
      const linked = revClients.find((c) => c.id === campaign.client_id);
      setClientQuery(linked?.name || campaign.client_name || "");
    } else {
      setClientQuery(campaign.client_name || "");
    }
  }, [campaign?.client_id, campaign?.client_name, revClients]);

  const clientQueryMatch = useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    if (!q) return null;
    return revClients.find((c) => c.name.toLowerCase() === q) ?? null;
  }, [clientQuery, revClients]);

  async function changeClient(clientId: string | null, clientName: string) {
    setSavingClient(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId,
        clientName: clientName.trim(),
      }),
    });
    setSavingClient(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not update client.");
      return;
    }
    setMessage(clientId ? `Client set to ${clientName.trim()}.` : "Client unlinked.");
    load();
  }

  async function applyCampaignClientQuery(raw: string) {
    const q = raw.trim();
    if (!q) {
      if (campaign?.client_id || campaign?.client_name) {
        await changeClient(null, "");
      }
      setClientQuery("");
      return;
    }
    const exact =
      revClients.find((c) => c.name.toLowerCase() === q.toLowerCase()) ?? null;
    if (exact) {
      setClientQuery(exact.name);
      if (exact.id !== campaign?.client_id) {
        await changeClient(exact.id, exact.name);
      }
    }
  }

  async function createAndAssignClient() {
    const name = clientQuery.trim();
    if (!name) return;
    setSavingClient(true);
    setError("");
    const res = await fetch("/api/revenue/clients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, businessModel: "home_service" }),
    });
    setSavingClient(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not create client.");
      return;
    }
    const data = await res.json();
    const created = { id: data.client.id as string, name: data.client.name as string };
    setRevClients((prev) =>
      [...prev, created].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
      )
    );
    setClientQuery(created.name);
    await changeClient(created.id, created.name);
  }

  const activeEmail = useMemo(
    () => emails.find((e) => e.id === activeEmailId) || emails[0] || null,
    [emails, activeEmailId]
  );

  // Rendered preview document for the active asset (blogs/decks/mock-ups get
  // turned into displayable HTML here; emails pass through unchanged).
  const previewEmail = useMemo(() => {
    if (!activeEmail) return null;
    if (previewVariant === "b" && (activeEmail.html_content_b || "").trim()) {
      return { ...activeEmail, html_content: activeEmail.html_content_b || "" };
    }
    return activeEmail;
  }, [activeEmail, previewVariant]);

  const activeDoc = useMemo(
    () => (previewEmail ? renderAssetDoc(previewEmail) : { html: "", interactive: false }),
    [previewEmail]
  );
  const mapPreviewEmail = useMemo(
    () => (mapPreviewId ? emails.find((email) => email.id === mapPreviewId) ?? null : null),
    [emails, mapPreviewId]
  );
  const mapPreviewDoc = useMemo(
    () =>
      mapPreviewEmail
        ? renderAssetDoc(mapPreviewEmail)
        : { html: "", interactive: false },
    [mapPreviewEmail]
  );
  const mapPreviewLanding = mapPreviewEmail ? isLandingPageAsset(mapPreviewEmail) : false;
  const mapPreviewUrl =
    mapPreviewEmail && mapPreviewLanding ? landingPreviewUrl(mapPreviewEmail) : null;
  const landingPreview = previewEmail ? isLandingPageAsset(previewEmail) : false;
  const landingUrl = previewEmail && landingPreview ? landingPreviewUrl(previewEmail) : null;

  // The AI reviser rewrites HTML, so it only applies to HTML-backed assets
  // (emails and HTML blogs/decks), never interactive forms, markdown docs, or
  // image/Figma mock-ups.
  const canAiRevise = useMemo(
    () =>
      !!activeEmail &&
      !activeDoc.interactive &&
      (activeEmail.body_format ?? "html") === "html" &&
      activeEmail.kind !== "mockup",
    [activeEmail, activeDoc.interactive]
  );

  // Keep the subject editor in sync with whichever email is active.
  useEffect(() => {
    const subs = activeEmail?.subjects || [];
    setSubjectRows(
      subs.length
        ? subs.map((s) => ({ subject: s.subject, preview: s.preview_text }))
        : [{ subject: "", preview: "" }]
    );
  }, [activeEmail?.id, activeEmail?.subjects]);

  useEffect(() => {
    setPurposeDraft(activeEmail?.purpose || "");
  }, [activeEmail?.id, activeEmail?.purpose]);

  useEffect(() => {
    if (!mapPreviewId) return;
    if (!emails.some((email) => email.id === mapPreviewId)) {
      setMapPreviewId(null);
      return;
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMapPreviewId(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mapPreviewId, emails]);

  async function toggleEmailApproved(approved: boolean) {
    if (!activeEmail) return;
    setSaving(true);
    setError("");
    setMessage("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        setEmailApproved: { emailId: activeEmail.id, approved },
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not update approval.");
      return;
    }
    const data = await res.json();
    if (data.emails) setEmails(data.emails);
    setMessage(approved ? "Email approved." : "Approval removed.");
  }

  async function saveSubjects() {
    if (!activeEmail) return;
    setSavingSubjects(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        setEmailSubjects: { emailId: activeEmail.id, options: subjectRows },
      }),
    });
    setSavingSubjects(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not save subject lines.");
      return;
    }
    const data = await res.json();
    if (data.emails) setEmails(data.emails);
    setMessage("Subject lines saved.");
  }

  async function savePurpose() {
    if (!activeEmail) return;
    setSavingPurpose(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}/emails`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailId: activeEmail.id, purpose: purposeDraft }),
    });
    setSavingPurpose(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not save purpose.");
      return;
    }
    load(activeEmail.id);
    setMessage("Purpose saved.");
  }

  async function saveTrigger(draft: TriggerDraft) {
    setSavingTrigger(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        triggerLabel: draft.label,
        triggerKind: draft.kind,
        triggerFormFormat: draft.formFormat,
        triggerFormHtml: draft.formHtml,
        triggerFormMediaUrl: draft.formMediaUrl,
      }),
    });
    setSavingTrigger(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not save the trigger.");
      return;
    }
    setMessage("Trigger saved.");
    load(activeEmailId);
  }

  async function addFlowStepAt(stepType: FlowStepType, at: FlowInsertAt) {
    setSaving(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}/flow`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stepType,
        parentId: at.parentId,
        branch: at.branch,
        afterStepId: at.afterStepId || null,
        prepend: at.prepend === true,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not add that step.");
      return;
    }
    const data = await res.json();
    setMessage(
      stepType === "wait"
        ? "Wait added. Set how long it should pause."
        : stepType === "condition"
          ? "If / else added. Write the question the path splits on."
          : "Email added. Write it below."
    );
    setSelectedStepId(data.step?.id || null);
    await load(data.email?.id || activeEmailId);
  }

  // Both step editors live on the node itself now, so they hand back the id and
  // the values rather than reading a copy of them out of page state.
  async function patchStep(
    stepId: string,
    body: Record<string, unknown>,
    okMessage: string
  ) {
    setSavingStep(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}/flow`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stepId, ...body }),
    });
    setSavingStep(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not save that step.");
      return;
    }
    setMessage(okMessage);
    load(activeEmailId);
  }

  async function saveWaitStep(stepId: string, draft: WaitDraft) {
    await patchStep(stepId, { delayMs: draft.delayMs }, "Wait time saved.");
  }

  async function saveConditionStep(stepId: string, draft: ConditionDraft) {
    await patchStep(
      stepId,
      { conditionKind: draft.kind, conditionLabel: draft.label },
      "If / else saved."
    );
  }

  async function deleteStep(stepId: string) {
    const step = flow.find((s) => s.id === stepId);
    if (!step) return;
    if (step.step_type === "email") {
      setError("Remove an email from the package list below, not from the map.");
      return;
    }
    if (!confirm("Remove this step from the automation?")) return;
    setSavingStep(true);
    const res = await fetch(`/api/campaigns/${id}/flow`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stepId }),
    });
    setSavingStep(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not remove that step.");
      return;
    }
    setSelectedStepId(null);
    setMessage("Step removed.");
    load(activeEmailId);
  }

  async function setPresentation(next: Presentation) {
    setSaving(true);
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presentation: next }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not change how this is reviewed.");
      return;
    }
    setMessage(
      next === "automation"
        ? "This will show as an automation map on the review link."
        : "This will show as a regular review package."
    );
    load(activeEmailId);
  }

  function effectiveSubject(email: EmailItem): SubjectOption | null {
    const subs = email.subjects || [];
    if (!subs.length) return null;
    return subs.find((s) => s.id === email.chosen_subject_id) || subs[0];
  }

  const bStartedIds = useMemo(() => bStartedIdsFromVersions(versions), [versions]);
  const activeIsAb = activeEmail ? emailIsAb(activeEmail, bStartedIds) : false;
  const clientBlock = useMemo(
    () => clientReviewBlockMessage(emails, bStartedIds),
    [emails, bStartedIds]
  );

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

  const visibleVersions = useMemo(() => {
    if (!activeEmail || !activeIsAb) return versions;
    return versions.filter(
      (v) =>
        (!v.email_id || v.email_id === activeEmail.id) &&
        (v.variant || "a") === previewVariant
    );
  }, [versions, activeEmail, activeIsAb, previewVariant]);

  function openForVariant(emailId: string, variant: "a" | "b") {
    return comments.filter(
      (c) =>
        (c.email_id === emailId || !c.email_id) &&
        !c.resolved &&
        (c.variant || "a") === variant
    ).length;
  }

  const openCount = comments.filter((c) => !c.resolved).length;
  const openOnActive = emailComments.filter((c) => !c.resolved).length;
  const unresolvedComments = emailComments.filter((c) => !c.resolved);
  const canMarkRevisionDone =
    status === "needs_changes" ||
    status === "needs_revisions_internal" ||
    openCount > 0 ||
    status === "draft";
  const handingBackToAccountManager =
    status === "needs_revisions_internal" ||
    status === "internal_review" ||
    status === "revisions_made";
  const isApproved = status === "approved";
  const internallyApproved =
    isApproved && campaign?.approved_channel === "internal";
  const isClientApproved = isApproved && !internallyApproved;

  function selectEmail(emailId: string) {
    setActiveEmailId(emailId);
    setActivePinId(null);
    setAiChat(null);
    setChatInput("");
    setPreviewVariant("a");
    setEditingCopy(false);
    setPendingEdits([]);
    setEditDirty(false);
    const email = emails.find((e) => e.id === emailId);
    if (email) {
      setHtmlDraft(email.html_content);
      setHtmlDraftB(email.html_content_b || "");
      setAbHypothesisDraft(email.ab_hypothesis || "");
      setAbSplitDraft(abSplitPct(email));
      setAbMetricDraft(abWinningMetric(email));
      setEmailTitleDraft(email.title);
    }
  }

  function switchPreviewVariant(next: "a" | "b") {
    if (
      editingCopy &&
      (editDirty || pendingEdits.length > 0 || emailEditRef.current?.isDirty())
    ) {
      setError("Save or discard edits before switching Version A and Version B.");
      return;
    }
    setError("");
    setPreviewVariant(next);
    setEditingCopy(false);
    setPreviewNonce((n) => n + 1);
  }

  function inlineHtmlPatch(nextHtml: string, versionNoteText: string) {
    return previewVariant === "b"
      ? {
          emailId: activeEmail!.id,
          htmlContentB: nextHtml,
          abHypothesis: abHypothesisDraft,
          versionNote: versionNoteText,
        }
      : {
          emailId: activeEmail!.id,
          htmlContent: nextHtml,
          versionNote: versionNoteText,
        };
  }

  async function copyLink() {
    if (!campaign?.review_url) return;
    await navigator.clipboard.writeText(campaign.review_url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function copyExternalLink() {
    if (!campaign?.external_review_url || clientBlock) return;
    await navigator.clipboard.writeText(campaign.external_review_url);
    setCopiedExternal(true);
    setTimeout(() => setCopiedExternal(false), 1500);
  }

  async function sendBasecampApproval() {
    if (sendingBasecampApproval) return;
    if (!basecampApproval?.ready) {
      setError(
        basecampApproval?.missing?.length
          ? `Setup needed before this can send: ${basecampApproval.missing.join(", ")}.`
          : "This campaign is not ready to send for approval yet."
      );
      return;
    }
    if (!approvalRecipientId && !basecampApproval.recipient) {
      setError("Pick who this approval goes to before sending it.");
      return;
    }
    const resend = basecampApproval.alreadySent;

    setConfirmingBasecampApproval(false);
    setSendingBasecampApproval(true);
    setError("");
    setMessage("");
    const res = await fetch(`/api/campaigns/${id}/basecamp-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        force: resend,
        recipientId: approvalRecipientId || undefined,
        assigneeIds: approvalAssigneeIds,
        dueOn: approvalDueOn,
        message: approvalMessage,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSendingBasecampApproval(false);

    if (!res.ok) {
      setError(data.error || "Could not send the approval in Basecamp.");
      if (data.cardUrl) {
        setMessage(`Basecamp card: ${data.cardUrl}`);
      }
      await loadBasecampApproval();
      return;
    }

    setStatus(data.status || "in_review");
    const email = data.email as
      | { ok?: boolean; to?: string; skipped?: string; error?: string }
      | undefined;
    let emailNote = "";
    if (email?.ok && email.to) {
      emailNote = ` Emailed ${email.to}.`;
    } else if (email?.skipped === "no contact email") {
      emailNote = " No email sent — add a contact email on the client to CC the inbox.";
    } else if (email && !email.ok) {
      emailNote = email.error
        ? ` Basecamp posted, but email failed: ${email.error}`
        : " Basecamp posted, but the email did not send.";
    }
    setMessage(
      `Approval sent to ${data.recipient || "the client"} in Basecamp.` +
        (data.dueOn ? ` Due ${data.dueOn}.` : "") +
        emailNote
    );
    await load(activeEmailId);
    await loadBasecampApproval();
  }

  async function sendInternalReview() {
    if (sendingInternalReview) return;
    if (!internalReviewerId) {
      setError("Pick the account manager who should review this.");
      return;
    }
    setSendingInternalReview(true);
    setError("");
    setMessage("");
    const res = await fetch(`/api/campaigns/${id}/internal-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reviewerId: internalReviewerId,
        dueOn: internalReviewDueOn,
        message: internalReviewMessage,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSendingInternalReview(false);
    if (!res.ok) {
      setError(data.error || "Could not send this for internal review.");
      await loadInternalReview();
      return;
    }
    if (data.status) setStatus(data.status);
    if (data.todoUrl) {
      setInternalReview((prev) =>
        prev
          ? { ...prev, todoUrl: data.todoUrl, todoId: data.todoId || prev.todoId }
          : prev
      );
    }
    setMessage(
      `Internal review to-do created for ${data.reviewerName || "the account manager"}.` +
        (data.dueOn ? ` Due ${data.dueOn}.` : "")
    );
    await load(activeEmailId);
    await loadInternalReview();
  }

  async function sendInternalFollowup() {
    if (sendingInternalFollowup) return;
    setSendingInternalFollowup(true);
    setError("");
    setMessage("");
    const res = await fetch(`/api/campaigns/${id}/internal-review/followup`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    setSendingInternalFollowup(false);
    if (!res.ok) {
      setError(data.error || "Could not follow up on that to-do.");
      return;
    }
    setMessage(
      `Follow-up posted${data.recipient ? ` to ${data.recipient}` : ""} on the internal review to-do.`
    );
    await loadInternalReview();
  }

  async function saveStatus(
    next: string,
    extras?: {
      sendDate?: string;
      sendTime?: string;
      sendId?: string;
      emails?: Array<{ id: string; sendDate: string; sendTime: string }>;
    }
  ) {
    setSaving(true);
    setMessage("");
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: next,
        sendDate: extras?.sendDate,
        sendTime: extras?.sendTime,
        sendId: extras?.sendId || undefined,
        emails: extras?.emails,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not update status.");
      return false;
    }
    if (data.campaign) {
      setCampaign(data.campaign);
      setStatus(data.campaign.status);
    }
    setMessage(
      data.flippedToSent
        ? "Send time was already past, so this is marked Sent."
        : "Status updated."
    );
    load(activeEmailId);
    return true;
  }

  async function saveCountMonth(period: string) {
    if (!campaign) return;
    setSaving(true);
    setMessage("");
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ boardPeriod: period }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not update the month.");
      return;
    }
    if (data.campaign) setCampaign(data.campaign);
    setMessage(`Counts for ${periodLabel(period)}.`);
  }

  async function saveSendPlan() {
    if (!campaign) return;
    const rows = sendPlan.length === emails.length ? sendPlan : sendPlanFromEmails(emails);
    setSaving(true);
    setMessage("");
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        setSendSchedule: rows.map((row) => ({
          emailId: row.id,
          sendDate: row.sendDate,
          sendTime: row.sendTime,
        })),
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not save send times.");
      return;
    }
    setSendPlanDirty(false);
    if (data.emails) setEmails(data.emails);
    setMessage("Send times saved. The client review link shows these.");
  }

  function openSchedulePrompt() {
    const hint = campaign?.suggested_send;
    const fallback = pacificDateTimeParts();
    const defaultDate = hint?.sendDate || fallback.date;
    const defaultTime = hint?.sendTime || "09:00";
    setScheduleDate(defaultDate);
    setScheduleTime(defaultTime);
    setScheduleSendId(hint?.sendId || "");
    setScheduleFromCalendar(hint?.source === "calendar");
    setScheduleCalendarTitle(hint?.title || "");
    setGhlHint("");
    setScheduleEmailRows(
      emails.filter((email) => isSchedulableKind(email.kind)).map((email) => {
        const parts = email.scheduled_send_at
          ? pacificDateTimeParts(new Date(email.scheduled_send_at))
          : null;
        return {
          id: email.id,
          title: email.title,
          sendDate: parts?.date || defaultDate,
          sendTime: parts?.time || defaultTime,
          ghlName: "",
        };
      })
    );
    setSchedulePromptOpen(true);
  }

  function onStatusChoice(next: string) {
    if (clientVisibleStatusNote(next)) {
      setStatusConfirm(next);
      return;
    }
    if (next === "scheduled") {
      openSchedulePrompt();
      return;
    }
    void saveStatus(next);
  }

  function confirmStatusChoice() {
    const next = statusConfirm;
    setStatusConfirm(null);
    if (!next) return;
    if (next === "scheduled") {
      openSchedulePrompt();
      return;
    }
    void saveStatus(next);
  }

  async function fillFromGhl() {
    setGhlChecking(true);
    setGhlHint("");
    setError("");
    const res = await fetch(`/api/campaigns/${id}/ghl-schedule`);
    const data = await res.json().catch(() => ({}));
    setGhlChecking(false);
    if (!res.ok || data.ready === false) {
      setGhlHint(data.error || "Could not read scheduled campaigns from GoHighLevel.");
      return;
    }
    const matches = Array.isArray(data.matches) ? data.matches : [];
    setScheduleEmailRows((prev) =>
      prev.map((row) => {
        const match = matches.find(
          (item: { emailId?: string; sendDate?: string; sendTime?: string; ghlName?: string }) =>
            item.emailId === row.id
        );
        if (!match?.ghlName && !match?.sendDate) return row;
        return {
          ...row,
          sendDate: match.sendDate || row.sendDate,
          sendTime: match.sendTime || row.sendTime,
          ghlName: match.ghlName || "",
        };
      })
    );
    const named = matches.filter(
      (item: { emailId?: string; ghlName?: string | null }) =>
        item.ghlName && scheduleEmailRows.some((row) => row.id === item.emailId)
    );
    const filled = named.filter(
      (item: { sendDate?: string }) => item.sendDate
    ).length;
    const first = named.find(
      (item: { emailId?: string; sendDate?: string; sendTime?: string }) =>
        item.sendDate && item.emailId === scheduleEmailRows[0]?.id
    );
    if (first?.sendDate) {
      setScheduleDate(first.sendDate);
      if (first.sendTime) setScheduleTime(first.sendTime);
    }
    setGhlHint(
      filled
        ? `Filled ${filled} send date${filled === 1 ? "" : "s"} from GoHighLevel (scheduled send time, not the day you clicked Schedule).`
        : named.length
          ? "Matched GoHighLevel campaigns, but GHL did not return a send time yet. Set the dates by hand, or try again after GHL finishes scheduling."
          : "No matching scheduled campaigns in GoHighLevel. Names need to line up with the package emails (e.g. “01. Imagine Your Finished Yard”)."
    );
  }

  async function confirmSchedule() {
    if (scheduleEmailRows.length > 1) {
      if (scheduleEmailRows.some((row) => !row.sendDate || !row.sendTime)) {
        setError("Pick a date and time for each email.");
        return;
      }
      const ok = await saveStatus("scheduled", {
        sendId: scheduleSendId,
        emails: scheduleEmailRows.map((row) => ({
          id: row.id,
          sendDate: row.sendDate,
          sendTime: row.sendTime,
        })),
      });
      if (ok) setSchedulePromptOpen(false);
      return;
    }
    if (!scheduleDate || !scheduleTime) {
      setError("Pick the date and time this campaign will send.");
      return;
    }
    const ok = await saveStatus("scheduled", {
      sendDate: scheduleDate,
      sendTime: scheduleTime,
      sendId: scheduleSendId,
      emails:
        scheduleEmailRows.length === 1
          ? [
              {
                id: scheduleEmailRows[0].id,
                sendDate: scheduleDate,
                sendTime: scheduleTime,
              },
            ]
          : undefined,
    });
    if (ok) setSchedulePromptOpen(false);
  }

  // Copy / images edited in the preview. Prefer the live body merge so new
  // lines and replaced images survive; fall back to text-run splicing only
  // when the preview handle is unavailable.
  async function saveInlineEdits() {
    if (!activeEmail) return;
    const hasChanges =
      editDirty ||
      pendingEdits.length > 0 ||
      Boolean(emailEditRef.current?.isDirty());
    if (!hasChanges) return;
    setSaving(true);
    setMessage("");
    setError("");

    let nextHtml =
      emailEditRef.current?.getEditedHtml(activeDoc.html) || null;
    let versionNoteText = "Inline email edit";

    if (!nextHtml || nextHtml === activeDoc.html) {
      if (pendingEdits.length === 0) {
        setSaving(false);
        setError("Nothing to save yet. Change some copy or an image first.");
        return;
      }
      const result = applyTextEdits(activeDoc.html, pendingEdits);
      if (result.applied === 0) {
        setSaving(false);
        setError(
          "Could not place those edits back in the HTML, so nothing was saved. Edit the HTML directly instead."
        );
        return;
      }
      nextHtml = result.html;
      versionNoteText = `Inline copy edit (${result.applied} change${
        result.applied === 1 ? "" : "s"
      })`;
      const outlook = result.outlookCopiesUpdated
        ? ` Outlook button copy updated too.`
        : "";
      const missed = result.skipped.length
        ? ` ${result.skipped.length} change could not be placed and was left out.`
        : "";
      const res = await fetch(`/api/campaigns/${id}/emails`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...inlineHtmlPatch(nextHtml, versionNoteText),
        }),
      });
      setSaving(false);
      if (!res.ok) {
        setError("Could not save the copy change.");
        return;
      }
      setPendingEdits([]);
      setEditDirty(false);
      setEditingCopy(false);
      setMessage(
        `Saved ${result.applied} copy change${
          result.applied === 1 ? "" : "s"
        }.${outlook}${missed}`
      );
      load(activeEmail.id);
      return;
    }

    const res = await fetch(`/api/campaigns/${id}/emails`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...inlineHtmlPatch(nextHtml, versionNoteText),
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setError("Could not save the email edit.");
      return;
    }

    setPendingEdits([]);
    setEditDirty(false);
    setEditingCopy(false);
    setMessage("Saved email edits.");
    load(activeEmail.id);
  }

  function discardInlineEdits() {
    setPendingEdits([]);
    setEditDirty(false);
    setEditingCopy(false);
    // Remounting the preview throws away the edited DOM and re-renders from the
    // saved HTML, which is what makes Discard actually discard.
    setPreviewNonce((n) => n + 1);
  }

  async function persistAbSetup(
    split = abSplitDraft,
    metric: "clicks" | "opens" = abMetricDraft
  ) {
    if (!activeEmail || !emailIsAb(activeEmail, bStartedIds)) return;
    if (split === abSplitPct(activeEmail) && metric === abWinningMetric(activeEmail)) return;
    const res = await fetch(`/api/campaigns/${id}/emails`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        emailId: activeEmail.id,
        abSplitPct: split,
        abWinningMetric: metric,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not save the A/B test setup.");
      return;
    }
    setEmails((prev) =>
      prev.map((email) =>
        email.id === activeEmail.id
          ? { ...email, ab_split_pct: split, ab_winning_metric: metric }
          : email
      )
    );
  }

  async function saveHtml(e: FormEvent) {
    e.preventDefault();
    if (!activeEmail) return;
    setSaving(true);
    setMessage("");
    setError("");
    const res = await fetch(`/api/campaigns/${id}/emails`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        emailId: activeEmail.id,
        title: emailTitleDraft,
        htmlContent: htmlDraft,
        htmlContentB: htmlDraftB,
        abHypothesis: abHypothesisDraft,
        abSplitPct: abSplitDraft,
        abWinningMetric: abMetricDraft,
        versionNote: versionNote || "Manual revision",
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not save HTML.");
      return;
    }
    setVersionNote("");
    setMessage("Revision saved for this email. Same review link stays live.");
    setTab("feedback");
    load(activeEmail.id);
  }

  async function toggleResolved(comment: Comment) {
    const res = await fetch(`/api/campaigns/${id}/comments`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commentId: comment.id,
        resolved: !comment.resolved,
      }),
    });
    if (res.ok) load(activeEmailId);
  }

  async function runAiRevision(comment: Comment) {
    if (!activeEmail) return;
    setAiLoadingCommentId(comment.id);
    setError("");
    setMessage("");
    setAiChat(null);
    setChatInput("");

    const res = await fetch(`/api/campaigns/${id}/ai-revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commentId: comment.id,
        emailId: activeEmail.id,
        variant: previewVariant,
      }),
    });

    setAiLoadingCommentId(null);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "AI revision failed.");
      return;
    }

    const data = await res.json();
    setAiChat({
      commentId: comment.id,
      emailId: data.emailId,
      variant: previewVariant,
      originalHtml: data.originalHtml,
      currentHtml: data.revisedHtml,
      messages: [
        { role: "user", content: quotedFeedback(comment.quote_text, comment.body) },
        { role: "assistant", content: data.revisedHtml },
      ],
      model: data.model,
    });
    setMessage("AI drafted a revision below.");
  }

  async function runAllAiRevisions() {
    const unresolved = emailComments.filter((c) => !c.resolved);
    if (unresolved.length === 0) return;

    const combinedFeedback = unresolved
      .map((c) => `${quotedFeedback(c.quote_text, c.body)} (from ${c.author_name})`)
      .join("\n\n");

    setAiLoadingCommentId("all");
    setError("");
    setMessage("");
    setAiChat(null);
    setChatInput("");

    const first = unresolved[0];

    const res = await fetch(`/api/campaigns/${id}/ai-revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commentId: first.id,
        emailId: activeEmail.id,
        feedback: combinedFeedback,
        variant: previewVariant,
      }),
    });

    setAiLoadingCommentId(null);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "AI failed to revise all feedback.");
      return;
    }

    const data = await res.json();
    setAiChat({
      commentId: first.id,
      emailId: data.emailId,
      variant: previewVariant,
      originalHtml: data.originalHtml,
      currentHtml: data.revisedHtml,
      messages: [
        { role: "user" as const, content: "All open feedback combined:\n" + combinedFeedback },
        { role: "assistant" as const, content: data.revisedHtml },
      ],
      model: data.model,
    });
    setMessage("AI drafted a revision addressing all open feedback.");
  }

  async function sendFollowUp() {
    if (!aiChat || !chatInput.trim()) return;

    const feedback = chatInput.trim();
    setChatLoading(true);
    setError("");

    const history = aiChat.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const res = await fetch(`/api/campaigns/${id}/ai-revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        continue: true,
        emailId: aiChat.emailId,
        history,
        newFeedback: feedback,
        variant: aiChat.variant,
      }),
    });

    setChatLoading(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "AI follow-up failed.");
      return;
    }

    const data = await res.json();
    const newMessages = [
      ...aiChat.messages,
      { role: "user" as const, content: feedback },
      { role: "assistant" as const, content: data.revisedHtml },
    ];

    setAiChat({
      ...aiChat,
      currentHtml: data.revisedHtml,
      messages: newMessages,
    });
    setChatInput("");
  }

  async function applyAiRevision() {
    if (!aiChat) return;
    setSaving(true);
    setError("");
    setMessage("");

    const res = await fetch(`/api/campaigns/${id}/ai-revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apply: true,
        emailId: aiChat.emailId,
        commentId: aiChat.commentId,
        revisedHtml: aiChat.currentHtml,
        versionNote: "AI revision",
        variant: aiChat.variant,
      }),
    });

    setSaving(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not apply AI revision.");
      return;
    }

    setAiChat(null);
    setChatInput("");
    setMessage("AI revision applied and feedback marked done.");
    load(aiChat.emailId);
  }

  function discardAiChat() {
    setAiChat(null);
    setChatInput("");
  }

  async function markRevisionDone() {
    setSaving(true);
    setMessage("");
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markRevisionDone: true }),
    });
    setSaving(false);
    if (!res.ok) {
      setError("Could not mark revision done.");
      return;
    }
    const data = await res.json().catch(() => ({}));
    const next = data.campaign?.status || statusAfterMarkRevisionDone(status);
    setStatus(next);
    setMessage(
      next === "revisions_made"
        ? "Revisions marked done. The account manager has this back as Revisions made."
        : "Revision marked done. All feedback resolved and the package is ready for the client to review again."
    );
    load(activeEmailId);
  }


  async function addEmail(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    const res = await fetch(`/api/campaigns/${id}/emails`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: newEmailTitle || `Item ${emails.length + 1}`,
        htmlContent: newEmailHtml,
        kind: newEmailKind,
        bodyFormat: newEmailFormat,
        mediaUrl: newEmailMedia,
        delayMs:
          campaign?.presentation === "automation"
            ? delayToMs(newEmailDelayAmount, newEmailDelayUnit)
            : undefined,
        htmlContentB: newEmailHtmlB,
        abHypothesis: newAbHypothesis,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not add item.");
      return;
    }
    const data = await res.json();
    setAddingEmail(false);
    setNewEmailTitle("");
    setNewEmailHtml("");
    setNewEmailHtmlB("");
    setNewAbHypothesis("");
    setNewEmailKind(blogOnly ? "blog" : "email");
    setNewEmailFormat("html");
    setNewEmailMedia("");
    setNewEmailDelayAmount(1);
    setNewEmailDelayUnit("days");
    setMessage("Added to this review package.");
    await load(data.email?.id);
    setTab("feedback");
  }

  async function removeActiveEmail() {
    if (!activeEmail) return;
    if (emails.length <= 1) {
      setError(
        blogOnly
          ? "A package must keep at least one blog post."
          : "A package must keep at least one email."
      );
      return;
    }
    if (!confirm(`Remove "${activeEmail.title}" from this package?`)) return;
    const res = await fetch(`/api/campaigns/${id}/emails`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailId: activeEmail.id }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not remove email.");
      return;
    }
    setMessage("Email removed.");
    load(null);
  }

  async function toggleArchived() {
    if (!campaign) return;
    const archived = !campaign.archived_at;
    if (
      archived &&
      !confirm(`Archive “${campaign.title}”? You can restore it from Archived.`)
    ) {
      return;
    }
    setSaving(true);
    setMessage("");
    setError("");
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(archived ? "Could not archive." : "Could not restore.");
      return;
    }
    const data = await res.json();
    if (data.campaign) setCampaign(data.campaign);
    setMessage(archived ? "Campaign archived." : "Campaign restored.");
  }

  async function removeCampaign() {
    if (!confirm("Delete this campaign and all feedback?")) return;
    const res = await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
    if (res.ok) router.push("/admin/hub");
  }

  if (error && !campaign) {
    return (
      <div className="container">
        <p className="error">{error}</p>
        <Link href="/admin/campaigns">Back to campaigns</Link>
      </div>
    );
  }

  if (!campaign || !activeEmail) {
    return (
      <div className="container">
        <p className="muted">Loading campaign...</p>
      </div>
    );
  }

  // Who the send form is actually pointed at, which is what every line of the
  // Basecamp panel should name. Falls back to the account's saved contact so a
  // roster that failed to load does not make the panel claim nobody.
  const approvalRecipientName =
    basecampApproval?.people.find(
      (person) => person.id === approvalRecipientId
    )?.name ||
    basecampApproval?.recipient ||
    "";
  const planRows =
    sendPlan.length === emails.length ? sendPlan : sendPlanFromEmails(emails);
  const sendSummary = sendPlanSummary(planRows.map((row) => row.sendDate));
  const isAutomation = campaign.presentation === "automation";
  const flowSummary = (() => {
    if (!isAutomation) return "";
    const tree = buildAutomationTree({
      triggerLabel: campaign.trigger_label,
      triggerKind: campaign.trigger_kind,
      emails: emails.map((email) => ({
        id: email.id,
        title: email.title,
        delay_ms: email.delay_ms,
      })),
      steps: flow,
    });
    const { emails: count, spanMs } = summarizeFlow(tree.nodes);
    if (!count) return "No messages on the path yet";
    const noun = `${count} message${count === 1 ? "" : "s"}`;
    return spanMs > 0 ? `${noun} over ${delayLabel(spanMs)}` : `${noun} · same day`;
  })();
  const nextAction = campaignNextAction({
    status,
    approvedChannel: campaign.approved_channel,
    openComments: openCount,
  });

  return (
    <div className="app-shell">
      {statusConfirm ? (
        <div className="cd-confirm" role="dialog" aria-modal="true" aria-labelledby="status-confirm-title">
          <div className="cd-confirm-card">
            <h2 id="status-confirm-title">Mark this {operatorStatusLabel(statusConfirm)}?</h2>
            <p>{clientVisibleStatusNote(statusConfirm)}</p>
            <div className="cd-confirm-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStatusConfirm(null)}>
                Cancel
              </button>
              <button type="button" className="btn" onClick={confirmStatusChoice}>
                Continue
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <div className="page-actions cd-desk-actions">
        <StatusBadge
          status={status}
          approvedChannel={campaign.approved_channel}
        />
        <PushToGhl campaignId={campaign.id} campaignTitle={campaign.title} />
        <PushToKlaviyo campaignId={campaign.id} campaignTitle={campaign.title} />
        <Link className="btn btn-ghost btn-sm" href="/admin/campaigns">
          All campaigns
        </Link>
      </div>

      <main className="container container-wide stack cd-pkg">
        <div className="cd-pkg-hero">
          <div>
            <Crumbs
              items={[
                { href: "/admin/campaigns", label: "Campaigns" },
                { label: campaign.title },
              ]}
            />
            <div className="cd-next">
              <div>
                <p className="cd-next-kicker">{nextAction.waiting}</p>
                <p className="cd-next-detail">{nextAction.detail}</p>
              </div>
              {nextAction.action === "mark_revision" ? (
                <button type="button" className="btn" onClick={markRevisionDone} disabled={saving}>
                  {saving ? "Saving..." : nextAction.actionLabel}
                </button>
              ) : nextAction.action === "copy_client_link" ? (
                <button type="button" className="btn" onClick={copyExternalLink}>
                  {copiedExternal ? "Copied" : nextAction.actionLabel}
                </button>
              ) : nextAction.action === "schedule" ? (
                <button type="button" className="btn" onClick={openSchedulePrompt} disabled={saving}>
                  {nextAction.actionLabel}
                </button>
              ) : null}
            </div>
            <p className="eyebrow">
              {isAutomation ? "Automation" : "Review package"}
              {campaign.archived_at ? " · Archived" : ""}
            </p>
            <CampaignCopyFields
              campaignId={campaign.id}
              title={campaign.title}
              description={campaign.description}
              disabled={saving}
              onUpdated={(saved) =>
                setCampaign((current) =>
                  current
                    ? {
                        ...current,
                        title: saved.title,
                        description: saved.description,
                        updated_at: saved.updated_at || current.updated_at,
                      }
                    : current
                )
              }
            />
            <p className="muted" style={{ margin: "8px 0 0" }}>
              {packageItemCountLabel(
                emails.map((e) => e.kind),
                { automation: isAutomation }
              )}{" "}
              · Updated {formatAppDateTime(campaign.updated_at)}
            </p>
            <div
              className="row"
              style={{ gap: 8, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}
            >
              <label className="muted" style={{ fontSize: 13 }} htmlFor="campaign-client">
                Client
                {campaign.client_archived ? <span className="archived-mark">Archived</span> : null}
              </label>
              <input
                id="campaign-client"
                className="select-clean cal-client-search"
                list="campaign-rev-clients"
                value={clientQuery}
                onChange={(e) => setClientQuery(e.target.value)}
                onBlur={() => applyCampaignClientQuery(clientQuery)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    applyCampaignClientQuery(clientQuery);
                  }
                }}
                placeholder="Type a client name"
                disabled={savingClient}
                aria-label="Search clients"
              />
              <datalist id="campaign-rev-clients">
                {revClients.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
              {clientQuery.trim() && !clientQueryMatch && !campaign.client_archived ? (
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={createAndAssignClient}
                  disabled={savingClient}
                >
                  {savingClient ? "Saving..." : `Add "${clientQuery.trim()}"`}
                </button>
              ) : null}
            </div>
          </div>
          <div className="toolbar cd-pkg-tools">
            <select
              value={operatorStatusValue(status, campaign.approved_channel)}
              onChange={(e) => onStatusChoice(e.target.value)}
              disabled={saving}
              className="select-clean"
              aria-label="Campaign status"
            >
              {OPERATOR_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              className="select-clean cd-tool-month"
              aria-label="Counts for month"
              disabled={saving}
              value={countsForMonth({
                board_period: campaign.board_period,
                scheduled_send_at: campaign.scheduled_send_at,
                created_at: campaign.created_at,
                due_on: campaign.basecamp_due_on,
                email_sends: emails.map((email) => email.scheduled_send_at),
              })}
              onChange={(e) => void saveCountMonth(e.target.value)}
            >
              {countMonthOptions(
                campaign.created_at,
                countsForMonth({
                  board_period: campaign.board_period,
                  scheduled_send_at: campaign.scheduled_send_at,
                  created_at: campaign.created_at,
                  due_on: campaign.basecamp_due_on,
                  email_sends: emails.map((email) => email.scheduled_send_at),
                })
              ).map((period) => (
                <option key={period} value={period}>
                  Counts for {periodLabel(period)}
                </option>
              ))}
            </select>
            {status === "scheduled" ? (
              <span className="muted" style={{ fontSize: 13 }}>
                {emails.filter((email) => email.scheduled_send_at).length > 1 ? (
                  emails
                    .filter((email) => email.scheduled_send_at)
                    .map((email) => (
                      <span key={email.id} style={{ display: "block" }}>
                        {email.title}: {sendLabel(email.scheduled_send_at as string)}
                      </span>
                    ))
                ) : campaign.scheduled_send_at ? (
                  <>Sends {sendLabel(campaign.scheduled_send_at)}</>
                ) : null}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={openSchedulePrompt}
                  disabled={saving}
                  style={{ marginLeft: 6 }}
                >
                  Change time
                </button>
              </span>
            ) : null}
            <div className="cd-more">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                onClick={() => setMoreOpen((open) => !open)}
              >
                More
              </button>
              {moreOpen ? (
                <div className="cd-more-menu" role="menu">
                  <label className="cd-more-month">
                    Counts for month
                    <select
                      aria-label="Counts for month"
                      disabled={saving}
                      value={countsForMonth({
                        board_period: campaign.board_period,
                        scheduled_send_at: campaign.scheduled_send_at,
                        created_at: campaign.created_at,
                        due_on: campaign.basecamp_due_on,
                        email_sends: emails.map((email) => email.scheduled_send_at),
                      })}
                      onChange={(e) => void saveCountMonth(e.target.value)}
                    >
                      {countMonthOptions(
                        campaign.created_at,
                        countsForMonth({
                          board_period: campaign.board_period,
                          scheduled_send_at: campaign.scheduled_send_at,
                          created_at: campaign.created_at,
                          due_on: campaign.basecamp_due_on,
                          email_sends: emails.map((email) => email.scheduled_send_at),
                        })
                      ).map((period) => (
                        <option key={period} value={period}>
                          {periodLabel(period)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" role="menuitem" onClick={toggleArchived} disabled={saving}>
                    {campaign.archived_at ? "Restore" : "Archive"}
                  </button>
                  <button type="button" role="menuitem" className="is-danger" onClick={removeCampaign}>
                    Delete
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {isAutomation ? (
          <div className="card am-map-card">
            <div className="am-map-head">
              <div className="am-map-head-copy">
                <h2 className="h2">Automation map</h2>
                <p className="muted">
                  Click an email or SMS to preview it. Click a wait or the
                  trigger to edit it on the map. Hover a rail to add a step.
                </p>
              </div>
              <div className="am-map-head-meta">
                {flowSummary ? (
                  <span className="am-summary-chip">{flowSummary}</span>
                ) : null}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPresentation("package")}
                  disabled={saving}
                >
                  Show as package
                </button>
              </div>
            </div>

            <div className="am-map-body">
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
                  subject: effectiveSubject(email)?.subject || null,
                }))}
                steps={flow}
                selectedId={selectedStepId || activeEmail.id}
                editable
                previewHint
                busy={savingStep || savingTrigger}
                onSelectStep={(stepId, emailId) => {
                  // The map sends "" back when you close an open editor.
                  setSelectedStepId(stepId || null);
                  if (emailId) {
                    selectEmail(emailId);
                    setMapPreviewId(emailId);
                  }
                }}
                onAddStep={addFlowStepAt}
                onSaveTrigger={saveTrigger}
                onSaveWait={saveWaitStep}
                onSaveCondition={saveConditionStep}
                onDeleteStep={deleteStep}
              />
            </div>
          </div>
        ) : blogOnly ? null : (
          <div className="card am-switch-bar">
            <div className="am-switch-copy">
              <strong>Review as an automation</strong>
              <span className="muted">
                Turn this package into a map: trigger, wait times, then each email.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setPresentation("automation")}
              disabled={saving}
            >
              Show as automation map
            </button>
          </div>
        )}

        {mapPreviewEmail ? (
          <div
            className="modal-backdrop am-preview-layer"
            role="dialog"
            aria-modal="true"
            aria-label={`${kindLabel((mapPreviewEmail.kind ?? "email") as AssetKind)} preview`}
            onClick={() => setMapPreviewId(null)}
          >
            <div
              className={`card card-pad am-preview-modal is-preview-only${
                (mapPreviewEmail.kind ?? "email") === "sms" ? " is-sms" : ""
              }`}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="am-preview-head">
                <div>
                  <p className="eyebrow" style={{ margin: 0 }}>
                    {kindLabel((mapPreviewEmail.kind ?? "email") as AssetKind)} preview
                  </p>
                  <h2 className="h2" style={{ margin: "4px 0 0" }}>
                    {mapPreviewEmail.title}
                  </h2>
                  {kindUsesSubjects(mapPreviewEmail.kind ?? "email") &&
                  effectiveSubject(mapPreviewEmail)?.subject ? (
                    <p className="am-preview-subject">
                      {effectiveSubject(mapPreviewEmail)?.subject}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  autoFocus
                  onClick={() => setMapPreviewId(null)}
                >
                  Close
                </button>
              </div>
              {(mapPreviewEmail.kind ?? "email") === "sms" ? (
                <AutomationSmsPreview text={mapPreviewEmail.html_content || ""} />
              ) : mapPreviewDoc.html.trim() ? (
                <EmailPreview
                  key={mapPreviewEmail.id}
                  html={mapPreviewDoc.html}
                  interactive={mapPreviewDoc.interactive}
                  landing={mapPreviewLanding}
                  pageUrl={mapPreviewUrl}
                />
              ) : (
                <p className="empty">Nothing to preview yet.</p>
              )}
            </div>
          </div>
        ) : null}

        <div className="card card-pad stack cd-pkg-items">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>{isAutomation ? "Emails in this automation" : "Items in this package"}</strong>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setAddingEmail((v) => !v)}
            >
              {addingEmail ? "Cancel" : "Add item"}
            </button>
          </div>
          <div className="email-tabs">
            {emails.map((email, index) => {
              const subject = effectiveSubject(email);
              return (
                <div key={email.id} className="email-tab-wrap">
                  <button
                    type="button"
                    className={`email-tab ${
                      email.id === activeEmail.id ? "active" : ""
                    }`}
                    onClick={() => selectEmail(email.id)}
                  >
                    <span className="email-tab-num">
                      {email.approved_at ? "✓" : index + 1}
                    </span>
                    <span className="email-tab-label">
                      {email.title}
                      {email.kind && email.kind !== "email"
                        ? ` · ${kindLabel(email.kind)}`
                        : ""}
                      {emailIsAb(email, bStartedIds) ? " · A/B" : ""}
                      {email.scheduled_send_at
                        ? ` · ${fmtYmd(pacificDateTimeParts(new Date(email.scheduled_send_at)).date)}`
                        : ""}
                    </span>
                    {emailIsAb(email, bStartedIds) &&
                    (openForVariant(email.id, "a") > 0 || openForVariant(email.id, "b") > 0) ? (
                      <span className="email-tab-badge" title="Open comments on Version A / Version B">
                        {openForVariant(email.id, "a")}/{openForVariant(email.id, "b")}
                      </span>
                    ) : email.open_comments > 0 ? (
                      <span className="email-tab-badge">
                        {email.open_comments}
                      </span>
                    ) : null}
                  </button>
                  <div className="email-tab-tooltip">
                    {kindUsesSubjects(email.kind ?? "email") ? (
                      <>
                        <div className="email-tab-tooltip-row">
                          <div className="email-tab-tooltip-label">Subject</div>
                          <div>{subject?.subject || "Not set yet"}</div>
                        </div>
                        <div className="email-tab-tooltip-row">
                          <div className="email-tab-tooltip-label">
                            Preview text
                          </div>
                          <div>{subject?.preview_text || "Not set yet"}</div>
                        </div>
                      </>
                    ) : null}
                    <div className="email-tab-tooltip-row">
                      <div className="email-tab-tooltip-label">Purpose</div>
                      <div>{email.purpose || "Not set yet"}</div>
                    </div>
                    {email.scheduled_send_at ? (
                      <div className="email-tab-tooltip-row">
                        <div className="email-tab-tooltip-label">Sends</div>
                        <div>{sendLabel(email.scheduled_send_at)}</div>
                      </div>
                    ) : null}
                    {(email.html_content_b || "").trim() ? (
                      <div className="email-tab-tooltip-row">
                        <div className="email-tab-tooltip-label">A/B test</div>
                        <div>{email.ab_hypothesis || "Two versions in preview"}</div>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          {addingEmail ? (
            <form className="stack" onSubmit={addEmail} style={{ marginTop: 8 }}>
              {newKindChoices.length > 1 ? (
              <div className="field">
                <label>Type</label>
                <div className="tabs" style={{ marginTop: 4, flexWrap: "wrap" }}>
                  {newKindChoices.map((k) => (
                    <button
                      key={k.kind}
                      type="button"
                      className={`tab ${newEmailKind === k.kind ? "active" : ""}`}
                      onClick={() => {
                        setNewEmailKind(k.kind);
                        setNewEmailFormat(coerceFormat(k.kind, newEmailFormat));
                      }}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>
              ) : null}
              <div className="field">
                <label htmlFor="newEmailTitle">Title</label>
                <input
                  id="newEmailTitle"
                  value={newEmailTitle}
                  onChange={(e) => setNewEmailTitle(e.target.value)}
                  placeholder={`Item ${emails.length + 1}`}
                />
              </div>
              {isAutomation ? (
                <div className="field">
                  <label htmlFor="newEmailDelay">Wait before this email</label>
                  <DelayPicker
                    id="newEmailDelay"
                    amount={newEmailDelayAmount}
                    unit={newEmailDelayUnit}
                    onAmount={setNewEmailDelayAmount}
                    onUnit={setNewEmailDelayUnit}
                  />
                </div>
              ) : null}
              <AssetContentFields
                kind={newEmailKind}
                format={newEmailFormat}
                setFormat={setNewEmailFormat}
                content={newEmailHtml}
                setContent={setNewEmailHtml}
                media={newEmailMedia}
                setMedia={setNewEmailMedia}
                htmlLabel="Version A HTML"
                onGoogleDocTitle={(next) => {
                  if (!newEmailTitle.trim() && next) setNewEmailTitle(next);
                }}
              />
              {newEmailFormat === "html" ? (
                <div className="stack" style={{ gap: 12 }}>
                  <div className="field">
                    <label htmlFor="newEmailHtmlB">Version B HTML (A/B test, optional)</label>
                    <textarea
                      id="newEmailHtmlB"
                      value={newEmailHtmlB}
                      onChange={(e) => setNewEmailHtmlB(e.target.value)}
                      placeholder="Paste or upload a second HTML version"
                      style={{ minHeight: 160, fontFamily: "var(--mono)", fontSize: 12 }}
                    />
                    <label className="btn btn-secondary btn-sm" style={{ width: "fit-content", marginTop: 8 }}>
                      Upload Version B .html
                      <input
                        type="file"
                        accept=".html,text/html"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () =>
                            setNewEmailHtmlB(String(reader.result || ""));
                          reader.readAsText(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  </div>
                  <div className="field">
                    <label htmlFor="newAbHypothesis">A/B test hypothesis</label>
                    <textarea
                      id="newAbHypothesis"
                      value={newAbHypothesis}
                      onChange={(e) => setNewAbHypothesis(e.target.value)}
                      placeholder="What are we testing? e.g. Version B leads with the offer instead of the story, so we expect a higher click-through rate."
                      style={{ minHeight: 72 }}
                    />
                    <p className="muted" style={{ marginTop: 6, fontSize: 12 }}>
                      Required if you upload Version B. This is included when you send internal and client approval.
                    </p>
                  </div>
                </div>
              ) : null}
              <button className="btn" type="submit" disabled={saving}>
                {saving ? "Adding..." : isAutomation ? "Add to automation" : "Add to package"}
              </button>
            </form>
          ) : null}
        </div>

        <SendPlanDisclosure
          variant="desk"
          headingId="pkg-send-plan-heading"
          summary={sendSummary}
          note={
            <>
              This is what the client sees on the review link.
              {sendPlanDirty ? " Unsaved changes." : ""}
            </>
          }
          actions={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void saveSendPlan()}
              disabled={saving || planRows.length === 0}
            >
              {saving ? "Saving..." : "Save times"}
            </button>
          }
        >
          <div className="cd-send-plan-list">
            {planRows.map((row) => (
              <div key={row.id} className="cd-send-plan-row">
                <div className="cd-send-plan-name">
                  {row.title}
                  {row.source === "calendar" ? (
                    <span className="cd-send-plan-source">On the calendar</span>
                  ) : null}
                </div>
                <div className="field">
                  <label htmlFor={`plan-date-${row.id}`}>Date</label>
                  <input
                    id={`plan-date-${row.id}`}
                    type="date"
                    value={row.sendDate}
                    onChange={(e) => {
                      const value = e.target.value;
                      setSendPlanDirty(true);
                      setSendPlan((prev) => {
                        const base =
                          prev.length === emails.length ? prev : sendPlanFromEmails(emails);
                        return base.map((item) =>
                          item.id === row.id
                            ? { ...item, sendDate: value, source: null }
                            : item
                        );
                      });
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`plan-time-${row.id}`}>Time</label>
                  <input
                    id={`plan-time-${row.id}`}
                    type="time"
                    value={row.sendTime}
                    onChange={(e) => {
                      const value = e.target.value;
                      setSendPlanDirty(true);
                      setSendPlan((prev) => {
                        const base =
                          prev.length === emails.length ? prev : sendPlanFromEmails(emails);
                        return base.map((item) =>
                          item.id === row.id
                            ? { ...item, sendTime: value, source: null }
                            : item
                        );
                      });
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </SendPlanDisclosure>

        <div className={`cd-pkg-work${landingPreview ? " is-landing" : ""}`}>
          <div className="cd-pkg-editor">
        {message ? <p className="success" role="status">{message}</p> : null}
        {error ? <p className="error">{error}</p> : null}

        {aiChat ? (
          <div className="card card-pad stack ai-preview-card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <p className="eyebrow">AI revision</p>
                <strong>Iterate with AI</strong>
                <span className="ai-cost-note"> · uses paid API credits</span>
              </div>
              <div className="row">
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={discardAiChat}
                  disabled={saving || chatLoading}
                >
                  Discard
                </button>
                <button
                  className="btn btn-sm"
                  onClick={applyAiRevision}
                  disabled={saving || chatLoading}
                >
                  {saving ? "Applying..." : "Apply this version"}
                </button>
              </div>
            </div>

            <div className="ai-followup-box">
              <div className="row">
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !chatLoading) sendFollowUp();
                  }}
                  placeholder="E.g. make the headline shorter, strengthen the CTA..."
                  style={{ flex: 1, fontSize: 14 }}
                  disabled={chatLoading}
                />
                <button
                  className="btn btn-sm"
                  onClick={sendFollowUp}
                  disabled={chatLoading || !chatInput.trim()}
                >
                  {chatLoading ? "Generating..." : "Send"}
                </button>
              </div>
            </div>

            <div className="split-review">
              <div className="stack">
                <h2 className="h2">Current</h2>
                <EmailPreview
                  html={activeDoc.html}
                  interactive={activeDoc.interactive}
                  landing={landingPreview}
                  pageUrl={landingUrl}
                />
              </div>
              <div className="stack">
                <h2 className="h2">Latest AI version</h2>
                <EmailPreview
                  html={aiChat.currentHtml}
                  interactive={activeDoc.interactive}
                  landing={landingPreview}
                />
              </div>
            </div>
          </div>
        ) : null}

        {(activeEmail.kind ?? "email") === "blog" && !addingEmail ? (
          <GoogleDocImport
            campaignId={id}
            emailId={activeEmail.id}
            hasContent={Boolean((activeEmail.html_content || htmlDraft).trim())}
            onImported={() => {
              void load(activeEmail.id);
            }}
          />
        ) : null}

        <div className="tabs">
          <button
            className={`tab ${tab === "feedback" ? "active" : ""}`}
            onClick={() => setTab("feedback")}
          >
            Feedback ({emailComments.length}
            {openOnActive ? ` · ${openOnActive} open` : ""})
          </button>
          <button
            className={`tab ${tab === "html" ? "active" : ""}`}
            onClick={() => setTab("html")}
          >
            {(activeEmail.body_format ?? "html") === "markdown"
              ? "Revise article"
              : "Revise HTML"}
          </button>
          <button
            className={`tab ${tab === "versions" ? "active" : ""}`}
            onClick={() => setTab("versions")}
          >
            Versions ({visibleVersions.length})
          </button>
        </div>

        {tab === "feedback" ? (
          <div className="split-review">
            <div className="stack">
              {/* Above the preview. Subject/preview only apply to email kinds. */}
              {kindUsesSubjects(activeEmail.kind ?? "email") ? (
              <div className="card card-pad stack">
                <h2 className="h2" style={{ margin: 0 }}>
                  Subject lines & preview text
                </h2>
                {activeEmail.chosen_subject_id ? (
                  <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                    The client has picked one, highlighted below.
                  </p>
                ) : null}
                {subjectRows.map((row, i) => {
                  const savedId = activeEmail.subjects?.[i]?.id;
                  const isChosen =
                    !!savedId && savedId === activeEmail.chosen_subject_id;
                  return (
                    <div
                      key={i}
                      className="subject-editor-row"
                      style={{
                        borderColor: isChosen ? "#16a34a" : undefined,
                      }}
                    >
                      <div className="subject-editor-fields">
                        <input
                          value={row.subject}
                          placeholder={`Subject option ${i + 1}`}
                          onChange={(e) =>
                            setSubjectRows((rows) =>
                              rows.map((r, j) =>
                                j === i ? { ...r, subject: e.target.value } : r
                              )
                            )
                          }
                        />
                        <input
                          value={row.preview}
                          placeholder="Preview text"
                          onChange={(e) =>
                            setSubjectRows((rows) =>
                              rows.map((r, j) =>
                                j === i ? { ...r, preview: e.target.value } : r
                              )
                            )
                          }
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() =>
                          setSubjectRows((rows) =>
                            rows.filter((_, j) => j !== i)
                          )
                        }
                        aria-label="Remove option"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setSubjectRows((rows) => [
                        ...rows,
                        { subject: "", preview: "" },
                      ])
                    }
                  >
                    Add option
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={saveSubjects}
                    disabled={savingSubjects}
                  >
                    {savingSubjects ? "Saving..." : "Save subject lines"}
                  </button>
                </div>
              </div>
              ) : null}
              <div className="card card-pad row copy-edit-bar">
                {activeDoc.interactive ? (
                  <span className="copy-edit-hint">
                    This one is interactive, so copy changes go through the HTML.
                  </span>
                ) : editingCopy ? (
                    <>
                      <span className="copy-edit-hint">
                        {!editDirty && pendingEdits.length === 0
                          ? "Click text to rewrite · Enter for a new line · click an image to replace it."
                          : "Unsaved edits in the preview — save when you are done."}
                      </span>
                      <div className="row" style={{ gap: 8 }}>
                        <button
                          className="btn btn-sm"
                          onClick={saveInlineEdits}
                          disabled={
                            saving ||
                            (!editDirty &&
                              pendingEdits.length === 0 &&
                              !emailEditRef.current?.isDirty())
                          }
                        >
                          {saving
                            ? "Saving..."
                            : kindUsesSubjects(activeEmail.kind ?? "email")
                              ? "Save email edits"
                              : "Save edits"}
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={discardInlineEdits}
                          disabled={saving}
                        >
                          Discard
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="copy-edit-hint">
                        Rewrite copy, break lines, or replace images in the preview.
                      </span>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setEditDirty(false);
                          setPendingEdits([]);
                          setEditingCopy(true);
                        }}
                        disabled={isClientApproved}
                        title={
                          isClientApproved
                            ? "This package is approved. Reopen it to edit."
                            : undefined
                        }
                      >
                        {kindUsesSubjects(activeEmail.kind ?? "email")
                          ? "Edit email"
                          : `Edit ${kindNoun(activeEmail.kind ?? "email")}`}
                      </button>
                    </>
                  )}
                <CopyHtmlButton html={activeDoc.html} />
              </div>
              {(activeEmail.body_format ?? "html") === "html" &&
              activeEmail.kind !== "mockup" ? (
                activeIsAb ? (
                  <div className="stack" style={{ gap: 8 }}>
                    <AbVariantBar
                      hasB
                      variant={previewVariant}
                      onChange={switchPreviewVariant}
                      hypothesis={activeEmail.ab_hypothesis}
                    />
                    <div className="ab-setup">
                      <label htmlFor="ab-split">
                        Split %
                        <input
                          id="ab-split"
                          type="number"
                          min={1}
                          max={99}
                          value={abSplitDraft}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (!Number.isFinite(n)) return;
                            setAbSplitDraft(Math.max(1, Math.min(99, Math.round(n))));
                          }}
                          onBlur={() => void persistAbSetup()}
                        />
                      </label>
                      <label htmlFor="ab-metric">
                        Winning metric
                        <select
                          id="ab-metric"
                          value={abMetricDraft}
                          onChange={(e) => {
                            const next = e.target.value === "opens" ? "opens" : "clicks";
                            setAbMetricDraft(next);
                            void persistAbSetup(abSplitDraft, next);
                          }}
                        >
                          <option value="clicks">Clicks</option>
                          <option value="opens">Opens</option>
                        </select>
                      </label>
                    </div>
                    {previewVariant === "b" && !(activeEmail.html_content_b || "").trim() ? (
                      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                        Version B has no content yet. Add it in Revise HTML.
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                    Optional: add Version B and a hypothesis in the HTML tab to
                    include an A/B test in internal and client approvals.
                  </p>
                )
              ) : null}
              <div id="campaign-preview">
              <EmailPreview
                ref={emailEditRef}
                key={`${activeDoc.html.length}-${previewNonce}`}
                html={activeDoc.html}
                landing={landingPreview}
                pageUrl={landingUrl}
                pins={emailComments}
                activePinId={activePinId}
                onSelectPin={setActivePinId}
                onDeleteComment={async (commentId) => {
                  const res = await fetch(`/api/campaigns/${id}/comments`, {
                    method: "DELETE",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ commentId }),
                  });
                  if (res.ok) {
                    if (activePinId === commentId) setActivePinId(null);
                    load(activeEmailId);
                  }
                }}
                interactive={activeDoc.interactive}
                editing={editingCopy}
                onEditsChange={setPendingEdits}
                onDirtyChange={setEditDirty}
                packageNav={
                  emails.length > 1
                    ? {
                        items: emails.map((email) => ({
                          id: email.id,
                          title: email.title,
                        })),
                        activeId: activeEmail.id,
                        onSelect: selectEmail,
                        itemLabel: kindNoun(activeEmail.kind ?? "email"),
                      }
                    : undefined
                }
              />
              <EmailLinks
                html={activeDoc.html}
                itemNoun={kindNoun(activeEmail.kind ?? "email")}
              />
              </div>

              <div className="card card-pad stack">
                <h2 className="h2" style={{ margin: 0 }}>
                  Purpose of this {kindNoun(activeEmail.kind ?? "email")}
                </h2>
                <textarea
                  value={purposeDraft}
                  onChange={(e) => setPurposeDraft(e.target.value)}
                  placeholder={`What is this specific ${kindNoun(activeEmail.kind ?? "email")} trying to do?`}
                  style={{ minHeight: 70 }}
                />
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={savePurpose}
                    disabled={savingPurpose}
                  >
                    {savingPurpose ? "Saving..." : "Save purpose"}
                  </button>
                </div>
              </div>

            </div>
            <div className="card card-pad stack">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2 className="h2">{activeEmail.title}</h2>
                {activeEmail.approved_at ? (
                  <div className="row" style={{ gap: 8, alignItems: "center" }}>
                    {activeEmail.approved_by ? (
                      <span className="muted" style={{ fontSize: 13 }}>
                        {activeEmail.approved_channel === "internal"
                          ? `Approved internally by ${activeEmail.approved_by}`
                          : `Approved by ${activeEmail.approved_by}`}
                      </span>
                    ) : null}
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => toggleEmailApproved(false)}
                      disabled={saving}
                    >
                      Un-approve {kindNoun(activeEmail.kind ?? "email")}
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => toggleEmailApproved(true)}
                    disabled={saving}
                  >
                    Approve {kindNoun(activeEmail.kind ?? "email")}
                  </button>
                )}
                {openCount > 0 ? (
                  <button
                    className="btn btn-sm"
                    onClick={markRevisionDone}
                    disabled={saving}
                  >
                    Mark revision done
                  </button>
                ) : null}
                {unresolvedComments.length > 0 && canAiRevise ? (
                  <button
                    className="btn btn-sm"
                    onClick={runAllAiRevisions}
                    disabled={
                      saving || aiLoadingCommentId !== null || isClientApproved
                    }
                  >
                    {aiLoadingCommentId === "all"
                      ? "AI is revising all..."
                      : "Use AI to make all revisions"}
                  </button>
                ) : null}
              </div>
              {openOnActive > 0 ? (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  {openOnActive} open item{openOnActive === 1 ? "" : "s"} on this
                  email
                </p>
              ) : null}
              {emailComments.length === 0 ? (
                <div className="empty">
                  No feedback on this email yet. Share the magic link.
                </div>
              ) : (
                <div className="comment-list">
                  {emailComments.map((c) => (
                    <div
                      key={c.id}
                      className={`comment-card ${c.resolved ? "resolved" : ""} ${
                        activePinId === c.id ? "active" : ""
                      }`}
                      onClick={() =>
                        (c.type === "inline" || isCopyQuote(c)) &&
                        setActivePinId(c.id)
                      }
                    >
                      <div className="comment-head">
                        <span>
                          {c.author_name}
                          {isCopyQuote(c)
                            ? ` · Highlight ${
                                quoteComments.findIndex((q) => q.id === c.id) +
                                1
                              }`
                            : c.type === "inline"
                            ? ` · Pin ${
                                inlinePins.findIndex((p) => p.id === c.id) + 1
                              }`
                            : " · General"}
                          {c.resolved ? " · Done" : ""}
                          <span className={`comment-channel-tag ${c.channel}`}>
                            {c.channel === "external" ? "External" : "Internal"}
                          </span>
                        </span>
                        <span>{formatAppDateTime(c.created_at)}</span>
                      </div>
                      {isCopyQuote(c) ? (
                        <blockquote className="comment-quote">
                          {c.quote_text}
                        </blockquote>
                      ) : null}
                      {c.type === "inline" || isCopyQuote(c) ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm cd-show-email"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActivePinId(c.id);
                            document.getElementById("campaign-preview")?.scrollIntoView({
                              behavior: "smooth",
                              block: "center",
                            });
                          }}
                        >
                          Show in email
                        </button>
                      ) : null}
                      {c.body ? (
                        <div className="comment-body">{c.body}</div>
                      ) : null}
                      {c.attachments && c.attachments.length > 0 ? (
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: 8,
                            marginTop: 8,
                          }}
                        >
                          {c.attachments.map((a) => (
                            <a
                              key={a.id}
                              href={`/api/attachments/${a.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              style={{ lineHeight: 0 }}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={`/api/attachments/${a.id}`}
                                alt="feedback attachment"
                                style={{
                                  width: 96,
                                  height: 96,
                                  objectFit: "cover",
                                  borderRadius: 8,
                                  border: "1px solid #e5e7eb",
                                }}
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
                                {r.is_admin ? " · Team" : " · Client"} ·{" "}
                                {formatAppDateTime(r.created_at)}
                              </div>
                              <div className="reply-body">{r.body}</div>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      <div
                        className="reply-form"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          value={replyDrafts[c.id] || ""}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [c.id]: e.target.value,
                            }))
                          }
                          placeholder="Reply to the client..."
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
                        {replyNoteId === c.id ? (
                          <span className="rv-reply-sent" role="status">Reply sent</span>
                        ) : null}
                      </div>

                      <div className="row" style={{ marginTop: 10 }}>
                         {!c.resolved && canAiRevise ? (
                           <button
                             className="btn btn-sm"
                             onClick={(e) => {
                               e.stopPropagation();
                               runAiRevision(c);
                             }}
                              disabled={
                                saving ||
                                aiLoadingCommentId === c.id ||
                                isClientApproved ||
                                aiLoadingCommentId === "all"
                              }
                           >
                             {aiLoadingCommentId === c.id
                                ? "AI is revising..."
                                : "Use AI to make revision"}
                           </button>
                         ) : null}
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleResolved(c);
                          }}
                        >
                          {c.resolved ? "Reopen" : "Mark done"}
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (!confirm("Delete this feedback?")) return;
                            const res = await fetch(
                              `/api/campaigns/${id}/comments`,
                              {
                                method: "DELETE",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ commentId: c.id }),
                              }
                            );
                            if (res.ok) {
                              if (activePinId === c.id) setActivePinId(null);
                              load(activeEmailId);
                            }
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}

        {tab === "html" ? (
          <form className="card card-pad stack" onSubmit={saveHtml}>
            <p className="muted" style={{ margin: 0 }}>
              Editing: <strong>{activeEmail.title}</strong>. Save creates a new
              version for this item only.
            </p>
            <div className="field">
              <label htmlFor="emailTitle">Title</label>
              <input
                id="emailTitle"
                value={emailTitleDraft}
                onChange={(e) => setEmailTitleDraft(e.target.value)}
                placeholder="Email 2 subject / label"
              />
            </div>
            <div className="field">
              <label htmlFor="versionNote">What changed?</label>
              <input
                id="versionNote"
                value={versionNote}
                onChange={(e) => setVersionNote(e.target.value)}
                placeholder="Fixed headline and CTA color"
              />
            </div>
            {(activeEmail.body_format ?? "html") === "markdown" ? (
              <div className="field">
                <label htmlFor="html">Article</label>
                <MarkdownEditor
                  id="html"
                  value={htmlDraft}
                  onChange={setHtmlDraft}
                  minHeight={320}
                  required
                />
              </div>
            ) : (
              <>
            <div className="field">
              <label htmlFor="html">Version A HTML</label>
              <textarea
                id="html"
                value={htmlDraft}
                onChange={(e) => setHtmlDraft(e.target.value)}
                style={{ minHeight: 280, fontFamily: "var(--mono)", fontSize: 12 }}
                required
              />
              <label className="btn btn-secondary btn-sm" style={{ width: "fit-content", marginTop: 8 }}>
                Upload Version A .html
                <input
                  type="file"
                  accept=".html,text/html"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => setHtmlDraft(String(reader.result || ""));
                    reader.readAsText(file);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <div className="field">
              <label htmlFor="htmlB">Version B HTML (A/B test)</label>
              <textarea
                id="htmlB"
                value={htmlDraftB}
                onChange={(e) => setHtmlDraftB(e.target.value)}
                placeholder="Paste or upload a second HTML version to A/B test this email"
                style={{ minHeight: 280, fontFamily: "var(--mono)", fontSize: 12 }}
              />
              <label className="btn btn-secondary btn-sm" style={{ width: "fit-content", marginTop: 8 }}>
                Upload Version B .html
                <input
                  type="file"
                  accept=".html,text/html"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => setHtmlDraftB(String(reader.result || ""));
                    reader.readAsText(file);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <div className="field">
              <label htmlFor="abHypothesis">A/B test hypothesis</label>
              <textarea
                id="abHypothesis"
                value={abHypothesisDraft}
                onChange={(e) => setAbHypothesisDraft(e.target.value)}
                placeholder="What are we testing, and what do we expect to happen?"
                style={{ minHeight: 72 }}
              />
              <p className="muted" style={{ marginTop: 6, fontSize: 12 }}>
                Required when Version B is filled in. Reviewers see this on the
                preview and in Basecamp approval notes.
              </p>
            </div>
              </>
            )}
            <div className="row">
              <button className="btn" type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save revision"}
              </button>
              <button
                className="btn btn-secondary"
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (
                    htmlDraft !== activeEmail.html_content ||
                    htmlDraftB !== (activeEmail.html_content_b || "") ||
                    abHypothesisDraft !== (activeEmail.ab_hypothesis || "") ||
                    abSplitDraft !== abSplitPct(activeEmail) ||
                    abMetricDraft !== abWinningMetric(activeEmail)
                  ) {
                    setSaving(true);
                    setError("");
                    const saveRes = await fetch(`/api/campaigns/${id}/emails`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        emailId: activeEmail.id,
                        title: emailTitleDraft,
                        htmlContent: htmlDraft,
                        htmlContentB: htmlDraftB,
                        abHypothesis: abHypothesisDraft,
                        abSplitPct: abSplitDraft,
                        abWinningMetric: abMetricDraft,
                        versionNote: versionNote || "Manual revision",
                      }),
                    });
                    setSaving(false);
                    if (!saveRes.ok) {
                      const data = await saveRes.json().catch(() => ({}));
                      setError(data.error || "Could not save HTML.");
                      return;
                    }
                    setVersionNote("");
                  }
                  await markRevisionDone();
                  setTab("feedback");
                }}
              >
                Save and mark revision done
              </button>
              {emails.length > 1 ? (
                <button
                  className="btn btn-danger btn-sm"
                  type="button"
                  onClick={removeActiveEmail}
                >
                  Remove this email
                </button>
              ) : null}
            </div>
          </form>
        ) : null}

        {tab === "versions" ? (
          <div className="card card-pad stack">
            {visibleVersions.length === 0 ? (
              <div className="empty">
                {activeIsAb
                  ? `No Version ${previewVariant === "b" ? "B" : "A"} history yet.`
                  : "No versions yet."}
              </div>
            ) : (
              visibleVersions.map((v) => {
                const emailForVersion = emails.find((e) => e.id === v.email_id);
                return (
                  <div key={v.id} className="comment-card">
                    <div className="comment-head">
                      <span>
                        {emailForVersion ? emailForVersion.title + " — " : ""}
                        {v.note || "Update"}
                      </span>
                      <span>{formatAppDateTime(v.created_at)}</span>
                    </div>
                    {v.html_content && (emailForVersion || (!v.email_id && emails.length===1)) && <details>
                      <summary style={{cursor:"pointer"}}>Compare with current version</summary>
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
                      {[v.html_content, (v.variant==="b"?(emailForVersion||emails[0]).html_content_b:(emailForVersion||emails[0]).html_content)||""].map((html,i)=>
                        <div key={i} style={{minWidth:0}}><strong>{i?"Current":"Saved"}</strong>
                        <iframe title={i?"Current version":"Saved version"} sandbox="" referrerPolicy="no-referrer" style={{width:"100%",height:520,background:"white",border:0}} srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:;">`+html}/></div>)}
                      </div>
                    </details>}
                  </div>
                );
              })
            )}
          </div>
        ) : null}
          </div>
          <aside className="cd-pkg-review">
        {isApproved ? (
          <div className="card card-pad approve-card is-approved">
            <strong>
              {internallyApproved
                ? "This package is approved internally."
                : "This package is approved."}
            </strong>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
              {campaign.approved_by
                ? internallyApproved
                  ? `Approved internally by ${campaign.approved_by}. `
                  : `Approved by ${campaign.approved_by}. `
                : ""}
              {internallyApproved
                ? "Client review is still open. Pick Approved after the client signs off, or change the status dropdown to reopen internal work."
                : "Feedback is closed. Change the status dropdown if you need to reopen it."}
            </p>
          </div>
        ) : canMarkRevisionDone ? (
          <div className="card next-steps-bar">
            <div className="next-steps-copy">
              <strong>Next step</strong>
              <span className="muted">
                {handingBackToAccountManager
                  ? "Mark these done to send the campaign back as Revisions made."
                  : "Resolve open feedback and send it back for review."}
              </span>
            </div>
            <div className="row next-steps-actions">
              <button
                className="btn"
                onClick={markRevisionDone}
                disabled={saving}
                title={
                  handingBackToAccountManager
                    ? "Marks all open feedback resolved and sets status to Revisions made."
                    : `Marks all open feedback resolved and sets status to ${operatorStatusLabel("in_review")} so the client can check the update.`
                }
              >
                {saving ? "Saving..." : "Mark revision done"}
              </button>
            </div>
          </div>
        ) : null}

        <div className="card review-links-card">
          <div className="review-links-head">
            <h2 className="h2">Send for review</h2>
            <p className="muted">
              Copy a link, or send it through Basecamp.
            </p>
          </div>

          <div className="review-link-grid">
            <div className="review-link-row">
              <div className="review-link-top">
                <span className="review-link-label">
                  Internal <span className="muted">· boss / team</span>
                </span>
                <button className="btn btn-secondary btn-sm" onClick={copyLink}>
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="copy-box">
                <code>{campaign.review_url}</code>
              </div>
            </div>

            <div className="review-link-row">
              <div className="review-link-top">
                <span className="review-link-label">
                  External <span className="muted">· client</span>
                </span>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={copyExternalLink}
                  disabled={Boolean(clientBlock)}
                >
                  {copiedExternal ? "Copied" : "Copy"}
                </button>
              </div>
              {clientBlock ? (
                <p className="ab-block-note" role="status">
                  {clientBlock}
                </p>
              ) : (
                <div className="copy-box">
                  <code>{campaign.external_review_url}</code>
                </div>
              )}
            </div>
          </div>

          <div className="cd-pkg-flows">
          <div className={`bc-panel ${internalSendOpen ? "is-open" : "is-collapsed"}`}>
            <div className="bc-head">
              <div className="bc-head-copy">
                <button
                  type="button"
                  className="bc-toggle"
                  aria-expanded={internalSendOpen}
                  onClick={() => setInternalSendOpen((v) => !v)}
                >
                  <span className="review-link-label">
                    Internal review{" "}
                    <span className="muted">· account manager</span>
                  </span>
                  <span className="bc-toggle-chevron" aria-hidden="true">
                    {internalSendOpen ? "▾" : "▸"}
                  </span>
                </button>
                {internalReview ? (
                  <span
                    className={`bc-state ${
                      internalReview.ready ? "is-ready" : "is-blocked"
                    }`}
                  >
                    {internalReview.ready
                      ? internalReview.todoUrl || internalReview.deskTodoId
                        ? "Sent"
                        : "Ready to send"
                      : "Setup needed"}
                  </span>
                ) : (
                  <span className="bc-state">Checking...</span>
                )}
              </div>
              <div className="bc-head-actions">
                {internalReview?.todoUrl ? (
                  <a
                    className="btn btn-secondary btn-sm"
                    href={internalReview.todoUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open to-do
                  </a>
                ) : null}
                {internalReview?.todoUrl || internalReview?.deskTodoId ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={sendInternalFollowup}
                    disabled={sendingInternalFollowup || !internalReview.todoId}
                  >
                    {sendingInternalFollowup
                      ? "Sending…"
                      : internalReview.assigneeName
                        ? `Follow-up with ${internalReview.assigneeName.split(" ")[0]}`
                        : "Follow-up with reviewer"}
                  </button>
                ) : null}
                <button
                  className={`btn btn-sm ${
                    internalReview?.todoUrl || internalReview?.deskTodoId
                      ? "btn-secondary"
                      : ""
                  }`}
                  onClick={() => {
                    setInternalSendOpen(true);
                    void sendInternalReview();
                  }}
                  disabled={
                    !internalReview?.ready ||
                    sendingInternalReview ||
                    !internalReviewerId
                  }
                >
                  {sendingInternalReview
                    ? "Sending..."
                    : internalReview?.todoUrl || internalReview?.deskTodoId
                      ? "Resend for internal review"
                      : "Send campaign for internal review"}
                </button>
              </div>
            </div>
            {internalSendOpen ? (
            <>
            <div className="bc-form">
              {!internalReview?.people.length || !internalReview.accountManager ? (
                <div className="field">
                  <label htmlFor="account-manager-choice">Who runs this account</label>
                  <div className="bc-form-row" style={{ alignItems: "end" }}>
                    <select
                      id="account-manager-choice"
                      value={managerChoice}
                      onChange={(e) => setManagerChoice(e.target.value)}
                      disabled={savingManager}
                    >
                      <option value="">Choose Kyle, Cassidy, or Luis</option>
                      {(internalReview?.managerChoices || [
                        { value: "Kyle", label: "Kyle" },
                        { value: "Cassidy", label: "Cassidy" },
                        { value: "Luis", label: "Luis" },
                      ]).map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!managerChoice || savingManager}
                      onClick={() => void saveAccountManager()}
                    >
                      {savingManager ? "Adding…" : "Add to this account"}
                    </button>
                  </div>
                  <span className="field-hint">
                    Saves them on the account and adds them to the Basecamp project, so this review can be assigned to them.
                  </span>
                </div>
              ) : null}
              <div className="bc-form-row">
                <div className="field">
                  <label htmlFor="internal-reviewer">Account manager</label>
                  <select
                    id="internal-reviewer"
                    value={internalReviewerId}
                    onChange={(e) =>
                      setInternalReviewerId(
                        e.target.value ? Number(e.target.value) : ""
                      )
                    }
                    disabled={!internalReview?.people.length}
                  >
                    <option value="">
                      {internalReview?.people.length
                        ? "Pick who should review..."
                        : internalReview?.peopleReason ||
                          "No project roster available"}
                    </option>
                    {(internalReview?.people || []).map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                        {internalReview?.accountManager &&
                        person.id === internalReview.defaultReviewerId
                          ? " · account manager"
                          : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="internal-review-due">Due date</label>
                  <input
                    id="internal-review-due"
                    type="date"
                    value={internalReviewDueOn}
                    onChange={(e) => setInternalReviewDueOn(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <div className="bc-label-row">
                  <label htmlFor="internal-review-message">To-do note</label>
                  {internalReview?.message &&
                  withoutInternalReviewGreeting(internalReviewMessage) !==
                    withoutInternalReviewGreeting(internalReview.message) ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        const name =
                          internalReview.people.find(
                            (person) => person.id === internalReviewerId
                          )?.name || "";
                        setInternalReviewMessage(
                          withInternalReviewGreeting(internalReview.message, name)
                        );
                      }}
                    >
                      Restore template
                    </button>
                  ) : null}
                </div>
                <textarea
                  id="internal-review-message"
                  className="bc-message"
                  value={internalReviewMessage}
                  onChange={(e) => setInternalReviewMessage(e.target.value)}
                  rows={5}
                  disabled={sendingInternalReview}
                />
                <span className="field-hint">
                  Starts from the usual template. Add a note, change a line, or
                  leave it as-is. This is what goes on the Basecamp to-do.
                </span>
              </div>
              <p className="field-hint" style={{ margin: 0 }}>
                {internalReview?.deskTodoId || internalReview?.todoUrl
                  ? [
                      internalReview.assigneeName
                        ? `Assigned to ${internalReview.assigneeName}`
                        : "Internal review to-do sent",
                      internalReview.dueDate
                        ? `due ${internalReview.dueDate}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") +
                    ". Follow-up comments on that Basecamp to-do. Does not mark the campaign client-approved."
                  : "Creates a Basecamp to-do assigned to them with the internal review link and this due date. Does not mark the campaign client-approved."}
              </p>
            </div>
            {internalReview && !internalReview.ready ? (
              <div className="bc-facts">
                <p className="bc-fact">
                  {internalReview.missing.includes("Basecamp connection")
                    ? "Basecamp isn't connected. Connect it before sending for internal review."
                    : internalReview.missing.length
                      ? `Setup needed: ${internalReview.missing.join(", ")}.`
                      : internalReview.peopleReason ||
                        "Pick an account manager once the project roster loads."}
                </p>
              </div>
            ) : null}
            </>
            ) : null}
          </div>

          <div className={`bc-panel ${clientSendOpen ? "is-open" : "is-collapsed"}`}>
            <div className="bc-head">
              <div className="bc-head-copy">
                <button
                  type="button"
                  className="bc-toggle"
                  aria-expanded={clientSendOpen}
                  onClick={() => setClientSendOpen((v) => !v)}
                >
                  <span className="review-link-label">
                    Client approval{" "}
                    <span className="muted">· Basecamp + email</span>
                  </span>
                  <span className="bc-toggle-chevron" aria-hidden="true">
                    {clientSendOpen ? "▾" : "▸"}
                  </span>
                </button>
                {basecampApproval ? (
                  <span
                    className={`bc-state ${
                      basecampApproval.ready ? "is-ready" : "is-blocked"
                    }`}
                  >
                    {basecampApproval.ready
                      ? basecampApproval.cardUrl
                        ? "Sent"
                        : "Ready to send"
                      : "Setup needed"}
                  </span>
                ) : (
                  <span className="bc-state">Checking...</span>
                )}
              </div>
              <div className="bc-head-actions">
                {confirmingBasecampApproval && !sendingBasecampApproval ? (
                  <>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => setConfirmingBasecampApproval(false)}
                    >
                      Cancel
                    </button>
                    <button className="btn btn-sm" onClick={sendBasecampApproval}>
                      {basecampApproval?.cardUrl
                        ? "Yes, resend it"
                        : "Yes, send it"}
                    </button>
                  </>
                ) : (
                  <>
                    {basecampApproval?.cardUrl ? (
                      <a
                        className="btn btn-secondary btn-sm"
                        href={basecampApproval.cardUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open card
                      </a>
                    ) : null}
                    {basecampApproval?.cardUrl && status==="in_review" && <Reminder key={id+basecampApproval.followupCount} id={id}/>}
                    {basecampApproval?.cardUrl ? (
                      <FollowUpButton
                        campaignId={id}
                        className="btn btn-secondary btn-sm"
                        followupCount={basecampApproval.followupCount || 0}
                        onDone={(recipient, nextCount, email) => {
                          let emailNote = "";
                          if (email?.ok && email.to) {
                            emailNote = ` Emailed ${email.to}.`;
                          } else if (email?.skipped === "no contact email") {
                            emailNote =
                              " No email sent — add a contact email on the client.";
                          } else if (email && !email.ok) {
                            emailNote = email.error
                              ? ` Basecamp posted, but email failed: ${email.error}`
                              : " Basecamp posted, but the email did not send.";
                          }
                          setMessage(
                            `Follow-up posted${recipient ? ` to ${recipient}` : ""} on the Basecamp card.` +
                              emailNote
                          );
                          setBasecampApproval((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  followupCount:
                                    typeof nextCount === "number"
                                      ? nextCount
                                      : (prev.followupCount || 0) + 1,
                                  followupLastAt: new Date().toISOString(),
                                }
                              : prev
                          );
                          void loadBasecampApproval();
                        }}
                        onError={(err) => setError(err)}
                      />
                    ) : null}
                    <button
                      className={`btn btn-sm ${
                        basecampApproval?.cardUrl ? "btn-secondary" : ""
                      }`}
                      onClick={() => {
                        setClientSendOpen(true);
                        setConfirmingBasecampApproval(true);
                      }}
                      disabled={
                        !basecampApproval?.ready ||
                        sendingBasecampApproval ||
                        Boolean(clientBlock)
                      }
                    >
                      {sendingBasecampApproval
                        ? "Sending..."
                        : basecampApproval?.cardUrl
                          ? basecampApproval.alreadySent
                            ? "Resend approval"
                            : "Send updated approval"
                          : "Send approval"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {clientSendOpen ? (
            <>
            {basecampApproval?.ready && !sendingBasecampApproval ? (
              <div className="bc-form">
                <div className="bc-form-row">
                  <div className="field">
                    <label htmlFor="bc-recipient">Send to</label>
                    <select
                      id="bc-recipient"
                      value={approvalRecipientId}
                      onChange={(e) =>
                        setApprovalRecipientId(
                          e.target.value ? Number(e.target.value) : ""
                        )
                      }
                      disabled={!basecampApproval.people.length}
                    >
                      <option value="">
                        {basecampApproval.people.length
                          ? "Pick a person..."
                          : "No one available"}
                      </option>
                      {basecampApproval.people.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name}
                          {person.isClient ? "" : " (our team)"}
                          {person.mentionable ? "" : " (cannot be mentioned)"}
                        </option>
                      ))}
                    </select>
                    {basecampApproval.peopleReason ? (
                      <span className="field-hint">{basecampApproval.peopleReason}</span>
                    ) : null}
                  </div>
                  <div className="field">
                    <label htmlFor="bc-due">Due date</label>
                    <input
                      id="bc-due"
                      type="date"
                      value={approvalDueOn}
                      onChange={(e) => setApprovalDueOn(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <div className="bc-label-row">
                    <label htmlFor="bc-message">Approval message</label>
                    {basecampApproval.message &&
                    withoutApprovalGreeting(approvalMessage) !==
                      withoutApprovalGreeting(basecampApproval.message) ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          const name =
                            basecampApproval.people.find(
                              (person) => person.id === approvalRecipientId
                            )?.name || "";
                          setApprovalMessage(
                            withApprovalGreeting(
                              basecampApproval.message,
                              name
                            )
                          );
                        }}
                      >
                        Restore template
                      </button>
                    ) : null}
                  </div>
                  <textarea
                    id="bc-message"
                    className="bc-message"
                    value={approvalMessage}
                    onChange={(e) => setApprovalMessage(e.target.value)}
                    rows={6}
                  />
                  <span className="field-hint">
                    Starts from the usual template. Add a note, change a line, or
                    leave it as-is.
                  </span>
                </div>

                {basecampApproval.people.length > 1 ? (
                  <details className="bc-assign">
                    <summary>
                      Also assign
                      {approvalAssigneeIds.length
                        ? ` (${approvalAssigneeIds.length})`
                        : ""}
                    </summary>
                    <div className="bc-assign-list">
                      {basecampApproval.people
                        .filter((person) => person.id !== approvalRecipientId)
                        .map((person) => (
                          <label key={person.id} className="bc-assign-item">
                            <input
                              type="checkbox"
                              checked={approvalAssigneeIds.includes(person.id)}
                              onChange={(e) =>
                                setApprovalAssigneeIds((current) =>
                                  e.target.checked
                                    ? [...current, person.id]
                                    : current.filter((pid) => pid !== person.id)
                                )
                              }
                            />
                            <span>
                              {person.name}
                              {person.isClient ? "" : " (our team)"}
                            </span>
                          </label>
                        ))}
                    </div>
                  </details>
                ) : null}
              </div>
            ) : null}

            {confirmingBasecampApproval && !sendingBasecampApproval ? (
              <p className="bc-confirm">
                {basecampApproval?.cardUrl ? "Resend" : "Send"} this approval
                {approvalRecipientName ? ` to ${approvalRecipientName}` : ""}
                {approvalAssigneeIds.length
                  ? `, assign ${approvalAssigneeIds.length} more`
                  : ""}
                {approvalDueOn ? `, due ${approvalDueOn}` : ""}
                {(() => {
                  const rosterEmail =
                    basecampApproval?.people.find(
                      (person) => person.id === approvalRecipientId
                    )?.email || "";
                  const to =
                    usableEmail(basecampApproval?.contactEmail) ||
                    usableEmail(rosterEmail) ||
                    usableEmail(basecampApproval?.emailTo);
                  return to ? ` and email ${to}` : "";
                })()}
                , and move its Deliverables card to Needs Approval?
              </p>
            ) : null}

            {basecampApproval ? (
              <div className="bc-facts">
                <p className="bc-fact">
                  {basecampApproval.ready
                    ? (() => {
                        const rosterEmail =
                          basecampApproval.people.find(
                            (person) => person.id === approvalRecipientId
                          )?.email || "";
                        const to =
                          usableEmail(basecampApproval.contactEmail) ||
                          usableEmail(rosterEmail) ||
                          usableEmail(basecampApproval.emailTo);
                        return to
                          ? `Posts the Deliverables card to Needs Approval and emails ${to} (you’re CC’d).`
                          : `Posts the Deliverables card to Needs Approval. Add a contact email on the client to also email the ask.`;
                      })()
                    : basecampApproval.missing.includes("Basecamp project")
                      ? `No Basecamp project on ${
                          basecampApproval.clientName || "this client"
                        } yet. Even if you have sent approvals for them before, this campaign’s account record needs the Growth OS project linked.`
                      : `Setup needed: ${basecampApproval.missing.join(", ")}.`}
                </p>
                {basecampApproval.lastSentAt ? (
                  <p className="bc-fact">
                    Last sent{" "}
                    {formatAppDateTime(basecampApproval.lastSentAt)}.
                  </p>
                ) : null}
                {basecampApproval.followupCount > 0 ? (
                  <p className="bc-fact am-followup-status">
                    Followed up {basecampApproval.followupCount}×
                    {basecampApproval.followupLastAt
                      ? ` · last ${formatAppDateTime(basecampApproval.followupLastAt)}`
                      : ""}
                  </p>
                ) : basecampApproval.cardUrl ? (
                  <p className="bc-fact">No follow-ups sent yet.</p>
                ) : null}
                {!basecampApproval.ready &&
                basecampApproval.missing.includes("Basecamp project") ? (
                  <div className="bc-fact-actions">
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => void matchBasecampProject()}
                      disabled={matchingBasecamp}
                    >
                      {matchingBasecamp
                        ? "Matching..."
                        : "Match Basecamp project"}
                    </button>
                    {basecampApproval.clientId ? (
                      <Link className="btn btn-secondary btn-sm" href="/admin/production">
                        Open production clients
                      </Link>
                    ) : null}
                  </div>
                ) : null}
                {basecampApproval.cardUrl ? (
                  <p className="bc-fact">
                    <a
                      href={basecampApproval.cardUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open Basecamp Deliverables card
                    </a>
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="bc-facts">
                <p className="bc-fact">Checking Basecamp setup...</p>
              </div>
            )}
            </>
            ) : null}
          </div>
          </div>
        </div>

          </aside>
        </div>

      </main>
      {schedulePromptOpen ? (
        <div
          className="modal-backdrop"
          onClick={() => setSchedulePromptOpen(false)}
        >
          <div
            className="modal card card-pad stack"
            role="dialog"
            aria-modal="true"
            aria-labelledby="schedule-send-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h2 id="schedule-send-title" className="h2">
                When does this send?
              </h2>
              <p className="muted" style={{ marginTop: 6 }}>
                {scheduleEmailRows.length > 1
                  ? "Pacific time, per email. The package stays Scheduled until the last one has sent."
                  : "Pacific time. After this moment the campaign is marked Sent automatically."}
              </p>
            </div>
            {scheduleEmailRows.length > 0 ? (
              <div className="row" style={{ justifyContent: "flex-start", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void fillFromGhl()}
                  disabled={saving || ghlChecking}
                >
                  {ghlChecking ? "Checking GoHighLevel..." : "Check GoHighLevel"}
                </button>
              </div>
            ) : null}
            {ghlHint ? (
              <p className="field-hint" style={{ margin: 0 }}>
                {ghlHint}
              </p>
            ) : null}
            {scheduleFromCalendar && scheduleEmailRows.length <= 1 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                This matches
                {scheduleCalendarTitle ? (
                  <>
                    {" "}
                    <strong>{scheduleCalendarTitle}</strong>
                  </>
                ) : (
                  " a send"
                )}{" "}
                already on the calendar
                {scheduleDate
                  ? ` for ${fmtYmd(scheduleDate)}${
                      scheduleTime ? ` at ${formatTimeLabel(scheduleTime)}` : ""
                    }`
                  : ""}
                . Keep that time or change it.
              </p>
            ) : null}
            {scheduleEmailRows.length > 1 ? (
              <div className="stack" style={{ gap: 14 }}>
                {scheduleEmailRows.map((row) => (
                  <div key={row.id} className="stack" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{row.title}</strong>
                    {row.ghlName ? (
                      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                        Matched GoHighLevel: {row.ghlName}
                      </p>
                    ) : null}
                    <div className="rev-form-grid">
                      <div className="field">
                        <label htmlFor={`campaign-send-date-${row.id}`}>
                          Send date
                        </label>
                        <input
                          id={`campaign-send-date-${row.id}`}
                          type="date"
                          value={row.sendDate}
                          onChange={(e) =>
                            setScheduleEmailRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, sendDate: e.target.value }
                                  : item
                              )
                            )
                          }
                          required
                        />
                      </div>
                      <div className="field">
                        <label htmlFor={`campaign-send-time-${row.id}`}>
                          Send time
                        </label>
                        <input
                          id={`campaign-send-time-${row.id}`}
                          type="time"
                          value={row.sendTime}
                          onChange={(e) =>
                            setScheduleEmailRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, sendTime: e.target.value }
                                  : item
                              )
                            )
                          }
                          required
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rev-form-grid">
                <div className="field">
                  <label htmlFor="campaign-send-date">Send date</label>
                  <input
                    id="campaign-send-date"
                    type="date"
                    value={scheduleDate}
                    onChange={(e) => setScheduleDate(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="campaign-send-time">Send time</label>
                  <input
                    id="campaign-send-time"
                    type="time"
                    value={scheduleTime}
                    onChange={(e) => setScheduleTime(e.target.value)}
                    required
                  />
                </div>
              </div>
            )}
            {(scheduleEmailRows.length > 1
              ? scheduleEmailRows.every(
                  (row) =>
                    row.sendDate &&
                    row.sendTime &&
                    scheduleIsPast(row.sendDate, row.sendTime)
                )
              : scheduleDate &&
                scheduleTime &&
                scheduleIsPast(scheduleDate, scheduleTime)) ? (
              <p className="field-hint" style={{ margin: 0 }}>
                {scheduleEmailRows.length > 1
                  ? "Every send time has already passed, so this will be marked Sent now."
                  : "That time has already passed, so this will be marked Sent now."}
              </p>
            ) : null}
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSchedulePromptOpen(false)}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void confirmSchedule()}
                disabled={
                  saving ||
                  (scheduleEmailRows.length > 1
                    ? scheduleEmailRows.some((row) => !row.sendDate || !row.sendTime)
                    : !scheduleDate || !scheduleTime)
                }
              >
                {saving ? "Saving..." : "Schedule"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
