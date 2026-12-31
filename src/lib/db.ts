import { grantKristineCampaignEditing } from "./campaign-editor-access-migration";
import Database from "better-sqlite3";
import { nanoid } from "nanoid";
import fs from "fs";
import path from "path";
import type { AssetKind, AssetType, BodyFormat } from "./asset-kinds";
import { ADMIN_PEOPLE } from "./admin-people";
import { KNOWN_FORECAST_SYNC_EMAILS } from "./forecast-sync-mailboxes";
import { PEOPLE, OWNER_SLUG } from "./people";
import {
  SNAPSHOT_DEPARTMENT_SEED,
  SNAPSHOT_DEPARTMENT_SEED_KEY,
} from "./snapshot-department-seed";
import {
  backfillDeliverableMetStamps,
  backfillSnapshotSentForApproval,
} from "./deliverable-met";
import { inferDeliverableCadenceLabel, isExplicitlyRecurring } from "./snapshot-kind";
import { addWeeks, mondayOf } from "./week";
import { ensureBotActivitySchema } from "./bot-activity-schema";
import { ensureHubWorkSchema } from "./hub-work-schema";
import { ensureWebsiteOpsSchema } from "./website-ops-schema";
import {
  ensureWhiteboardColumns,
  ensureWhiteboardSharingSchema,
} from "./whiteboard-migrate";
import {
  accountManagerSlugFromOwner,
  accountManagerSlugFromReviewerName,
  isCampaignAccountManagerSlug,
  withRevisionAuthor,
} from "./campaign-review-queue";

export type { AssetKind, BodyFormat } from "./asset-kinds";

export type UserRole = "owner" | "admin" | "forecast";

export interface BasecampConnection {
  person: string;
  bc_person_id: number;
  bc_name: string;
  bc_email: string;
  // Ciphertext. Use the helpers in ./basecamp-identity, never these directly.
  access_token: string;
  refresh_token: string;
  expires_at: number;
  connected_at: string;
  last_error: string | null;
}

export interface GoogleConnection {
  person: string;
  google_email: string;
  google_name: string;
  // Ciphertext. Use the helpers in ./google-identity, never these directly.
  access_token: string;
  refresh_token: string;
  expires_at: number;
  connected_at: string;
  last_error: string | null;
  last_pulled_at: string;
}

export interface User {
  slug: string;
  label: string;
  email: string | null;
  role: UserRole;
  password_hash: string | null;
  active: number;
  invite_token: string | null;
  invite_expires_at: string | null;
  password_set_at: string | null;
  last_login_at: string | null;
  // Ciphertext. Use the helpers in ./users, never this directly.
  totp_secret: string | null;
  totp_pending_secret: string | null;
  totp_confirmed_at: string | null;
  totp_last_counter: number;
  // JSON array of sha256 hashes.
  totp_backup_codes: string;
  setup_completed_at: string | null;
  // 1 = notify, 0 = don't, null = role default (owner off, everyone else on).
  notify_internal_reviews: number | null;
  created_at: string;
  updated_at: string;
}

/* One row of the access matrix the owner edits on /admin/access. */
export interface UserAccessRow {
  person: string;
  capability: string;
  allowed: number;
  updated_at: string;
  updated_by: string;
}

export interface UserForecastAccessRow {
  person: string;
  subject: string;
  updated_at: string;
  updated_by: string;
}

/** Which review-package kinds a person may open from Campaigns. */
export interface UserCampaignKindRow {
  person: string;
  // 'all' | 'blog' | 'interactive'
  kind: string;
  updated_at: string;
  updated_by: string;
}

export type CampaignStatus =
  | "draft"
  | "internal_review"
  | "needs_revisions_internal"
  | "revisions_made"
  | "in_review"
  | "needs_changes"
  | "approved"
  | "scheduled"
  | "sent"
  | "live";

export type SocialBatchStatus = "draft" | "in_qa" | "needs_revisions" | "approved";

export interface SocialBatch {
  id: string;
  title: string;
  client_name: string;
  client_id: string | null;
  sprout_url: string;
  notes: string;
  status: SocialBatchStatus;
  created_by: string;
  qa_assignee: string;
  qa_by: string | null;
  qa_at: string | null;
  qa_todo_id: string | null;
  qa_todo_url: string | null;
  qa_project_id: string | null;
  approved_at: string | null;
  approved_by: string | null;
  approved_by_slug: string | null;
  signoff_step_id: string | null;
  issue_tag: string;
  issue_note: string;
  review_token: string;
  qa_assignee_slug: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export type SocialQaReviewDecision = "approved" | "rejected";

export interface SocialQaReview {
  id: string;
  batch_id: string;
  decision: SocialQaReviewDecision;
  author_slug: string;
  author_name: string;
  feedback: string;
  checklist_json: string;
  bc_comment_url: string | null;
  created_at: string;
}

export interface SocialPost {
  id: string;
  batch_id: string;
  title: string;
  channel: string;
  go_live_on: string | null;
  created_by: string;
  qa_by: string | null;
  qa_at: string | null;
  signed_off_by: string | null;
  signed_off_at: string | null;
  issue_tag: string;
  issue_note: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type CommentType = "general" | "inline";
export type ReviewChannel = "internal" | "external";
// The kind of asset in a review package. See asset-kinds.ts for the full set
// (email, interactive form/quiz, blog post, copy deck, website mock-up).
// EmailKind is kept as a legacy alias for AssetKind.
export type EmailKind = AssetKind;

export interface Campaign {
  id: string;
  title: string;
  client_name: string;
  // Soft link to rev_clients — backfilled by name match, set directly by the
  // client picker going forward. client_name stays the display fallback.
  client_id: string | null;
  description: string;
  audience: string;
  html_content: string;
  status: CampaignStatus;
  magic_token: string;
  external_token: string;
  star_rating: number | null;
  approved_at: string | null;
  // Full name the client typed to confirm approval, or the internal actor's
  // label when an admin approved on the dashboard. Kept as a paper trail.
  approved_by: string | null;
  // 'client' | 'internal' | null. Distinguishes a client's own typed
  // approval from an agency team member approving on the admin dashboard,
  // so the two never look the same in the paper trail.
  approved_channel: string | null;
  archived_at: string | null;
  basecamp_card_id: string | null;
  basecamp_card_url: string | null;
  // Internal-review Basecamp to-do (assigned to the AM). Separate from the
  // client-approval Deliverables card in basecamp_card_*.
  internal_review_todo_id: string | null;
  internal_review_todo_url: string | null;
  // Team slug the internal-review to-do was assigned to. Empty when unset.
  // Status itself is free text (no CHECK), so "revisions_made" needs no
  // constraint migration — only this assignee column is added for existing DBs.
  internal_review_assignee: string;
  // Account-manager slugs who left internal revisions, comma-separated.
  // Kept after the status moves on so they can still find the campaign.
  internal_revision_authors: string;
  // Account-manager slugs who marked this Approved Internally. Kept after
  // the status moves on, including a later client approval, which overwrites
  // approved_by. Empty when no account manager has approved it internally.
  internal_approved_by: string;
  internal_approved_at: string | null;
  // When the AM to-do was last sent. Age for internal follow-up nudges.
  internal_review_sent_at: string | null;
  basecamp_approval_revision: string | null;
  basecamp_approval_sent_at: string | null;
  // Last time we pinged Michael that this approval still needs a follow-up.
  approval_nudge_last_at: string | null;
  // YYYY-MM-DD last sent to the Deliverables card, or null when none was set.
  basecamp_due_on: string | null;
  // When to post Michael's thank-you comment on the approval card after a
  // client approval. Cleared if the approval is undone before it sends.
  approval_thank_you_due_at: string | null;
  approval_thank_you_sent_at: string | null;
  // How many times we've posted a client follow-up on the approval card.
  basecamp_followup_count: number;
  basecamp_followup_last_at: string | null;
  // "automation" review packages render as a trigger → wait → email map.
  presentation: "package" | "automation";
  trigger_label: string;
  trigger_kind: string;
  // Optional opt-in form attached to the automation trigger: paste HTML or
  // upload a screenshot so the team and client can see what people fill out.
  // format is "" | "html" | "image".
  trigger_form_format: string;
  trigger_form_html: string;
  trigger_form_media_url: string | null;
  /** 1 when this row was logged from the board for work done outside Campaign Desk. */
  logged_off_app: number;
  /**
   * YYYY-MM this campaign counts for. The deliverables board treats null as
   * the UTC month of created_at. The Campaigns Clients view reads the same
   * column as "Counts for month" and, when it is null, uses the scheduled
   * send month, then the due date, then the created month. Null rows are not
   * rewritten. That view counts each email in the package, not the row.
   */
  board_period: string | null;
  // When status is scheduled, the Pacific send instant (UTC ISO). Cron flips
  // scheduled → sent once this has passed. Kept after send as the paper trail.
  scheduled_send_at: string | null;
  // Calendar scheduled_sends row used for this send, if we found/updated one.
  scheduled_send_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignEmail {
  id: string;
  campaign_id: string;
  title: string;
  // For html/markdown assets this is the source content. For image/figma
  // mock-ups it is an optional caption (the artwork lives in media_url).
  html_content: string;
  kind: EmailKind;
  // How html_content / media_url should be interpreted when rendering.
  body_format: BodyFormat;
  // Hosted image URL (image mock-up) or Figma link (figma mock-up).
  media_url: string | null;
  purpose: string;
  sort_order: number;
  approved_at: string | null;
  approved_by: string | null;
  approved_channel: string | null;
  chosen_subject_id: string | null;
  // Wait after the previous step (or after the trigger for the first email).
  // Only meaningful when the parent campaign is an automation.
  delay_ms: number;
  html_content_b: string;
  ab_hypothesis: string;
  // Null until someone sets it. The editor shows 50 as the starting split.
  ab_split_pct: number | null;
  // clicks or opens. Clicks is the default winner.
  ab_winning_metric: string;
  // Pacific send instant as UTC ISO. Packages with more than one email
  // schedule each item, not the whole campaign as a single blast.
  scheduled_send_at: string | null;
  ghl_schedule_id: string | null;
  created_at: string;
  updated_at: string;
}

export type FlowStepType = "wait" | "email" | "condition";
export type FlowBranch = "" | "yes" | "no";

export interface CampaignFlowStep {
  id: string;
  campaign_id: string;
  parent_id: string | null;
  branch: string;
  sort_order: number;
  step_type: string;
  delay_ms: number;
  email_id: string | null;
  condition_kind: string;
  condition_label: string;
  created_at: string;
  updated_at: string;
}

export interface EmailSubject {
  id: string;
  email_id: string;
  campaign_id: string;
  subject: string;
  preview_text: string;
  sort_order: number;
  created_at: string;
}

export interface Comment {
  id: string;
  campaign_id: string;
  email_id: string | null;
  author_name: string;
  body: string;
  type: CommentType;
  pin_x: number | null;
  pin_y: number | null;
  quote_text: string | null;
  quote_ordinal: number | null;
  resolved: number;
  channel: ReviewChannel;
  // Which version of the email this comment was left on. 'a' for a normal email.
  variant: string;
  created_at: string;
}

export interface CampaignVersion {
  id: string;
  campaign_id: string;
  email_id: string | null;
  html_content: string;
  note: string;
  // 'a' or 'b'. History for an A/B email is shown per open tab.
  variant: string;
  created_at: string;
}

export interface CommentAttachment {
  id: string;
  comment_id: string;
  campaign_id: string;
  mime: string;
  data: string;
  width: number | null;
  height: number | null;
  created_at: string;
}

export interface CommentReply {
  id: string;
  comment_id: string;
  campaign_id: string;
  author_name: string;
  body: string;
  is_admin: number;
  created_at: string;
}

export type BusinessModel = "ecomm" | "b2b" | "home_service";
// "client" is a figure the client themselves reported from their snapshot link
// and someone on the team accepted. Worth keeping distinct from "manual": it is
// their count of their revenue, not ours.
export type MetricSource = "manual" | "ghl" | "klaviyo" | "mixed" | "client";

export type ColorWeek = "purple" | "red" | "blue" | "green" | "";
export type ProductionCadence = "monthly" | "bi_monthly" | "quarterly" | "";

export interface RevClient {
  id: string;
  name: string;
  business_model: BusinessModel;
  ghl_location_id: string;
  klaviyo_account: string;
  retainer: number;
  monthly_cost: number;
  ltv: number | null;
  snapshot_token: string | null;
  // When this account went live for snapshot / contracted work. Catch-up
  // never marks periods before this date. Falls back to lifecycle launch or
  // contract start when unset (see resolveSnapshotLaunchDate).
  snapshot_launch_date: string | null;
  // Share token for the client-facing editorial-plan approval page.
  calendar_token: string | null;
  // When/who last approved the shared editorial calendar (client side).
  calendar_approved_at: string | null;
  calendar_approved_by: string | null;
  active: number;
  color_week: ColorWeek;
  production_cadence: ProductionCadence;
  last_production_date: string | null;
  schedule_token: string | null;
  // Share token for the client-facing unified dashboard (production status,
  // snapshot link, account data, activity, campaign calendar). Internal-only
  // data (OKRs) is never returned through this token — see src/lib/dashboard.ts.
  dashboard_token: string | null;
  contract_start: string | null;
  contract_end: string | null;
  blackout_dates: string;
  contact_name: string;
  contact_email: string;
  // Mobile number for scheduling texts only. Stored E.164, or "" when unset.
  contact_phone: string;
  // Point of contact tagged on the Basecamp scheduling card (email or name,
  // matched against the project's Basecamp people).
  poc: string;
  // Account manager reaching out, tagged on the Basecamp scheduling card
  // (email or name, matched against the project's Basecamp people).
  // Client Services. Not the Email Team owner.
  account_manager: string;
  // Email Team member who owns this account. A roster slug, or "" when
  // unassigned. One owner. Distinct from account_manager.
  email_owner: string;
  // Manually-set account tier: ""|standard|premium|vip.
  tier: string;
  // Client website (bare domain or full URL). The Clients view can fetch a
  // logo from it and store the file. Lifecycle still hotlinks a favicon when
  // no file is stored.
  website: string;
  // Logo filename under data/client-logos/. Empty means no stored logo.
  logo_path: string;
  // Manual account-sentiment override: ""|healthy|watch|at_risk. Empty means
  // fall back to the metric-derived sentiment.
  sentiment_override: string;
  // 1 = shown on the production scheduler, 0 = removed from it (client and all
  // other data are kept; they just don't get productions).
  production_enrolled: number;
  // Hand-set cycle status, pinned until it is cleared. Empty means read the
  // real one off the cadence engine.
  //
  // Setting it to a status that means "handled" (requested, scheduled, sent,
  // inactive) also stops the outreach, because those describe a client who has
  // already been dealt with. Pinning "due" or "not_due" does not, since both
  // still mean somebody has to book. See HANDLED_STATUSES in cadence.ts.
  status_override: string;
  // 1 = the reminder sweep leaves this client alone. Set and cleared by hand,
  // never automatically, and surfaced everywhere a paused client could
  // otherwise be forgotten.
  outreach_paused: number;
  // Basecamp project (bucket) id where the "time to schedule" card is created.
  basecamp_project_id: string;
  // The Basecamp person id of the client contact, picked from that project's
  // roster. 0 means nobody is picked and we fall back to matching on email and
  // then exact name.
  //
  // Storing the id is the point: a typed name has to match Basecamp exactly or
  // the card is withheld, and "Mike" vs "Michael Piarulli" is enough to break
  // it. An id cannot be misspelled.
  basecamp_contact_id: number;
  // Videographer assigned to this account (one production/day per videographer).
  videographer_id: string;
  // Emails per month this account is contracted for. 0 means no contracted
  // volume on file, which the Deliverables board shows as untracked rather
  // than as a failed quota.
  monthly_email_quota: number;
  // When this client was launched on the Lifecycle hub. Drives the dated
  // onboarding to-dos (calendar +2 weeks, first campaigns +3, automations +4).
  lifecycle_launch_date: string | null;
  // ESP they send from: ghl | klaviyo | mailchimp | hubspot | instantly.
  lifecycle_email_platform: string;
  // Set when the account stops working with Marketing Empire Group.
  // Null means the client is on every active list. Unarchive clears both
  // columns; nothing else on the row is touched.
  archived_at: string | null;
  archived_by: string;
  created_at: string;
  updated_at: string;
}

export interface Videographer {
  id: string;
  name: string;
  active: number;
  // Weekdays this videographer never shoots, as comma-separated day numbers
  // (0 = Sunday ... 6 = Saturday). Empty means available every weekday.
  //
  // A standing day off, distinct from a client's blackout_dates (specific
  // calendar dates) and from being booked (a real production that day). Without
  // it a recurring commitment had to be re-entered as individual dates forever.
  unavailable_weekdays: string;
  created_at: string;
  updated_at: string;
}

// urgent = can't be moved; important = reschedulable if truly needed;
// flexible = can be rescheduled but still needs to happen this week.
export interface BasecampEvent {
  id: string;
  project_id: string;
  client_id: string | null;
  client_name: string;
  project_name: string;
  title: string;
  // Local (APP_TIME_ZONE) start date, so calendar lookups are a plain string
  // match rather than a timezone conversion per cell.
  event_date: string;
  starts_at: string;
  ends_at: string;
  all_day: number;
  participants: string;
  app_url: string;
  synced_at: string;
}

export interface BasecampClientMessage {
  id: string;
  project_id: string;
  client_id: string | null;
  client_name: string;
  title: string;
  app_url: string;
  author_name: string;
  created_at: string;
  last_client_at: string;
  last_team_at: string;
  reply_count: number;
  awaiting_reply: number;
  preview: string;
  synced_at: string;
}

export type ForecastPriority = "urgent" | "important" | "flexible";

export interface ForecastTask {
  id: string;
  person: string;
  task_date: string; // YYYY-MM-DD
  client: string;
  notes: string;
  hours: number;
  completed: number;
  /** @deprecated Priority was removed from Forecast in favour of an explicit
   *  colour per task. The column stays because SQLite makes dropping one
   *  awkward and the value is harmless, but nothing reads or writes it any
   *  more — see forecast-colors.ts and lib/reports capacity(). */
  priority: ForecastPriority;
  // Explicit block colour, empty for the default. A task's colour used to be
  // derived from its priority, which meant you could not colour-code work
  // without also claiming something about how urgent it was.
  color: string;
  // Set when the task text was picked from a Basecamp todo rather than typed.
  // Kept as hidden linkage so completing the task can close the Basecamp todo —
  // the visible task text stays the plain copied title in `notes`.
  basecamp_todo_id: string;
  // Set alongside basecamp_todo_id when the row came from a Basecamp subtask
  // (a Kanban::Step under a to-do). The step is what gets ticked off, but a
  // step is not timesheetable — a POST to its recording 404s — so
  // basecamp_todo_id still holds the PARENT to-do and time lands there.
  basecamp_step_id: string;
  basecamp_project_id: string;
  // "work" or "meeting". Typed meetings are stored as meetings before they have
  // a Basecamp event id, so completing them can ask for a client and write the
  // calendar entry instead of treating the row as unlinked work that needs a todo.
  kind: "work" | "meeting";
  // Set instead of basecamp_todo_id when the row came from a Basecamp schedule
  // entry, i.e. a meeting. Meetings take up real hours but are not work items,
  // so booking one must never create or close a todo. Completing a typed meeting
  // that has no event yet writes the calendar entry onto the chosen client's
  // project; picked meetings already have one, so the tick stays local.
  basecamp_event_id: string;
  basecamp_todolist_id: string;
  // Google Calendar event id when this meeting is linked to that person's
  // primary calendar. Empty when they are not connected, or the row is work.
  google_event_id: string;
  // 1 when this row was created by a Google Calendar pull. Those are a
  // read-only overlay: writing them back would overwrite a client-sent Meet.
  from_google: number;
  // 1 when Campaign Desk created the Google event, so move/delete here should
  // PATCH/DELETE there. 0 when we only linked an invite that already existed
  // at that slot.
  google_managed: number;
  // Cumulative hours sent to Basecamp for this row (the Log time pill).
  // Day/week "logged" gauges read forecast_time_logs by logged_date instead,
  // so moving the task does not move those hours.
  actual_hours: number;
  // Basecamp Timesheet::Entry id, set once time has been logged. Its presence
  // is what stops the same task logging twice.
  basecamp_time_entry_id: string;
  // Clock time on task_date, 24-hour "HH:MM". Required on new tasks. Empty
  // only remains on rows created before start time was required.
  start_time: string;
  // Seconds banked by the start/stop timer, separate from actual_hours: this is
  // measured time sitting on this machine, actual_hours is what has been sent to
  // a Basecamp timesheet. Keeping them apart is what lets someone track work all
  // week and still choose when the hours go to the client.
  tracked_seconds: number;
  // ISO timestamp the running timer started at, or empty when nothing is
  // running. Stored rather than held in the page so a reload, a second tab, or a
  // different machine all see the same timer still going.
  timer_started_at: string;
  // Hand-set order within a person's day. 0 until something is reordered or
  // added after that, so existing rows keep sorting by start time.
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// One Basecamp timesheet write. Hours stay on `logged_date` even if the
// unfinished task later moves to another day. `forecast_tasks.actual_hours`
// is still the cumulative total for that row (the Log time pill).
export interface ForecastTimeLog {
  id: string;
  task_id: string;
  person: string;
  logged_date: string; // YYYY-MM-DD in APP_TIME_ZONE
  hours: number;
  basecamp_time_entry_id: string;
  created_at: string;
}

// A progress step on a forecast task: "I built the welcome-series popup"
// rather than a second row on the day. Completing the parent is still the
// parent; these are just the trail of what got done along the way.
export interface ForecastSubtask {
  id: string;
  task_id: string;
  notes: string;
  completed: number;
  sort_order: number;
  // Set when this step was mirrored onto the parent Basecamp to-do as a
  // Kanban::Step. Empty when the forecast row has no to-do, or Basecamp
  // wasn't reachable at create time.
  basecamp_step_id: string;
  created_at: string;
  updated_at: string;
}

// One freeform note per person per week (Monday-keyed) — general context for
// the week, separate from individual task notes.
export interface ForecastNote {
  id: string;
  person: string;
  week_start: string;
  body: string;
  created_at: string;
  updated_at: string;
}

import type { SnapshotStatus } from "./snapshot-status";
export type { SnapshotStatus } from "./snapshot-status";

export type DeliverableKind = "recurring" | "one_time";

// How often a recurring deliverable's status resets. Drives which
// snapshot_entries row (keyed by period start) a given date maps to.
// Meaningless for kind = "one_time" (stored but ignored).
export type CadenceUnit = "weekly" | "monthly" | "quarterly";

export interface SnapshotDeliverable {
  id: string;
  client_id: string;
  category: string;
  // Owning team slug (see Team in ./people), or "" for unassigned. Unassigned
  // rows are classified from category/name on the fill list rather than shown
  // to every specialist.
  team: string;
  name: string;
  cadence: string;
  // "one_time" deliverables are setup work that completes once, then sinks to
  // the bottom of the client view as done.
  kind: DeliverableKind;
  cadence_unit: CadenceUnit;
  // One-time items only: an optional manually-set deadline, used to flag it
  // overdue on the behind report. Recurring items get an implicit due date
  // from their cadence period instead (see periodStartFor in lib/snapshot.ts).
  due_date: string | null;
  sort_order: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface SnapshotWin {
  id: string;
  client_id: string;
  body: string;
  happened_on: string;
  week_start: string;
  logged_by: string;
  sort_order: number;
  created_at: string;
}

export interface SnapshotMetric {
  id: string;
  client_id: string;
  metric: string;
  period: string; // e.g. 2026-04
  value: number;
  unit: string; // e.g. "$", "%", ""
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// What the client told us they did in revenue for a month, typed into their own
// snapshot page. Held apart from rev_metrics until someone accepts it, so a
// client's number can't quietly move the figures our ROI reporting runs on.
export interface SnapshotRevenueReport {
  id: string;
  client_id: string;
  month: string; // YYYY-MM, the month being reported on
  amount: number;
  note: string;
  reported_at: string;
  accepted_at: string; // when a team member accepted it into rev_metrics, or ''
  created_at: string;
  updated_at: string;
}

export type LeadSource = "form" | "call" | "other";
// How the client answered "did this one turn into business?".
export type LeadConverted = "unknown" | "yes" | "no";

// A lead the team logged. `converted` and `client_note` are team-entered now.
// The shared snapshot link no longer asks the client to mark a lead.
export interface SnapshotLead {
  id: string;
  client_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  source: LeadSource;
  received_on: string; // YYYY-MM-DD the form was filled or the call came in
  week_start: string; // Monday of received_on, derived on write
  notes: string; // internal, team-only
  converted: LeadConverted;
  client_note: string; // what the client typed back, if anything
  answered_at: string; // when the client answered, or ''
  created_at: string;
  updated_at: string;
}

// One row per deliverable per week (week_start = Monday, YYYY-MM-DD).
export interface SnapshotEntry {
  id: string;
  deliverable_id: string;
  client_id: string;
  week_start: string;
  status: SnapshotStatus;
  work_done: string;
  next_steps: string;
  notes: string;
  // Who last wrote this entry, as an actor tag (see sessionActor in ./auth and
  // actorLabel in ./people). Empty for entries logged before this was recorded
  // and for writes with no session behind them, such as a seed script.
  logged_by: string;
  // Optional completed Basecamp to-do linked as the record of what happened.
  // Empty strings when nothing is linked. Title/url/completed_at are snapshots
  // of the to-do at link time so the client view stays readable if Basecamp
  // later renames or archives it.
  basecamp_todo_id: string;
  basecamp_project_id: string;
  basecamp_todo_title: string;
  basecamp_todo_url: string;
  basecamp_todo_completed_at: string;
  // JSON array of SnapshotBasecampTodoLink. The single columns above mirror
  // the first item so older rows and readers stay valid.
  basecamp_todos: string;
  logged_from: string;
  logged_to: string;
  created_at: string;
  updated_at: string;
}

// One note per scheduled send left by the client on the shared editorial plan.
export interface CalendarFeedback {
  id: string;
  send_id: string;
  client_id: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export type SendStatus = "requested" | "planned" | "scheduled" | "sent";

// Defined in ./asset-kinds so client code and the people roster can import it;
// re-exported here because most call sites reach for it from db.
export type { AssetType };

// A single email send plotted on the campaign calendar. client_id is optional
// (soft link to rev_clients); client_name is always kept as a display fallback.
export interface ScheduledSend {
  id: string;
  client_id: string | null;
  client_name: string;
  title: string;
  send_date: string; // YYYY-MM-DD
  send_time: string; // HH:MM (24h), "" if not time-slotted
  // Production length: "half" = 4 hours, "full" = full day (9:00 AM). All
  // productions end at 5:30 PM regardless.
  duration: string;
  status: SendStatus;
  platform: string;
  asset_type: AssetType | "";
  note: string;
  audience: string;
  purpose: string;
  offer: string; // offers being tested
  subject: string;
  preview_text: string;
  // JSON string of the client's production intake brief, "" if none.
  production_brief: string;
  // Id of the spreadsheet import that created this row, "" if a person did.
  // Groups a batch so it can be undone in one move.
  import_batch: string;
  // Monday (YYYY-MM-DD) of the cadence window this send fulfills, if any.
  production_cycle?: string | null;
  cadence_window_start: string | null;
  requested_by_client: number;
  // Historical. Recorded when the day-before "your crew arrives tomorrow" email
  // had gone out. That email was removed 2026-08-10; the column is kept so the
  // record of who was already emailed survives, and nothing writes it now.
  shoot_reminder_sent_at: string | null;
  // Share token for the no-login crew view. The people who need these details on
  // the day are videographers and account managers who should not have to sign
  // in to read an address, so the Basecamp notification links here instead of
  // into the admin app.
  crew_token: string | null;
  // When the crew accepted the job from their no-login link. Distinct from the
  // status alone, which cannot tell an admin confirming a booking apart from the
  // videographer accepting it.
  crew_approved_at: string | null;
  // Set when a production is cancelled: called off, or requested by accident.
  // The row keeps its history but stops counting, so the client's cadence window
  // reads as unbooked again, they show as needing a production, reminders resume,
  // and the day-before crew email will not fire. Reversible.
  cancelled_at: string | null;
  // Basecamp schedule entry on the Video Editing Team production schedule.
  // Empty until the shoot is synced. Updates and cancellation reuse this id.
  basecamp_schedule_entry_id: string;
  created_at: string;
  updated_at: string;
}

// One row per client per production window that has entered its reminder
// period. Tracks the last day we emailed the client and the last day we nudged
// the team in Basecamp, so follow-ups keep to their weekday schedule and stop
// once the client books.
export interface ScheduleReminder {
  id: string;
  client_id: string;
  window_start: string; // Monday of the window being reminded about
  last_sent: string; // YYYY-MM-DD of the last reminder email
  count: number;
  bc_card_at: string | null; // when the Basecamp card was created for this window
  bc_card_id: string | null; // the card's Basecamp recording id, for follow-up comments
  bc_last_nudge: string | null; // YYYY-MM-DD of the last Basecamp follow-up comment
  bc_nudge_count: number;
  created_at: string;
  updated_at: string;
}

export type ReachoutChannel =
  | "email"
  | "basecamp_card"
  | "basecamp_comment"
  | "basecamp_message"
  | "sms";

export interface Reachout {
  id: string;
  client_id: string;
  client_name: string;
  channel: ReachoutChannel;
  window_start: string | null;
  ymd: string;
  detail: string | null;
  created_at: string;
}

export type SnapshotOutreachChannel = "email" | "basecamp";

export interface SnapshotOutreach {
  id: string;
  client_id: string;
  client_name: string;
  week_start: string;
  month: string;
  channel: SnapshotOutreachChannel;
  am_slug: string;
  am_label: string;
  sent_to: string;
  provider_message_id: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  opened_at: string | null;
  bounced_at: string | null;
  detail: string | null;
  created_at: string;
}

// An admin-defined invitation to book a production outside the client's
// regular cadence: "here's a window, pick a day in it." Reaches the client
// the same way a cadence reminder does (Basecamp card + email), but the
// window is picked by hand rather than derived from color_week/cadence, and
// there is exactly one outreach rather than a recurring nudge sweep.
export interface ExtraProductionRequest {
  id: string;
  client_id: string;
  window_start: string; // YYYY-MM-DD
  window_end: string; // YYYY-MM-DD
  note: string;
  // extra = catch-up / ad hoc. first = onboarding their first production.
  kind: "extra" | "first";
  created_by: string;
  bc_card_id: string | null;
  bc_card_at: string | null;
  email_sent_at: string | null;
  // The scheduled_sends row that satisfied this window, once booked.
  fulfilled_send_id: string | null;
  fulfilled_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

// One row per client per month. Revenue/orders are typically manual (or from
// Klaviyo for ecomm); recipients/opens/clicks/appointments/leads come from GHL.
// A thing the app tried and could not do. See the table comment for why this
// exists at all.
export interface AppFailure {
  id: string;
  // Coarse category, so like failures group: "email", "basecamp_card",
  // "basecamp_campfire", "basecamp_comment", "contact_unresolved".
  kind: string;
  // What it was about, usually a client name. Part of the dedupe key.
  subject: string;
  detail: string;
  // What to do about it, written for whoever reads the list.
  hint: string;
  // Provider body, collapsed under the plain detail in the panel.
  raw_detail: string;
  occurred_at: string;
  last_seen_at: string;
  seen_count: number;
  dismissed_at: string | null;
}

export interface RevMetric {
  id: string;
  client_id: string;
  month: string; // YYYY-MM
  revenue: number;
  orders: number;
  appointments: number;
  leads: number;
  recipients: number;
  campaigns_sent: number;
  opens: number;
  clicks: number;
  revenue_source: MetricSource;
  activity_source: MetricSource;
  note: string;
  created_at: string;
  updated_at: string;
}

export type OkrStatus = "on_track" | "at_risk" | "off_track" | "achieved";

export interface OkrKeyResult {
  id: string;
  description: string;
  target: number;
  current: number;
  unit: string; // e.g. "$", "%", ""
}

// A long-term goal we're tracking internally for an account — never exposed
// through the client-facing dashboard token.
export interface ClientOkr {
  id: string;
  client_id: string;
  objective: string;
  key_results: string; // JSON string of OkrKeyResult[]
  target_date: string | null; // YYYY-MM-DD
  status: OkrStatus;
  sort_order: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export type TodoStatus = "open" | "done";

// A task on a to-do list. client_id null = a team-wide todo (not tied to an
// account). assignee = primary owner slug (team.ts roster), "" if unassigned.
// tags = JSON array of additional @mentioned slugs. source distinguishes
// hand-added todos from ones generated by a client strategy.
export interface Todo {
  id: string;
  title: string;
  notes: string;
  client_id: string | null;
  assignee: string;
  tags: string; // JSON string of slug[]
  due_date: string | null; // YYYY-MM-DD
  status: TodoStatus;
  priority: ForecastPriority;
  source: string; // "manual" | "strategy"
  // Department / grouping list, e.g. "Onboarding", "SEO", "Email & Lifecycle".
  // Empty = ungrouped ("General").
  list_name: string;
  created_by: string;
  sort_order: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

// One editable strategy document per client. The structured intent that the
// todo generator reads to produce onboarding + recurring tasks.
export interface ClientStrategy {
  client_id: string;
  positioning: string;
  audience: string;
  goals: string;
  channels: string; // JSON string of channel slugs
  cadence_notes: string;
  // Structured, graphable plan data (KPIs, phases, tiers, offers, channel
  // roles, rollout, lifecycle flows). JSON object string, "{}" if unset.
  plan_json: string;
  onboarding_generated_at: string | null;
  recurring_generated_at: string | null;
  updated_at: string;
}

// A chat message in a room. room key formats:
//   client:{clientId}  → shared thread visible to the client AND the team
//   team               → global internal team chat
//   team:{clientId}     → internal-only per-client thread (team eyes only)
// is_client = 1 when the client (not a team member) wrote it.
export interface ChatMessage {
  id: string;
  room: string;
  author_name: string;
  author_slug: string;
  is_client: number;
  body: string;
  created_at: string;
}

export interface WhiteboardFolder {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface WhiteboardBoard {
  id: string;
  title: string;
  // Soft link to whiteboard_folders — null means unfiled. Not enforced with a
  // DB-level FK so deleting a folder can never cascade into deleting boards.
  folder_id: string | null;
  created_by: string;
  // Slug of the only person who can see the board until they invite someone.
  owner_slug: string;
  created_at: string;
  updated_at: string;
}

export interface WhiteboardMember {
  board_id: string;
  user_slug: string;
  // 'editor' | 'viewer'. The owner is not a row here.
  role: string;
  // Null until the invited person opens the board.
  seen_at: string | null;
  created_at: string;
  updated_at: string;
}

// One row per tldraw document record (shape, arrow, note, binding, etc.).
// record_json is the serialized tldraw record; deleted is a soft-delete tombstone
// so pollers can learn about removals via the same "changes since" query.
export interface WhiteboardRecord {
  board_id: string;
  record_id: string;
  record_json: string;
  deleted: number;
  updated_at: string;
}

// MEG Team Hub content ------------------------------------------------------

// A written standard operating procedure, read by the whole team, edited by
// admins. link is an optional pointer to a fuller doc/video.
export interface Sop {
  id: string;
  title: string;
  category: string;
  body: string;
  link: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** Where an automation lives. Platforms we have no read API into are manual. */
export type AutomationPlatform =
  | "ghl"
  | "klaviyo"
  | "skylead"
  | "appfront"
  | "boulevard"
  | "other";

/** live = running now, paused = deliberately off, draft = built but not on. */
export type AutomationStatus = "live" | "paused" | "draft";

export interface LifecycleAutomation {
  id: string;
  client_id: string | null;
  name: string;
  platform: AutomationPlatform;
  /** Free text: welcome, abandoned cart, reactivation, post-purchase, etc. */
  kind: string;
  status: AutomationStatus;
  /** Subaccount / location / seat identifier on the platform. */
  account_ref: string;
  description: string;
  link: string;
  last_reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LifecycleNote {
  id: string;
  client_id: string | null;
  title: string;
  body: string;
  tags: string;
  pinned: number;
  created_at: string;
  updated_at: string;
}

export type LinkCategory = "doc" | "inspo" | "reference";

export interface LifecycleLink {
  id: string;
  client_id: string | null;
  title: string;
  url: string;
  category: LinkCategory;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface LifecycleCampaignMeta {
  skylead_campaign_id: number;
  client_id: string | null;
  /** Overrides the global staleness threshold for this one campaign. */
  refresh_interval_days: number | null;
  last_refreshed_at: string | null;
  muted: number;
  note: string;
  created_at: string;
  updated_at: string;
}

/** The Deliverables board: one row per client per month. */
export type BoardColumnKey =
  | "triage"
  | "next_up"
  | "qa"
  | "internal_revisions"
  | "sent_for_approval"
  | "follow_up_sent"
  | "needs_revisions"
  | "scheduling"
  | "completed"
  | "deliverables_met";

export interface LifecycleBoardCard {
  id: string;
  client_id: string;
  period: string;
  column_key: BoardColumnKey;
  sort_order: number;
  notes: string;
  /** 1 = removed from the board. Rows are kept so re-seeding cannot undo it. */
  dismissed: number;
  created_at: string;
  updated_at: string;
}

/** A non-email deliverable (LinkedIn, SMS, landing page, etc.) on a board card. */
export interface LifecycleBoardItem {
  id: string;
  card_id: string;
  label: string;
  done: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/**
 * A client taken off the Deliverables board from `from_period` onward. Absence
 * of a row means the client is on the board for every month.
 */
export interface LifecycleBoardRemoval {
  client_id: string;
  from_period: string;
  created_at: string;
  updated_at: string;
}

// A daily marketing or AI training post. kind = "marketing" | "ai".
export interface TrainingPost {
  id: string;
  title: string;
  kind: string;
  body: string;
  link: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

// One monthly sentiment check-in per person (score 1-5 + optional note).
export interface SentimentCheckin {
  id: string;
  person: string;
  month: string; // YYYY-MM
  score: number; // 1-5
  note: string;
  created_at: string;
  updated_at: string;
}

// An HR escalation. submitted_by is "" when anonymous. Readable by admins only.
export interface HrIssue {
  id: string;
  submitted_by: string;
  anonymous: number;
  subject: string;
  body: string;
  status: string; // "open" | "acknowledged" | "resolved"
  created_at: string;
  updated_at: string;
}

// A reported issue/status on a client account. level: "red" (urgent / at
// risk), "yellow" (watch / concern), "green" (positive / going well). Stays
// active until someone resolves it; a client's live status is its worst active
// flag.
export type FlagLevel = "red" | "yellow" | "green";
export interface ClientFlag {
  id: string;
  client_id: string;
  level: FlagLevel;
  note: string;
  created_by: string;
  resolved: number;
  resolved_by: string;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

// A multi-lesson training course (e.g. the Hormozi $100M Offers curriculum).
// Lessons belong to a course and read in sort_order. kind mirrors training
// posts ("marketing" | "ai") so courses can share the same filter language.
export interface Course {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  kind: string;
  author: string;
  summary: string;
  sort_order: number;
  // Unguessable public share token for /learn/<token>. Possession of the
  // URL is the access grant — same model as /plan and /crew links.
  share_token?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseLesson {
  id: string;
  course_id: string;
  title: string;
  subtitle: string;
  body: string; // lightweight markdown, rendered by the reader
  duration: string; // human label e.g. "8 min read"
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// A single multiple-choice question that ends a lesson. options is a JSON
// array of strings; correct_index points at the right one. explanation is
// shown after the learner answers.
export interface CourseQuizQuestion {
  id: string;
  lesson_id: string;
  prompt: string;
  options: string; // JSON string[]
  correct_index: number;
  explanation: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// A prospect on the New Client Onboarding board — pulled from a GHL
// opportunity, not an app client. Most of these never become a `RevClient`
// row until (if ever) they graduate off this board entirely; the board's
// whole point is tracking them before that's true. Denormalizes the GHL
// contact fields it needs for display so the board never has to re-fetch
// GHL just to render a card.
export interface OnboardingProspect {
  id: string;
  ghl_opportunity_id: string;
  ghl_contact_id: string;
  name: string; // opportunity name, usually the company name
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  monetary_value: number;
  stage: string; // lib/onboarding.ts's ONBOARDING_STAGES key
  basecamp_project_id: string;
  basecamp_project_created_at: string | null;
  welcome_email_sent_at: string | null;
  basecamp_client_added_at: string | null;
  team_notified_at: string | null;
  strategy_meeting_token: string | null;
  strategy_meeting_requested_at: string | null;
  strategy_meeting_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

// One checklist item on a prospect's card, copied from the template the
// first time a prospect is added. "action" steps run a real side effect when
// checked (see lib/onboarding.ts's ACTION_HANDLERS); "manual" steps are a
// plain checkbox; "auto" steps are stamped complete at creation and never
// clicked.
export type OnboardingStepKind = "manual" | "action" | "auto";
export interface OnboardingStep {
  id: string;
  prospect_id: string;
  title: string;
  kind: OnboardingStepKind;
  action_key: string;
  completed: number;
  completed_at: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// Resolved when the connection is opened, not when this module is loaded.
//
// Reading process.cwd() at load time made the database location depend on
// import order: a test that changes directory to get a throwaway database only
// got one if nothing had already imported this file, and merely importing a
// helper that touches the db pinned every later write to the developer's real
// data/campaign-desk.db. Deferring it means the directory in effect at the first
// getDb() call is the one that counts, which is what callers assume.
function dbLocation(): { dataDir: string; dbPath: string } {
  const dataDir = path.join(process.cwd(), "data");
  return { dataDir, dbPath: path.join(dataDir, "campaign-desk.db") };
}

let db: Database.Database | null = null;

/** Close the open connection so a later getDb() picks up a new cwd. Tests only. */
export function closeDbForTests(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export function getDb(): Database.Database {
  if (db) return db;

  const { dataDir, dbPath } = dbLocation();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const database = new Database(dbPath);
  try {
    database.pragma("journal_mode = WAL");
    database.pragma("foreign_keys = ON");
    // CREATE TABLE IF NOT EXISTS is a no-op on existing tables, so new columns
    // and indexes that live in this blob are not applied to a live database.
    // Those belong in migrate() below. If a bootstrap statement fails (usually
    // an index on a column migrate has not added yet), keep going: otherwise
    // later ALTERs never run and the connection is cached half-initialized.
    //
    // owner_slug is the case that already fired in production: the blob
    // indexes that column, and an older whiteboard_boards has no such column.
    // Add it before the blob so the index is a no-op instead of an abort that
    // skips every CREATE after it.
    ensureWhiteboardColumns(database);
    try {
      database.exec(`
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      client_name TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT '',
      html_content TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      magic_token TEXT NOT NULL UNIQUE,
      external_token TEXT UNIQUE,
      approved_at TEXT,
      basecamp_card_id TEXT,
      basecamp_card_url TEXT,
      basecamp_approval_revision TEXT,
      basecamp_approval_sent_at TEXT,
      basecamp_due_on TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaign_emails (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      title TEXT NOT NULL,
      html_content TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'email',
      body_format TEXT NOT NULL DEFAULT 'html',
      media_url TEXT,
      purpose TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      html_content_b TEXT NOT NULL DEFAULT '',
      ab_hypothesis TEXT NOT NULL DEFAULT '',
      scheduled_send_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT 'Reviewer',
      body TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'general',
      pin_x REAL,
      pin_y REAL,
      quote_text TEXT,
      quote_ordinal INTEGER,
      resolved INTEGER NOT NULL DEFAULT 0,
      channel TEXT NOT NULL DEFAULT 'internal',
      created_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS campaign_versions (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      html_content TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_attachments (
      id TEXT PRIMARY KEY,
      comment_id TEXT NOT NULL,
      campaign_id TEXT NOT NULL,
      mime TEXT NOT NULL,
      data TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS email_subjects (
      id TEXT PRIMARY KEY,
      email_id TEXT NOT NULL,
      campaign_id TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      preview_text TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (email_id) REFERENCES campaign_emails(id) ON DELETE CASCADE,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comment_replies (
      id TEXT PRIMARY KEY,
      comment_id TEXT NOT NULL,
      campaign_id TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT 'Reviewer',
      body TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rev_clients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      business_model TEXT NOT NULL DEFAULT 'home_service',
      ghl_location_id TEXT NOT NULL DEFAULT '',
      klaviyo_account TEXT NOT NULL DEFAULT '',
      retainer REAL NOT NULL DEFAULT 0,
      monthly_cost REAL NOT NULL DEFAULT 0,
      ltv REAL,
      snapshot_token TEXT,
      snapshot_launch_date TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      monthly_email_quota INTEGER NOT NULL DEFAULT 0,
      lifecycle_launch_date TEXT,
      lifecycle_email_platform TEXT NOT NULL DEFAULT '',
      archived_at TEXT,
      archived_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rev_metrics (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      month TEXT NOT NULL,
      revenue REAL NOT NULL DEFAULT 0,
      orders INTEGER NOT NULL DEFAULT 0,
      appointments INTEGER NOT NULL DEFAULT 0,
      leads INTEGER NOT NULL DEFAULT 0,
      recipients INTEGER NOT NULL DEFAULT 0,
      campaigns_sent INTEGER NOT NULL DEFAULT 0,
      opens INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0,
      revenue_source TEXT NOT NULL DEFAULT 'manual',
      activity_source TEXT NOT NULL DEFAULT 'manual',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (client_id, month),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_revmetrics_client ON rev_metrics(client_id);
    CREATE INDEX IF NOT EXISTS idx_revmetrics_month ON rev_metrics(month);

    CREATE TABLE IF NOT EXISTS scheduled_sends (
      id TEXT PRIMARY KEY,
      client_id TEXT,
      client_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      send_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'planned',
      platform TEXT NOT NULL DEFAULT '',
      asset_type TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT '',
      purpose TEXT NOT NULL DEFAULT '',
      offer TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      preview_text TEXT NOT NULL DEFAULT '',
      import_batch TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sends_date ON scheduled_sends(send_date);
    CREATE INDEX IF NOT EXISTS idx_sends_client ON scheduled_sends(client_id);

    CREATE TABLE IF NOT EXISTS calendar_feedback (
      id TEXT PRIMARY KEY,
      send_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (send_id),
      FOREIGN KEY (send_id) REFERENCES scheduled_sends(id) ON DELETE CASCADE,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_calfeedback_client ON calendar_feedback(client_id);

    CREATE TABLE IF NOT EXISTS schedule_reminders (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      window_start TEXT NOT NULL,
      last_sent TEXT NOT NULL DEFAULT '',
      count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (client_id, window_start),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_reminders_client ON schedule_reminders(client_id);

    -- One row per scheduling text that actually went out. The key is the nudge
    -- (an invite on a given day, or a cadence reminder for a window on a day),
    -- so a retry of the same nudge cannot text the client twice.
    CREATE TABLE IF NOT EXISTS production_sms_sends (
      dedupe_key TEXT PRIMARY KEY,
      client_id TEXT NOT NULL DEFAULT '',
      client_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL,
      kind TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      message_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      error_code TEXT NOT NULL DEFAULT '',
      error_text TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      checked_at TEXT NOT NULL DEFAULT '',
      final_at TEXT NOT NULL DEFAULT '',
      alerted_at TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_sms_client ON production_sms_sends(client_id, created_at);

    -- Every outbound contact with a client, whatever channel carried it.
    --
    -- The reminder sweep reaches clients three ways: an email, a Basecamp card,
    -- and a comment on that card. Each used to be counted in its own array on
    -- the run result, and only the email array was called "sent", so a client
    -- reached on Basecamp was invisible in any summary read off it. This table
    -- is the one place that answers "who did we contact, and when".
    --
    -- Append-only. The client name is denormalised so the log still reads
    -- correctly after a client is renamed or removed.
    CREATE TABLE IF NOT EXISTS reachouts (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL,
      channel TEXT NOT NULL, -- 'email' | 'basecamp_card' | 'basecamp_comment' | 'basecamp_message'
      window_start TEXT,
      ymd TEXT NOT NULL, -- calendar date the contact went out
      detail TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reachouts_client ON reachouts(client_id);
    CREATE INDEX IF NOT EXISTS idx_reachouts_ymd ON reachouts(ymd);

    -- One weekly snapshot ask, per client per channel per week.
    --
    -- Separate from reachouts (which stays the flat cross-console log of every
    -- outbound contact) because this row has a lifecycle: it is sent, then
    -- delivered, then maybe opened, and the client either answers or does not.
    -- The Client Services dashboard reads that lifecycle straight off this row.
    --
    -- provider_message_id is Resend's id for the send. It is how the webhook
    -- finds the row again when a delivery or open event arrives, so it is
    -- indexed and unique-ish in practice (Basecamp rows leave it null).
    CREATE TABLE IF NOT EXISTS snapshot_outreach (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL,
      week_start TEXT NOT NULL,      -- Monday of the week the ask went out
      month TEXT NOT NULL,           -- metric period the ask is about (YYYY-MM)
      channel TEXT NOT NULL,         -- 'email' | 'basecamp'
      am_slug TEXT NOT NULL DEFAULT '',
      am_label TEXT NOT NULL DEFAULT '',
      sent_to TEXT NOT NULL DEFAULT '',
      provider_message_id TEXT,
      sent_at TEXT,
      delivered_at TEXT,
      opened_at TEXT,
      bounced_at TEXT,
      detail TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_snap_outreach_client
      ON snapshot_outreach(client_id, week_start);
    CREATE INDEX IF NOT EXISTS idx_snap_outreach_msg
      ON snapshot_outreach(provider_message_id);
    CREATE INDEX IF NOT EXISTS idx_snap_outreach_week
      ON snapshot_outreach(week_start);

    CREATE TABLE IF NOT EXISTS extra_production_requests (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      window_start TEXT NOT NULL,
      window_end TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      -- extra = catch-up / ad hoc. first = onboarding their first production.
      kind TEXT NOT NULL DEFAULT 'extra',
      created_by TEXT NOT NULL DEFAULT '',
      bc_card_id TEXT,
      bc_card_at TEXT,
      email_sent_at TEXT,
      fulfilled_send_id TEXT,
      fulfilled_at TEXT,
      cancelled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_extra_req_client ON extra_production_requests(client_id);
    CREATE INDEX IF NOT EXISTS idx_extra_req_open
      ON extra_production_requests(client_id, fulfilled_at, cancelled_at);

    -- Things the app tried and failed to do.
    --
    -- Nearly every integration here swallows its own failures on purpose: a
    -- Campfire outage must never cost a client their booking, so the code logs
    -- and carries on. The cost is that a failure leaves no trace anybody looks
    -- at, and a reminder sweep that never ran looked identical to one with
    -- nothing to do. This is the trace.
    CREATE TABLE IF NOT EXISTS app_failures (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      hint TEXT NOT NULL DEFAULT '',
      raw_detail TEXT NOT NULL DEFAULT '',
      occurred_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      seen_count INTEGER NOT NULL DEFAULT 1,
      dismissed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_failures_open
      ON app_failures(dismissed_at, last_seen_at);
    -- One row per kind and subject, so a nightly job failing for a month is one
    -- entry with a count rather than thirty rows burying everything else.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_failures_unique
      ON app_failures(kind, subject) WHERE dismissed_at IS NULL;

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS videographers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS snapshot_deliverables (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      /* Owning team (see Team in ./people). Empty means unassigned, which stays
         visible to everyone rather than disappearing from every view. */
      team TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      cadence TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'recurring',
      cadence_unit TEXT NOT NULL DEFAULT 'monthly',
      due_date TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS snapshot_entries (
      id TEXT PRIMARY KEY,
      deliverable_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      work_done TEXT NOT NULL DEFAULT '',
      next_steps TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      logged_by TEXT NOT NULL DEFAULT '',
      basecamp_todo_id TEXT NOT NULL DEFAULT '',
      basecamp_project_id TEXT NOT NULL DEFAULT '',
      basecamp_todo_title TEXT NOT NULL DEFAULT '',
      basecamp_todo_url TEXT NOT NULL DEFAULT '',
      basecamp_todo_completed_at TEXT NOT NULL DEFAULT '',
      basecamp_todos TEXT NOT NULL DEFAULT '[]',
      logged_from TEXT NOT NULL DEFAULT '',
      logged_to TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (deliverable_id, week_start),
      FOREIGN KEY (deliverable_id) REFERENCES snapshot_deliverables(id) ON DELETE CASCADE,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_snapdeliv_client ON snapshot_deliverables(client_id);
    CREATE INDEX IF NOT EXISTS idx_snapentry_deliv ON snapshot_entries(deliverable_id);
    CREATE INDEX IF NOT EXISTS idx_snapentry_week ON snapshot_entries(client_id, week_start);

    CREATE TABLE IF NOT EXISTS snapshot_wins (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      body TEXT NOT NULL,
      happened_on TEXT NOT NULL DEFAULT '',
      week_start TEXT NOT NULL DEFAULT '',
      logged_by TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS snapshot_metrics (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      metric TEXT NOT NULL,
      period TEXT NOT NULL,
      value REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (client_id, metric, period),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS snapshot_leads (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'form',
      received_on TEXT NOT NULL,
      week_start TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      converted TEXT NOT NULL DEFAULT 'unknown',
      client_note TEXT NOT NULL DEFAULT '',
      answered_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_snapwins_client ON snapshot_wins(client_id);
    CREATE INDEX IF NOT EXISTS idx_snapmetrics_client ON snapshot_metrics(client_id);
    CREATE INDEX IF NOT EXISTS idx_snapleads_client ON snapshot_leads(client_id, week_start);

    CREATE TABLE IF NOT EXISTS snapshot_revenue_reports (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      month TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      reported_at TEXT NOT NULL,
      accepted_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (client_id, month),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_snaprevrep_client ON snapshot_revenue_reports(client_id, month);

    CREATE TABLE IF NOT EXISTS forecast_tasks (
      id TEXT PRIMARY KEY,
      person TEXT NOT NULL,
      task_date TEXT NOT NULL,
      client TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      hours REAL NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      basecamp_todo_id TEXT NOT NULL DEFAULT '',
      basecamp_step_id TEXT NOT NULL DEFAULT '',
      basecamp_project_id TEXT NOT NULL DEFAULT '',
      basecamp_event_id TEXT NOT NULL DEFAULT '',
      basecamp_todolist_id TEXT NOT NULL DEFAULT '',
      google_event_id TEXT NOT NULL DEFAULT '',
      from_google INTEGER NOT NULL DEFAULT 0,
      google_managed INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT 'work',
      actual_hours REAL NOT NULL DEFAULT 0,
      basecamp_time_entry_id TEXT NOT NULL DEFAULT '',
      start_time TEXT NOT NULL DEFAULT '',
      tracked_seconds INTEGER NOT NULL DEFAULT 0,
      timer_started_at TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_forecast_person_date ON forecast_tasks(person, task_date);

    CREATE TABLE IF NOT EXISTS forecast_planning (
      task_id TEXT PRIMARY KEY REFERENCES forecast_tasks(id) ON DELETE CASCADE,
      importance TEXT NOT NULL DEFAULT 'medium',
      deadline TEXT NOT NULL DEFAULT '',
      cadence TEXT NOT NULL DEFAULT 'once',
      hub_key TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS forecast_planning_hub ON forecast_planning(hub_key);

    CREATE TABLE IF NOT EXISTS forecast_subtasks (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      completed INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      basecamp_step_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES forecast_tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_forecast_subtasks_task ON forecast_subtasks(task_id);

    /* Each successful Basecamp timesheet write, dated the day it was logged
       (APP_TIME_ZONE). Day and week "logged" gauges sum this table so moving
       an unfinished task cannot steal hours from the day they were written. */
    CREATE TABLE IF NOT EXISTS forecast_time_logs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      person TEXT NOT NULL,
      logged_date TEXT NOT NULL,
      hours REAL NOT NULL,
      basecamp_time_entry_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES forecast_tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_forecast_time_logs_person_date
      ON forecast_time_logs(person, logged_date);
    CREATE INDEX IF NOT EXISTS idx_forecast_time_logs_task ON forecast_time_logs(task_id);

    /* Basecamp Schedule::Entry rows, cached locally.
       The API has no date filter and pages at 15, so the account's ~1,400
       entries take ~95 requests to sweep — far too slow to do on a page load.
       A background sync fills this table and the calendar reads it directly. */
    CREATE TABLE IF NOT EXISTS basecamp_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      client_id TEXT,
      client_name TEXT NOT NULL DEFAULT '',
      project_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      event_date TEXT NOT NULL,
      starts_at TEXT NOT NULL DEFAULT '',
      ends_at TEXT NOT NULL DEFAULT '',
      all_day INTEGER NOT NULL DEFAULT 1,
      participants TEXT NOT NULL DEFAULT '',
      app_url TEXT NOT NULL DEFAULT '',
      synced_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bcevents_date ON basecamp_events(event_date);

    /* Message-board threads that a client has posted or commented on, cached
       the same way and for the same reason: reading them live would be one
       request per project plus one per thread, on every page load.
       awaiting_reply is computed at sync time — see basecamp-messages.ts. */
    CREATE TABLE IF NOT EXISTS basecamp_client_messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      client_id TEXT,
      client_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      app_url TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      /* Most recent word from either side, so the report can age the thread
         and say who spoke last without re-reading every comment. */
      last_client_at TEXT NOT NULL DEFAULT '',
      last_team_at TEXT NOT NULL DEFAULT '',
      reply_count INTEGER NOT NULL DEFAULT 0,
      awaiting_reply INTEGER NOT NULL DEFAULT 0,
      preview TEXT NOT NULL DEFAULT '',
      synced_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bcmsg_awaiting
      ON basecamp_client_messages(awaiting_reply, last_client_at);

    CREATE TABLE IF NOT EXISTS forecast_notes (
      id TEXT PRIMARY KEY,
      person TEXT NOT NULL,
      week_start TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (person, week_start)
    );

    /* One pending undo per person+week after "Plan this week". Replaced on
       the next plan, cleared when it is applied. */
    CREATE TABLE IF NOT EXISTS forecast_plan_undos (
      id TEXT PRIMARY KEY,
      person TEXT NOT NULL,
      week_start TEXT NOT NULL,
      created_ids TEXT NOT NULL DEFAULT '[]',
      moved TEXT NOT NULL DEFAULT '[]',
      note_before TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (person, week_start)
    );

    CREATE TABLE IF NOT EXISTS client_okrs (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      objective TEXT NOT NULL,
      key_results TEXT NOT NULL DEFAULT '[]',
      target_date TEXT,
      status TEXT NOT NULL DEFAULT 'on_track',
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_okrs_client ON client_okrs(client_id);

    CREATE TABLE IF NOT EXISTS todos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      client_id TEXT,
      assignee TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      priority TEXT NOT NULL DEFAULT 'flexible',
      source TEXT NOT NULL DEFAULT 'manual',
      list_name TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS automation_links (
      flow_id TEXT PRIMARY KEY REFERENCES todos(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL,
      list_id TEXT NOT NULL,
      remote_id TEXT NOT NULL,
      remote_title TEXT NOT NULL,
      checked_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_todos_client ON todos(client_id);
    CREATE INDEX IF NOT EXISTS idx_todos_assignee ON todos(assignee);
    CREATE INDEX IF NOT EXISTS idx_todos_status ON todos(status);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      room TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT '',
      author_slug TEXT NOT NULL DEFAULT '',
      is_client INTEGER NOT NULL DEFAULT 0,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_room ON chat_messages(room, created_at);

    CREATE TABLE IF NOT EXISTS sops (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS training_posts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'marketing',
      body TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sentiment_checkins (
      id TEXT PRIMARY KEY,
      person TEXT NOT NULL,
      month TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 3,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (person, month)
    );

    CREATE TABLE IF NOT EXISTS hr_issues (
      id TEXT PRIMARY KEY,
      submitted_by TEXT NOT NULL DEFAULT '',
      anonymous INTEGER NOT NULL DEFAULT 0,
      subject TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS client_flags (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'yellow',
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      resolved INTEGER NOT NULL DEFAULT 0,
      resolved_by TEXT NOT NULL DEFAULT '',
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_flags_client ON client_flags(client_id);
    CREATE INDEX IF NOT EXISTS idx_flags_resolved ON client_flags(resolved);

    CREATE INDEX IF NOT EXISTS idx_training_created ON training_posts(created_at);
    CREATE INDEX IF NOT EXISTS idx_sentiment_month ON sentiment_checkins(month);
    CREATE INDEX IF NOT EXISTS idx_hr_status ON hr_issues(status);

    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'marketing',
      author TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      share_token TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS course_lessons (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      duration TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_lessons_course ON course_lessons(course_id);

    CREATE TABLE IF NOT EXISTS course_quiz_questions (
      id TEXT PRIMARY KEY,
      lesson_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      options TEXT NOT NULL DEFAULT '[]',
      correct_index INTEGER NOT NULL DEFAULT 0,
      explanation TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (lesson_id) REFERENCES course_lessons(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_lesson ON course_quiz_questions(lesson_id);

    CREATE TABLE IF NOT EXISTS onboarding_prospects (
      id TEXT PRIMARY KEY,
      ghl_opportunity_id TEXT NOT NULL,
      ghl_contact_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      contact_email TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      monetary_value REAL NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'triage',
      basecamp_project_id TEXT NOT NULL DEFAULT '',
      basecamp_project_created_at TEXT,
      welcome_email_sent_at TEXT,
      basecamp_client_added_at TEXT,
      team_notified_at TEXT,
      strategy_meeting_token TEXT,
      strategy_meeting_requested_at TEXT,
      strategy_meeting_at TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_onboard_prospect_opp ON onboarding_prospects(ghl_opportunity_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_onboard_prospect_meeting_token ON onboarding_prospects(strategy_meeting_token);

    CREATE TABLE IF NOT EXISTS onboarding_steps (
      id TEXT PRIMARY KEY,
      prospect_id TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'manual',
      action_key TEXT NOT NULL DEFAULT '',
      completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (prospect_id) REFERENCES onboarding_prospects(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_onboard_steps_prospect ON onboarding_steps(prospect_id);

    CREATE TABLE IF NOT EXISTS client_strategies (
      client_id TEXT PRIMARY KEY,
      positioning TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT '',
      goals TEXT NOT NULL DEFAULT '',
      channels TEXT NOT NULL DEFAULT '[]',
      cadence_notes TEXT NOT NULL DEFAULT '',
      plan_json TEXT NOT NULL DEFAULT '{}',
      onboarding_generated_at TEXT,
      recurring_generated_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_comments_campaign ON comments(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_versions_campaign ON campaign_versions(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_campaigns_token ON campaigns(magic_token);
    CREATE INDEX IF NOT EXISTS idx_emails_campaign ON campaign_emails(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_attachments_comment ON comment_attachments(comment_id);
    CREATE INDEX IF NOT EXISTS idx_attachments_campaign ON comment_attachments(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_replies_comment ON comment_replies(comment_id);
    CREATE INDEX IF NOT EXISTS idx_replies_campaign ON comment_replies(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_subjects_email ON email_subjects(email_id);
    CREATE INDEX IF NOT EXISTS idx_subjects_campaign ON email_subjects(campaign_id);

    CREATE TABLE IF NOT EXISTS whiteboard_folders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Untitled folder',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS whiteboard_boards (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Untitled board',
      folder_id TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      owner_slug TEXT NOT NULL DEFAULT '',
      scene_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS whiteboard_records (
      board_id TEXT NOT NULL,
      record_id TEXT NOT NULL,
      record_json TEXT NOT NULL DEFAULT '',
      deleted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (board_id, record_id),
      FOREIGN KEY (board_id) REFERENCES whiteboard_boards(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_wb_records_changes ON whiteboard_records(board_id, updated_at);

    CREATE TABLE IF NOT EXISTS whiteboard_members (
      board_id TEXT NOT NULL,
      user_slug TEXT NOT NULL,
      role TEXT NOT NULL,
      seen_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (board_id, user_slug),
      FOREIGN KEY (board_id) REFERENCES whiteboard_boards(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_wb_members_user ON whiteboard_members(user_slug);

    CREATE TABLE IF NOT EXISTS whiteboard_presence (
      board_id TEXT NOT NULL,
      user_slug TEXT NOT NULL,
      seen_at TEXT NOT NULL,
      PRIMARY KEY (board_id, user_slug),
      FOREIGN KEY (board_id) REFERENCES whiteboard_boards(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_wb_boards_owner ON whiteboard_boards(owner_slug);

    -- Lifecycle department: registry of every automation we run for a client,
    -- across platforms we have no API into.
    CREATE TABLE IF NOT EXISTS lifecycle_automations (
      id TEXT PRIMARY KEY,
      client_id TEXT,
      name TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'ghl',
      kind TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'live',
      account_ref TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      last_reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lc_auto_client ON lifecycle_automations(client_id);
    CREATE INDEX IF NOT EXISTS idx_lc_auto_status ON lifecycle_automations(status);

    -- Free-form notes, optionally pinned to a client.
    CREATE TABLE IF NOT EXISTS lifecycle_notes (
      id TEXT PRIMARY KEY,
      client_id TEXT,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lc_notes_client ON lifecycle_notes(client_id);

    -- Saved docs and design inspiration.
    CREATE TABLE IF NOT EXISTS lifecycle_links (
      id TEXT PRIMARY KEY,
      client_id TEXT,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'doc',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lc_links_client ON lifecycle_links(client_id);
    CREATE INDEX IF NOT EXISTS idx_lc_links_category ON lifecycle_links(category);

    -- Local overlay on a Skylead campaign: which client it belongs to, a
    -- per-campaign refresh interval, and when we last actually refreshed it.
    -- Skylead owns the stats; this table owns our opinion of them.
    CREATE TABLE IF NOT EXISTS lifecycle_campaign_meta (
      skylead_campaign_id INTEGER PRIMARY KEY,
      client_id TEXT,
      refresh_interval_days INTEGER,
      last_refreshed_at TEXT,
      muted INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Daily snapshot of each Skylead campaign's stats. Skylead only returns
    -- lifetime totals, so this is the only way to see a rate trending down
    -- rather than just sitting below a threshold. One row per campaign per day.
    CREATE TABLE IF NOT EXISTS lifecycle_campaign_stats (
      skylead_campaign_id INTEGER NOT NULL,
      captured_on TEXT NOT NULL,
      acceptance_rate REAL NOT NULL DEFAULT 0,
      response_rate REAL NOT NULL DEFAULT 0,
      open_rate REAL NOT NULL DEFAULT 0,
      connections_requested INTEGER NOT NULL DEFAULT 0,
      accepted INTEGER NOT NULL DEFAULT 0,
      messages_sent INTEGER NOT NULL DEFAULT 0,
      replies INTEGER NOT NULL DEFAULT 0,
      total_leads INTEGER NOT NULL DEFAULT 0,
      remaining_leads INTEGER NOT NULL DEFAULT 0,
      captured_at TEXT NOT NULL,
      PRIMARY KEY (skylead_campaign_id, captured_on)
    );

    CREATE INDEX IF NOT EXISTS idx_lc_stats_day ON lifecycle_campaign_stats(captured_on);

    -- The Deliverables board: one card per client per month. The card's
    -- column is always hand-set (drag or the status picker) so a page reload
    -- never fights a placement the person just made. Campaign-linked
    -- checklist rows are never stored here — they are read live off the
    -- campaigns table by client_id + created_at month, so that line of the
    -- card can never drift from the Campaigns tab. Only the extra, non-email
    -- deliverables (LinkedIn, SMS, landing pages, etc.) live in
    -- lifecycle_board_items.
    CREATE TABLE IF NOT EXISTS lifecycle_board_cards (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      period TEXT NOT NULL,
      column_key TEXT NOT NULL DEFAULT 'triage',
      sort_order INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      /* Removing a card dismisses it rather than deleting the row. The board
         re-seeds a card for every active client on load, so a hard delete
         would be undone the moment the page refreshed. */
      dismissed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (client_id, period),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_board_cards_period ON lifecycle_board_cards(period);

    CREATE TABLE IF NOT EXISTS lifecycle_board_items (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      label TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (card_id) REFERENCES lifecycle_board_cards(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_board_items_card ON lifecycle_board_items(card_id);

    -- Taking a client off the Deliverables board is a standing decision, not a
    -- one-month edit: once they are off, they stay off every month from there
    -- on. Dismissing card rows alone cannot express that, because months in the
    -- future have no rows yet and would be re-seeded the first time someone
    -- opened them. One row per removed client, holding the month the removal
    -- takes effect from. Putting the client back deletes the row.
    CREATE TABLE IF NOT EXISTS lifecycle_board_removals (
      client_id TEXT PRIMARY KEY,
      from_period TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    -- Account-level Lifecycle strategy & playbook data: brand guidelines,
    -- ICPs, offers, opt-in methods, campaign calendar, testing calendar,
    -- and A/B testing log with results.
    CREATE TABLE IF NOT EXISTS lifecycle_account_brand (
      client_id TEXT PRIMARY KEY,
      voice_tone TEXT NOT NULL DEFAULT '',
      colors TEXT NOT NULL DEFAULT '',
      fonts TEXT NOT NULL DEFAULT '',
      logo_assets_url TEXT NOT NULL DEFAULT '',
      dos_and_donts TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL DEFAULT '',
      reply_to_email TEXT NOT NULL DEFAULT '',
      footer_notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS lifecycle_account_icps (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      name TEXT NOT NULL,
      pain_points TEXT NOT NULL DEFAULT '',
      desires TEXT NOT NULL DEFAULT '',
      objections TEXT NOT NULL DEFAULT '',
      triggers TEXT NOT NULL DEFAULT '',
      messaging_angle TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_lc_icps_client ON lifecycle_account_icps(client_id);

    CREATE TABLE IF NOT EXISTS lifecycle_account_offers (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      name TEXT NOT NULL,
      offer_type TEXT NOT NULL DEFAULT 'core',
      details TEXT NOT NULL DEFAULT '',
      promo_code TEXT NOT NULL DEFAULT '',
      cta_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_lc_offers_client ON lifecycle_account_offers(client_id);

    CREATE TABLE IF NOT EXISTS lifecycle_account_opt_ins (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      name TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'popup',
      incentive TEXT NOT NULL DEFAULT '',
      destination_list TEXT NOT NULL DEFAULT '',
      conversion_rate TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'live',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_lc_opt_ins_client ON lifecycle_account_opt_ins(client_id);

    CREATE TABLE IF NOT EXISTS lifecycle_account_calendar_items (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      calendar_kind TEXT NOT NULL DEFAULT 'campaign',
      title TEXT NOT NULL,
      planned_date TEXT NOT NULL DEFAULT '',
      audience_or_target TEXT NOT NULL DEFAULT '',
      offer_or_variable TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_lc_cal_client ON lifecycle_account_calendar_items(client_id, calendar_kind);

    CREATE TABLE IF NOT EXISTS lifecycle_account_ab_tests (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      title TEXT NOT NULL,
      campaign_or_flow TEXT NOT NULL DEFAULT '',
      variable TEXT NOT NULL DEFAULT 'subject_line',
      hypothesis TEXT NOT NULL DEFAULT '',
      variant_a TEXT NOT NULL DEFAULT '',
      variant_b TEXT NOT NULL DEFAULT '',
      metric TEXT NOT NULL DEFAULT 'open_rate',
      result_a TEXT NOT NULL DEFAULT '',
      result_b TEXT NOT NULL DEFAULT '',
      winner TEXT NOT NULL DEFAULT 'pending',
      takeaway TEXT NOT NULL DEFAULT '',
      tested_on TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_lc_ab_client ON lifecycle_account_ab_tests(client_id);

    -- Login accounts. The roster itself still lives in code (admin-people.ts,
    -- people.ts) because client components import it at module scope; this
    -- table owns credentials and identity only, and is seeded from those
    -- arrays on boot. Passwords are scrypt hashes (see ./password.ts), never
    -- plaintext and never env vars.
    CREATE TABLE IF NOT EXISTS users (
      slug TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      email TEXT,
      -- 'owner' issues a null-person admin session (preserving every existing
      -- owner check); 'admin' and 'forecast' map to the two session roles.
      role TEXT NOT NULL DEFAULT 'forecast',
      password_hash TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      invite_token TEXT,
      invite_expires_at TEXT,
      password_set_at TEXT,
      last_login_at TEXT,
      -- Two-factor. The secret is encrypted (see ./secrets) and lives in
      -- totp_pending_secret until a first code proves the app was set up
      -- correctly, at which point it moves to totp_secret. Keeping the two
      -- apart means an abandoned enrollment can never lock anybody out.
      totp_secret TEXT,
      totp_pending_secret TEXT,
      totp_confirmed_at TEXT,
      -- Highest counter already used, so a code cannot be replayed inside the
      -- window it is still valid for.
      totp_last_counter INTEGER NOT NULL DEFAULT 0,
      -- JSON array of sha256 hashes. See ./totp for why not scrypt.
      totp_backup_codes TEXT NOT NULL DEFAULT '[]',
      -- Set once someone has finished onboarding: password, 2FA, Basecamp.
      setup_completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* One Basecamp identity per person, so a todo completed or an hour logged
       from Forecast is attributed to them in Basecamp rather than to whoever
       connected the app. Tokens are encrypted (see ./secrets); the service
       connection in app_settings stays for system-initiated work like approval
       cards and scheduled reminders, which have no signed-in user. */
    CREATE TABLE IF NOT EXISTS basecamp_connections (
      person TEXT PRIMARY KEY,
      bc_person_id INTEGER NOT NULL,
      bc_name TEXT NOT NULL DEFAULT '',
      bc_email TEXT NOT NULL DEFAULT '',
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL DEFAULT 0,
      connected_at TEXT NOT NULL,
      -- Last refresh failure, so the UI can say "reconnect" instead of silently
      -- degrading to the service token.
      last_error TEXT
    );

    /* One Google Calendar identity per person. Writes always use that person's
       token — never a shared app token — so a meeting booked from Forecast
       appears on their calendar, not a mascot account. */
    CREATE TABLE IF NOT EXISTS google_connections (
      person TEXT PRIMARY KEY,
      google_email TEXT NOT NULL DEFAULT '',
      google_name TEXT NOT NULL DEFAULT '',
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL DEFAULT 0,
      connected_at TEXT NOT NULL,
      last_error TEXT,
      last_pulled_at TEXT NOT NULL DEFAULT ''
    );

    /* Per-person access overrides.

       Absence is the normal state. A person with no rows here gets exactly the
       access their role always gave them (see defaultAllowed in ./access), so
       this table only ever records a decision the owner actually made. That
       keeps the shipped defaults readable in code rather than smeared across
       rows nobody remembers writing.

       allowed is 0 or 1 rather than a delete-on-off, because "the owner turned
       this off" and "the owner never said" have to stay different: the first
       must beat a permissive default, the second must follow it. */
    CREATE TABLE IF NOT EXISTS user_access (
      person TEXT NOT NULL,
      capability TEXT NOT NULL,
      allowed INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (person, capability)
    );

    /* Whose forecast a person may open, one row per pairing.

       Separate from user_access because the answer is a set of people, not a
       yes or no, and the roster it points at changes. subject '*' means every
       person, which is what an admin has always had; an empty set means their
       own only. */
    CREATE TABLE IF NOT EXISTS user_forecast_access (
      person TEXT NOT NULL,
      subject TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (person, subject)
    );

    /* Which kinds of review package a person sees on Campaigns.

       Absence means follow the role default (TEAM_FOCUS / campaignKindFor).
       kind 'all' means every asset kind; 'blog' and 'interactive' narrow the
       list the same way the SEO and form/quiz scopes do. */
    CREATE TABLE IF NOT EXISTS user_campaign_kind (
      person TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS social_batches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      client_name TEXT NOT NULL DEFAULT '',
      client_id TEXT,
      sprout_url TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      created_by TEXT NOT NULL DEFAULT '',
      qa_assignee TEXT NOT NULL DEFAULT '',
      qa_by TEXT,
      qa_at TEXT,
      qa_todo_id TEXT,
      qa_todo_url TEXT,
      qa_project_id TEXT,
      approved_at TEXT,
      approved_by TEXT,
      approved_by_slug TEXT,
      signoff_step_id TEXT,
      issue_tag TEXT NOT NULL DEFAULT '',
      issue_note TEXT NOT NULL DEFAULT '',
      review_token TEXT NOT NULL DEFAULT '',
      qa_assignee_slug TEXT NOT NULL DEFAULT '',
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_social_batches_client ON social_batches(client_id);
    CREATE INDEX IF NOT EXISTS idx_social_batches_status ON social_batches(status);

    CREATE TABLE IF NOT EXISTS social_posts (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      title TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT '',
      go_live_on TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      qa_by TEXT,
      qa_at TEXT,
      signed_off_by TEXT,
      signed_off_at TEXT,
      issue_tag TEXT NOT NULL DEFAULT '',
      issue_note TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES social_batches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_social_posts_batch ON social_posts(batch_id);
    CREATE INDEX IF NOT EXISTS idx_social_posts_issue ON social_posts(issue_tag);

    CREATE TABLE IF NOT EXISTS social_qa_reviews (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      author_slug TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      feedback TEXT NOT NULL DEFAULT '',
      checklist_json TEXT NOT NULL DEFAULT '{}',
      bc_comment_url TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES social_batches(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_social_qa_reviews_batch ON social_qa_reviews(batch_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite
      ON users(invite_token) WHERE invite_token IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email
      ON users(email) WHERE email IS NOT NULL;

    /* Private notes for the signed-in person. owner is a users.slug. No
       foreign key: tests and a half-seeded database still have to be able to
       write a row, and the queries always filter by owner themselves. */
    CREATE TABLE IF NOT EXISTS personal_notes (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_personal_notes_owner
      ON personal_notes(owner, pinned, updated_at);
      `);
    } catch (err) {
      console.error(
        "[db] Schema bootstrap failed; continuing with column migrations.",
        err
      );
    }
    migrate(database);
    seedUsers(database);
    grantKristineCampaignEditing(database);
    seedSnapshotDepartments(database);
  } catch (err) {
    database.close();
    throw err;
  }
  db = database;
  return db;
}

function tableColumns(database: Database.Database, table: string): string[] {
  return (
    database.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>
  ).map((c) => c.name);
}

const INTERNAL_REVIEW_ASSIGNEE_BACKFILL_KEY = "internal_review_assignee_backfill_v1";

/**
 * Fill blank campaign assignees from internal-review to-dos already on the desk.
 * Newest to-do wins. A to-do with no assignee, or any other source, is ignored.
 * An assignee already stored on the campaign is left alone.
 * Recorded in app_settings so later boots, including the second bundled copy
 * of this module, do not scan the table again.
 */
function backfillInternalReviewAssignees(database: Database.Database) {
  if (!tableColumns(database, "campaigns").includes("internal_review_assignee")) return;
  if (!tableColumns(database, "app_settings").includes("key")) return;
  const done = database
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(INTERNAL_REVIEW_ASSIGNEE_BACKFILL_KEY) as { value: string } | undefined;
  if (done?.value) return;

  const todoCols = tableColumns(database, "todos");
  if (
    todoCols.includes("assignee") &&
    todoCols.includes("notes") &&
    todoCols.includes("source") &&
    todoCols.includes("created_at")
  ) {
    const todos = database
      .prepare(
        `SELECT assignee, notes FROM todos
          WHERE source = 'internal_review' AND assignee != ''
          ORDER BY created_at DESC`
      )
      .all() as Array<{ assignee: string; notes: string }>;
    const assigneeByCampaign = new Map<string, string>();
    for (const todo of todos) {
      for (const match of (todo.notes || "").matchAll(/\/admin\/campaigns\/([A-Za-z0-9_-]+)/g)) {
        const id = match[1];
        if (!assigneeByCampaign.has(id)) assigneeByCampaign.set(id, todo.assignee);
      }
    }
    const update = database.prepare(
      `UPDATE campaigns
          SET internal_review_assignee = ?
        WHERE id = ?
          AND IFNULL(internal_review_assignee, '') = ''`
    );
    const apply = database.transaction(() => {
      for (const [id, assignee] of assigneeByCampaign) update.run(assignee, id);
    });
    apply();
  }

  const stamp = nowIso();
  database
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(INTERNAL_REVIEW_ASSIGNEE_BACKFILL_KEY, stamp, stamp);
}

const INTERNAL_REVISION_AUTHORS_BACKFILL_KEY = "internal_revision_authors_backfill_v1";

/**
 * One pass over internal review comments. The author name is the only history
 * those rows have. A name that uniquely matches Cassidy, Kyle Morris, or Luis
 * is stored on the campaign. Anything else is skipped, including a bare "Kyle".
 * Stamped so the next boot, including a second bundled copy of this module,
 * does not scan comments again.
 */
function backfillInternalRevisionAuthors(database: Database.Database) {
  if (!tableColumns(database, "campaigns").includes("internal_revision_authors")) return;
  if (!tableColumns(database, "app_settings").includes("key")) return;
  const done = database
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(INTERNAL_REVISION_AUTHORS_BACKFILL_KEY) as { value: string } | undefined;
  if (done?.value) return;

  const authorsByCampaign = new Map<string, string[]>();
  const add = (campaignId: string, authorName: string) => {
    const slug = accountManagerSlugFromReviewerName(authorName);
    if (!slug || !campaignId) return;
    const list = authorsByCampaign.get(campaignId) || [];
    if (!list.includes(slug)) list.push(slug);
    authorsByCampaign.set(campaignId, list);
  };

  const commentCols = tableColumns(database, "comments");
  if (commentCols.includes("campaign_id") && commentCols.includes("author_name")) {
    const hasChannel = commentCols.includes("channel");
    const comments = database
      .prepare(
        hasChannel
          ? `SELECT campaign_id, author_name FROM comments
              WHERE channel = 'internal' OR channel IS NULL OR channel = ''`
          : `SELECT campaign_id, author_name FROM comments`
      )
      .all() as Array<{ campaign_id: string; author_name: string }>;
    for (const row of comments) add(row.campaign_id, row.author_name);
  }

  const replyCols = tableColumns(database, "comment_replies");
  if (
    replyCols.includes("campaign_id") &&
    replyCols.includes("author_name") &&
    replyCols.includes("comment_id") &&
    replyCols.includes("is_admin") &&
    commentCols.includes("id") &&
    commentCols.includes("channel")
  ) {
    const replies = database
      .prepare(
        `SELECT r.campaign_id, r.author_name
           FROM comment_replies r
           JOIN comments c ON c.id = r.comment_id
          WHERE r.is_admin = 0
            AND (c.channel = 'internal' OR c.channel IS NULL OR c.channel = '')`
      )
      .all() as Array<{ campaign_id: string; author_name: string }>;
    for (const row of replies) add(row.campaign_id, row.author_name);
  }

  const currentRows = database
    .prepare(
      `SELECT id, IFNULL(internal_revision_authors, '') AS authors FROM campaigns`
    )
    .all() as Array<{ id: string; authors: string }>;
  const current = new Map(currentRows.map((row) => [row.id, row.authors]));
  const write = database.prepare(
    `UPDATE campaigns SET internal_revision_authors = ? WHERE id = ?`
  );
  const stamp = nowIso();
  const apply = database.transaction(() => {
    for (const [id, slugs] of authorsByCampaign) {
      if (!current.has(id)) continue;
      let merged = current.get(id) || "";
      for (const slug of slugs) merged = withRevisionAuthor(merged, slug);
      if (merged !== (current.get(id) || "")) write.run(merged, id);
    }
    database
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(INTERNAL_REVISION_AUTHORS_BACKFILL_KEY, stamp, stamp);
  });
  apply();
}

const INTERNAL_APPROVED_BY_BACKFILL_KEY = "internal_approved_by_backfill_v1";

/**
 * One pass over campaigns that are still internally approved. approved_by is
 * a display name and is wiped when the status moves on, so this only fills
 * rows whose channel is still internal. A name that uniquely matches Cassidy,
 * Kyle Morris, or Luis is stored. Stamped so the next boot does not scan again.
 */
function backfillInternalApprovers(database: Database.Database) {
  if (!tableColumns(database, "campaigns").includes("internal_approved_by")) return;
  if (!tableColumns(database, "app_settings").includes("key")) return;
  const done = database
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(INTERNAL_APPROVED_BY_BACKFILL_KEY) as { value: string } | undefined;
  if (done?.value) return;

  const cols = tableColumns(database, "campaigns");
  const rows =
    cols.includes("approved_by") && cols.includes("approved_channel")
      ? (database
          .prepare(
            `SELECT id,
                    IFNULL(approved_by, '') AS approved_by,
                    IFNULL(approved_at, '') AS approved_at,
                    IFNULL(internal_approved_by, '') AS internal_approved_by
               FROM campaigns
              WHERE approved_channel = 'internal'`
          )
          .all() as Array<{
          id: string;
          approved_by: string;
          approved_at: string;
          internal_approved_by: string;
        }>)
      : [];

  const write = database.prepare(
    `UPDATE campaigns
        SET internal_approved_by = ?,
            internal_approved_at = CASE
              WHEN IFNULL(internal_approved_at, '') = '' THEN ?
              ELSE internal_approved_at
            END
      WHERE id = ?`
  );
  const stamp = nowIso();
  const apply = database.transaction(() => {
    for (const row of rows) {
      const slug = accountManagerSlugFromReviewerName(row.approved_by);
      if (!slug) continue;
      const merged = withRevisionAuthor(row.internal_approved_by, slug);
      if (merged === (row.internal_approved_by || "")) continue;
      write.run(merged, row.approved_at || stamp, row.id);
    }
    database
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(INTERNAL_APPROVED_BY_BACKFILL_KEY, stamp, stamp);
  });
  apply();
}

const INTERNAL_REVIEW_VISIBILITY_BACKFILL_V2_KEY = "internal_review_visibility_backfill_v2";

const INTERNAL_LOOP_STATUSES = new Set([
  "internal_review",
  "revisions_made",
  "needs_revisions_internal",
]);

/**
 * The first assignee pass only copied a desk to-do whose notes contained the
 * admin campaign URL, and it stored the assignee text unchanged. The author
 * pass skipped "Reviewer" and Michael. Campaigns Michael moved to Revisions
 * made therefore have neither signal, even when the client's owner is Cassidy.
 *
 * One pass: normalize a stored name to the account-manager slug, fill a blank
 * assignee from an internal-review to-do (admin link or review link), and,
 * when both signals are still blank, copy the client owner onto internal-loop
 * campaigns. Stamped so the next boot does not scan again.
 */
function backfillInternalReviewVisibilityV2(database: Database.Database) {
  const campaignCols = tableColumns(database, "campaigns");
  if (!campaignCols.includes("internal_review_assignee")) return;
  if (!campaignCols.includes("internal_revision_authors")) return;
  if (!tableColumns(database, "app_settings").includes("key")) return;
  const done = database
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(INTERNAL_REVIEW_VISIBILITY_BACKFILL_V2_KEY) as { value: string } | undefined;
  if (done?.value) return;

  const hasMagic = campaignCols.includes("magic_token");
  const hasExternal = campaignCols.includes("external_token");
  const hasClient = campaignCols.includes("client_id");
  const campaigns = database
    .prepare(
      `SELECT id,
              IFNULL(status, '') AS status,
              IFNULL(internal_review_assignee, '') AS assignee,
              IFNULL(internal_revision_authors, '') AS authors
              ${hasMagic ? ", IFNULL(magic_token, '') AS magic_token" : ", '' AS magic_token"}
              ${hasExternal ? ", IFNULL(external_token, '') AS external_token" : ", '' AS external_token"}
              ${hasClient ? ", IFNULL(client_id, '') AS client_id" : ", '' AS client_id"}
         FROM campaigns`
    )
    .all() as Array<{
    id: string;
    status: string;
    assignee: string;
    authors: string;
    magic_token: string;
    external_token: string;
    client_id: string;
  }>;

  const ownerByClient = new Map<string, string>();
  const clientCols = tableColumns(database, "rev_clients");
  if (clientCols.includes("id") && clientCols.includes("account_manager")) {
    const clients = database
      .prepare(`SELECT id, IFNULL(account_manager, '') AS account_manager FROM rev_clients`)
      .all() as Array<{ id: string; account_manager: string }>;
    for (const client of clients) ownerByClient.set(client.id, client.account_manager);
  }

  const idByToken = new Map<string, string>();
  for (const campaign of campaigns) {
    if (campaign.magic_token) idByToken.set(campaign.magic_token, campaign.id);
    if (campaign.external_token) idByToken.set(campaign.external_token, campaign.id);
  }

  const assigneeFromTodo = new Map<string, string>();
  const todoCols = tableColumns(database, "todos");
  if (
    todoCols.includes("assignee") &&
    todoCols.includes("notes") &&
    todoCols.includes("source") &&
    todoCols.includes("created_at")
  ) {
    const todos = database
      .prepare(
        `SELECT assignee, notes FROM todos
          WHERE source = 'internal_review' AND IFNULL(assignee, '') != ''
          ORDER BY created_at DESC`
      )
      .all() as Array<{ assignee: string; notes: string }>;
    const remember = (id: string, assignee: string) => {
      if (!id || assigneeFromTodo.has(id)) return;
      const slug =
        accountManagerSlugFromReviewerName(assignee) ||
        accountManagerSlugFromOwner(assignee) ||
        assignee.trim();
      if (slug) assigneeFromTodo.set(id, slug);
    };
    for (const todo of todos) {
      const notes = todo.notes || "";
      for (const match of notes.matchAll(/\/admin\/campaigns\/([A-Za-z0-9_-]+)/g)) {
        remember(match[1], todo.assignee);
      }
      for (const match of notes.matchAll(/\/review\/([A-Za-z0-9_-]+)/g)) {
        const id = idByToken.get(match[1]);
        if (id) remember(id, todo.assignee);
      }
    }
  }

  const write = database.prepare(
    `UPDATE campaigns SET internal_review_assignee = ? WHERE id = ?`
  );
  const stamp = nowIso();
  const apply = database.transaction(() => {
    for (const campaign of campaigns) {
      let next = campaign.assignee.trim();
      const normalized =
        accountManagerSlugFromReviewerName(next) ||
        (isCampaignAccountManagerSlug(next) ? next : accountManagerSlugFromOwner(next));
      if (normalized && isCampaignAccountManagerSlug(normalized)) next = normalized;
      if (!next) {
        const fromTodo = assigneeFromTodo.get(campaign.id) || "";
        if (fromTodo) next = fromTodo;
      }
      if (
        !next &&
        !campaign.authors.trim() &&
        INTERNAL_LOOP_STATUSES.has(campaign.status) &&
        campaign.client_id
      ) {
        next = accountManagerSlugFromOwner(ownerByClient.get(campaign.client_id) || "") || "";
      }
      if (next && next !== campaign.assignee) write.run(next, campaign.id);
    }
    database
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(INTERNAL_REVIEW_VISIBILITY_BACKFILL_V2_KEY, stamp, stamp);
  });
  apply();
}

function migrate(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS klaviyo_revenue_cache (
      cache_key TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );
  `);

  // The very first cut of the onboarding board was client_id-based and shipped
  // for a few hours with nothing ever added to it before the prospect-based
  // rebuild. Safe to drop and recreate in the new shape rather than migrate
  // real data that never existed.
  const onboardingStepCols = tableColumns(database, "onboarding_steps");
  if (onboardingStepCols.length && onboardingStepCols.includes("client_id")) {
    database.exec(`DROP TABLE onboarding_steps`);
    database.exec(`
      CREATE TABLE onboarding_steps (
        id TEXT PRIMARY KEY,
        prospect_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'manual',
        action_key TEXT NOT NULL DEFAULT '',
        completed INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (prospect_id) REFERENCES onboarding_prospects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_onboard_steps_prospect ON onboarding_steps(prospect_id);
    `);
  }

  const campaignCols = tableColumns(database, "campaigns");
  if (!campaignCols.includes("star_rating")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN star_rating INTEGER`);
  }
  if (!campaignCols.includes("archived_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN archived_at TEXT`);
  }
  if (!campaignCols.includes("audience")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN audience TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!campaignCols.includes("approved_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN approved_at TEXT`);
    // Backfill from updated_at for campaigns that are already approved, so
    // pre-existing approvals still land in a sensible month folder.
    database.exec(
      `UPDATE campaigns SET approved_at = updated_at WHERE status = 'approved' AND approved_at IS NULL`
    );
  }
  if (!campaignCols.includes("approved_by")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN approved_by TEXT`);
  }
  if (!campaignCols.includes("approved_channel")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN approved_channel TEXT`);
  }
  if (!campaignCols.includes("external_token")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN external_token TEXT`);
  }
  const campaignsMissingExternalToken = database
    .prepare(`SELECT id FROM campaigns WHERE external_token IS NULL`)
    .all() as Array<{ id: string }>;
  if (campaignsMissingExternalToken.length) {
    const setExternalToken = database.prepare(
      `UPDATE campaigns SET external_token = ? WHERE id = ?`
    );
    for (const row of campaignsMissingExternalToken) {
      setExternalToken.run(nanoid(24), row.id);
    }
  }

  if (!campaignCols.includes("client_id")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN client_id TEXT`);
  }
  if (!campaignCols.includes("basecamp_card_id")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN basecamp_card_id TEXT`);
  }
  if (!campaignCols.includes("basecamp_card_url")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN basecamp_card_url TEXT`);
  }
  if (!campaignCols.includes("basecamp_approval_revision")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN basecamp_approval_revision TEXT`
    );
  }
  if (!campaignCols.includes("basecamp_approval_sent_at")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN basecamp_approval_sent_at TEXT`
    );
  }
  // Existing packages that already reached the client never stored the stamp.
  // Fill it here, not in the CREATE TABLE block: that block does not alter a
  // live database, and a failure there used to stop the rest of startup.
  backfillDeliverableMetStamps(database);
  // The due date last put on the Deliverables card, so the send form opens on
  // what was actually sent rather than blank.
  if (!campaignCols.includes("basecamp_due_on")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN basecamp_due_on TEXT`);
  }
  if (!campaignCols.includes("approval_thank_you_due_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN approval_thank_you_due_at TEXT`);
  }
  if (!campaignCols.includes("approval_thank_you_sent_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN approval_thank_you_sent_at TEXT`);
  }
  if (!campaignCols.includes("basecamp_followup_count")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN basecamp_followup_count INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!campaignCols.includes("basecamp_followup_last_at")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN basecamp_followup_last_at TEXT`
    );
  }
  if (!campaignCols.includes("presentation")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN presentation TEXT NOT NULL DEFAULT 'package'`
    );
  }
  if (!campaignCols.includes("trigger_label")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN trigger_label TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!campaignCols.includes("trigger_kind")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN trigger_kind TEXT NOT NULL DEFAULT 'custom'`
    );
  }
  if (!campaignCols.includes("trigger_form_format")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN trigger_form_format TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!campaignCols.includes("trigger_form_html")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN trigger_form_html TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!campaignCols.includes("trigger_form_media_url")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN trigger_form_media_url TEXT`
    );
  }
  if (!campaignCols.includes("logged_off_app")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN logged_off_app INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!campaignCols.includes("board_period")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN board_period TEXT`);
  }
  if (!campaignCols.includes("scheduled_send_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN scheduled_send_at TEXT`);
  }
  if (!campaignCols.includes("scheduled_send_id")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN scheduled_send_id TEXT`);
  }
  if (!campaignCols.includes("internal_review_todo_id")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN internal_review_todo_id TEXT`);
  }
  if (!campaignCols.includes("internal_review_todo_url")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN internal_review_todo_url TEXT`);
  }
  if (!campaignCols.includes("internal_review_sent_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN internal_review_sent_at TEXT`);
  }
  if (!campaignCols.includes("internal_review_assignee")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN internal_review_assignee TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!campaignCols.includes("internal_revision_authors")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN internal_revision_authors TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!campaignCols.includes("internal_approved_by")) {
    database.exec(
      `ALTER TABLE campaigns ADD COLUMN internal_approved_by TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!campaignCols.includes("internal_approved_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN internal_approved_at TEXT`);
  }
  // One pass over internal-review to-dos. The previous statement was a
  // correlated LIKE across every campaign and every to-do, and Next bundles
  // this module more than once, so boot ran that scan twice before it could
  // answer /api/health. Railway gives that 30 seconds.
  backfillInternalReviewAssignees(database);
  // Same rule for who left revisions: one stamped pass, then never again.
  backfillInternalRevisionAuthors(database);
  // Who internally approved, when that name is still on the row. One stamped pass.
  backfillInternalApprovers(database);
  // Revisions made with no assignee and no revision author. One stamped pass.
  backfillInternalReviewVisibilityV2(database);
  if (!campaignCols.includes("approval_nudge_last_at")) {
    database.exec(`ALTER TABLE campaigns ADD COLUMN approval_nudge_last_at TEXT`);
  }
  // Existing internal reviews have no send timestamp. Age them from last edit
  // rather than treating them as brand new the day this column shipped.
  database.exec(
    `UPDATE campaigns
        SET internal_review_sent_at = updated_at
      WHERE status = 'internal_review'
        AND internal_review_sent_at IS NULL`
  );
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_campaigns_scheduled_due
       ON campaigns(status, scheduled_send_at)`
  );
  // Best-effort backfill by exact name match — only fills rows still unset,
  // so it's safe to run on every boot and never clobbers a manually-set link.
  database.exec(
    `UPDATE campaigns SET client_id = (
       SELECT id FROM rev_clients WHERE rev_clients.name = campaigns.client_name
     )
     WHERE client_id IS NULL AND client_name IS NOT NULL AND client_name != ''
       AND EXISTS (SELECT 1 FROM rev_clients WHERE rev_clients.name = campaigns.client_name)`
  );
  database.exec(`CREATE INDEX IF NOT EXISTS idx_campaigns_client ON campaigns(client_id)`);

  const commentCols = tableColumns(database, "comments");
  if (!commentCols.includes("email_id")) {
    database.exec(`ALTER TABLE comments ADD COLUMN email_id TEXT`);
  }
  if (!commentCols.includes("channel")) {
    database.exec(
      `ALTER TABLE comments ADD COLUMN channel TEXT NOT NULL DEFAULT 'internal'`
    );
  }
  if (!commentCols.includes("quote_text")) {
    database.exec(`ALTER TABLE comments ADD COLUMN quote_text TEXT`);
  }
  if (!commentCols.includes("quote_ordinal")) {
    database.exec(`ALTER TABLE comments ADD COLUMN quote_ordinal INTEGER`);
  }

  const versionCols = tableColumns(database, "campaign_versions");
  if (!versionCols.includes("email_id")) {
    database.exec(`ALTER TABLE campaign_versions ADD COLUMN email_id TEXT`);
  }

  const emailCols = tableColumns(database, "campaign_emails");
  if (!emailCols.includes("approved_at")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN approved_at TEXT`);
  }
  if (!emailCols.includes("approved_by")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN approved_by TEXT`);
  }
  if (!emailCols.includes("approved_channel")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN approved_channel TEXT`);
  }
  if (!emailCols.includes("kind")) {
    database.exec(
      `ALTER TABLE campaign_emails ADD COLUMN kind TEXT NOT NULL DEFAULT 'email'`
    );
  }
  if (!emailCols.includes("chosen_subject_id")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN chosen_subject_id TEXT`);
  }
  if (!emailCols.includes("purpose")) {
    database.exec(
      `ALTER TABLE campaign_emails ADD COLUMN purpose TEXT NOT NULL DEFAULT ''`
    );
  }
  if (!emailCols.includes("body_format")) {
    database.exec(
      `ALTER TABLE campaign_emails ADD COLUMN body_format TEXT NOT NULL DEFAULT 'html'`
    );
  }
  if (!emailCols.includes("media_url")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN media_url TEXT`);
  }
  if (!emailCols.includes("delay_ms")) {
    database.exec(
      `ALTER TABLE campaign_emails ADD COLUMN delay_ms INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (!emailCols.includes("scheduled_send_at")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN scheduled_send_at TEXT`);
  }
  if (!emailCols.includes("ghl_schedule_id")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN ghl_schedule_id TEXT`);
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS campaign_flow_steps (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      parent_id TEXT,
      branch TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      step_type TEXT NOT NULL,
      delay_ms INTEGER NOT NULL DEFAULT 0,
      email_id TEXT,
      condition_kind TEXT NOT NULL DEFAULT 'custom',
      condition_label TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_id) REFERENCES campaign_flow_steps(id) ON DELETE CASCADE,
      FOREIGN KEY (email_id) REFERENCES campaign_emails(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_flow_campaign ON campaign_flow_steps(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_flow_parent ON campaign_flow_steps(parent_id);
  `);

  const revClientCols = tableColumns(database, "rev_clients");
  if (revClientCols.length && !revClientCols.includes("snapshot_token")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN snapshot_token TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("color_week")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN color_week TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("production_cadence")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN production_cadence TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("last_production_date")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN last_production_date TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("schedule_token")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN schedule_token TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("dashboard_token")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN dashboard_token TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("tier")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN tier TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("calendar_token")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN calendar_token TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("calendar_approved_at")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN calendar_approved_at TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("calendar_approved_by")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN calendar_approved_by TEXT`);
  }
  // The board's landing column became Triage, so every client starts parked
  // there and is pulled into Next Up deliberately. Cards created under the old
  // default that nobody has touched (created_at still equals updated_at) move
  // across; anything someone actually placed in Next Up stays put.
  const boardCardCols = tableColumns(database, "lifecycle_board_cards");
  if (boardCardCols.length && !boardCardCols.includes("dismissed")) {
    database.exec(
      `ALTER TABLE lifecycle_board_cards ADD COLUMN dismissed INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (boardCardCols.length) {
    database.exec(
      `UPDATE lifecycle_board_cards
          SET column_key = 'triage'
        WHERE column_key = 'next_up' AND created_at = updated_at`
    );
  }

  if (revClientCols.length && !revClientCols.includes("monthly_email_quota")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN monthly_email_quota INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (revClientCols.length && !revClientCols.includes("lifecycle_launch_date")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN lifecycle_launch_date TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("snapshot_launch_date")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN snapshot_launch_date TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("lifecycle_email_platform")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN lifecycle_email_platform TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("contract_start")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN contract_start TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("contract_end")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN contract_end TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("blackout_dates")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN blackout_dates TEXT NOT NULL DEFAULT '[]'`
    );
  }
  if (revClientCols.length && !revClientCols.includes("contact_name")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN contact_name TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("contact_email")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN contact_email TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("contact_phone")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN contact_phone TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("production_enrolled")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN production_enrolled INTEGER NOT NULL DEFAULT 1`
    );
    // Start with only clients that have a color week + cadence enrolled, so the
    // scheduler doesn't show revenue-only accounts.
    database.exec(
      `UPDATE rev_clients SET production_enrolled = 0 WHERE color_week = '' OR production_cadence = ''`
    );
  }
  const videographerCols = tableColumns(database, "videographers");
  if (
    videographerCols.length &&
    !videographerCols.includes("unavailable_weekdays")
  ) {
    database.exec(
      `ALTER TABLE videographers ADD COLUMN unavailable_weekdays TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("basecamp_contact_id")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN basecamp_contact_id INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (revClientCols.length && !revClientCols.includes("status_override")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN status_override TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("outreach_paused")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN outreach_paused INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (revClientCols.length && !revClientCols.includes("poc")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN poc TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("account_manager")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN account_manager TEXT NOT NULL DEFAULT ''`
    );
  }
  // Email Team owner. Empty means unassigned. Kept out of the CREATE TABLE
  // block: that block does not alter a live database.
  if (revClientCols.length && !revClientCols.includes("email_owner")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN email_owner TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length) {
    database.exec(
      `CREATE INDEX IF NOT EXISTS idx_rev_clients_email_owner ON rev_clients(email_owner)`
    );
  }
  if (revClientCols.length && !revClientCols.includes("basecamp_project_id")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN basecamp_project_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("videographer_id")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN videographer_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("website")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN website TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("logo_path")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN logo_path TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("sentiment_override")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN sentiment_override TEXT NOT NULL DEFAULT ''`
    );
  }
  if (revClientCols.length && !revClientCols.includes("onboarding_stage")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN onboarding_stage TEXT NOT NULL DEFAULT ''`
    );
  }
  // Archive hides a client who stopped working with the agency. Additive and
  // reversible: unarchive sets archived_at back to NULL. Rows are never deleted.
  if (revClientCols.length && !revClientCols.includes("archived_at")) {
    database.exec(`ALTER TABLE rev_clients ADD COLUMN archived_at TEXT`);
  }
  if (revClientCols.length && !revClientCols.includes("archived_by")) {
    database.exec(
      `ALTER TABLE rev_clients ADD COLUMN archived_by TEXT NOT NULL DEFAULT ''`
    );
  }
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_rev_clients_archived ON rev_clients(archived_at)`
  );

  // Track the Basecamp "time to schedule" card per reminder window (dedupe),
  // plus the card id and last follow-up so team nudges can comment on it.
  const smsCols = tableColumns(database, "production_sms_sends");
  for (const [col, ddl] of [
    ["client_name", `ALTER TABLE production_sms_sends ADD COLUMN client_name TEXT NOT NULL DEFAULT ''`],
    ["message_id", `ALTER TABLE production_sms_sends ADD COLUMN message_id TEXT NOT NULL DEFAULT ''`],
    ["status", `ALTER TABLE production_sms_sends ADD COLUMN status TEXT NOT NULL DEFAULT ''`],
    ["error_code", `ALTER TABLE production_sms_sends ADD COLUMN error_code TEXT NOT NULL DEFAULT ''`],
    ["error_text", `ALTER TABLE production_sms_sends ADD COLUMN error_text TEXT NOT NULL DEFAULT ''`],
    ["updated_at", `ALTER TABLE production_sms_sends ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''`],
    ["checked_at", `ALTER TABLE production_sms_sends ADD COLUMN checked_at TEXT NOT NULL DEFAULT ''`],
    ["final_at", `ALTER TABLE production_sms_sends ADD COLUMN final_at TEXT NOT NULL DEFAULT ''`],
    ["alerted_at", `ALTER TABLE production_sms_sends ADD COLUMN alerted_at TEXT NOT NULL DEFAULT ''`],
  ] as const) {
    if (smsCols.length && !smsCols.includes(col)) database.exec(ddl);
  }
  if (smsCols.length) {
    database.exec(
      `CREATE INDEX IF NOT EXISTS idx_sms_client ON production_sms_sends(client_id, created_at)`
    );
  }

  const reminderCols = tableColumns(database, "schedule_reminders");
  if (reminderCols.length && !reminderCols.includes("bc_card_at")) {
    database.exec(`ALTER TABLE schedule_reminders ADD COLUMN bc_card_at TEXT`);
  }
  if (reminderCols.length && !reminderCols.includes("bc_card_id")) {
    database.exec(`ALTER TABLE schedule_reminders ADD COLUMN bc_card_id TEXT`);
  }
  if (reminderCols.length && !reminderCols.includes("bc_last_nudge")) {
    database.exec(`ALTER TABLE schedule_reminders ADD COLUMN bc_last_nudge TEXT`);
  }
  if (reminderCols.length && !reminderCols.includes("bc_nudge_count")) {
    database.exec(
      `ALTER TABLE schedule_reminders ADD COLUMN bc_nudge_count INTEGER NOT NULL DEFAULT 0`
    );
  }

  const extraReqCols = tableColumns(database, "extra_production_requests");
  if (extraReqCols.length && !extraReqCols.includes("kind")) {
    database.exec(
      `ALTER TABLE extra_production_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'extra'`
    );
  }

  // scheduled_sends planning fields (added after the table shipped).
  const sendCols = tableColumns(database, "scheduled_sends");
  for (const col of ["audience", "purpose", "offer", "subject", "preview_text"]) {
    if (sendCols.length && !sendCols.includes(col)) {
      database.exec(
        `ALTER TABLE scheduled_sends ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`
      );
    }
  }
  if (sendCols.length && !sendCols.includes("production_cycle")) {
    database.exec("ALTER TABLE scheduled_sends ADD COLUMN production_cycle TEXT");
  }
  if (sendCols.length && !sendCols.includes("cadence_window_start")) {
    database.exec(`ALTER TABLE scheduled_sends ADD COLUMN cadence_window_start TEXT`);
  }
  if (sendCols.length && !sendCols.includes("send_time")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN send_time TEXT NOT NULL DEFAULT ''`
    );
  }
  if (sendCols.length && !sendCols.includes("production_brief")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN production_brief TEXT NOT NULL DEFAULT ''`
    );
  }
  if (sendCols.length && !sendCols.includes("duration")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN duration TEXT NOT NULL DEFAULT 'half'`
    );
  }
  if (sendCols.length && !sendCols.includes("requested_by_client")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN requested_by_client INTEGER NOT NULL DEFAULT 0`
    );
  }
  // Historical dedupe flag for the removed day-before crew email. Kept rather
  // than dropped: SQLite column drops rewrite the table, and the old values are
  // a record of what clients were actually sent.
  if (sendCols.length && !sendCols.includes("crew_approved_at")) {
    database.exec(`ALTER TABLE scheduled_sends ADD COLUMN crew_approved_at TEXT`);
  }
  if (sendCols.length && !sendCols.includes("crew_token")) {
    database.exec(`ALTER TABLE scheduled_sends ADD COLUMN crew_token TEXT`);
    database.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_sends_crew_token
         ON scheduled_sends(crew_token) WHERE crew_token IS NOT NULL`
    );
  }
  if (sendCols.length && !sendCols.includes("cancelled_at")) {
    database.exec(`ALTER TABLE scheduled_sends ADD COLUMN cancelled_at TEXT`);
  }
  if (sendCols.length && !sendCols.includes("shoot_reminder_sent_at")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN shoot_reminder_sent_at TEXT`
    );
  }
  if (sendCols.length && !sendCols.includes("asset_type")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN asset_type TEXT NOT NULL DEFAULT ''`
    );
  }
  // Which spreadsheet import created this row, so a bad import can be undone in
  // one move instead of deleting twenty sends by hand. Empty for anything
  // entered by a person or requested by a client.
  if (sendCols.length && !sendCols.includes("import_batch")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN import_batch TEXT NOT NULL DEFAULT ''`
    );
    database.exec(
      `CREATE INDEX IF NOT EXISTS idx_sends_import_batch
         ON scheduled_sends(import_batch) WHERE import_batch <> ''`
    );
  }
  // The Video Editing Team schedule entry for this production. Empty until
  // synced. Kept so a reschedule updates the same entry and a retry does not
  // create a second one.
  if (sendCols.length && !sendCols.includes("basecamp_schedule_entry_id")) {
    database.exec(
      `ALTER TABLE scheduled_sends ADD COLUMN basecamp_schedule_entry_id TEXT NOT NULL DEFAULT ''`
    );
  }

  // Deliverable kind (recurring vs one-time setup), added after the table shipped.
  const snapDelivCols = tableColumns(database, "snapshot_deliverables");
  // Owning team, for scoping the weekly snapshot. Defaults to empty, i.e. every
  // existing deliverable stays visible to everyone until it is tagged.
  if (snapDelivCols.length && !snapDelivCols.includes("team")) {
    database.exec(
      `ALTER TABLE snapshot_deliverables ADD COLUMN team TEXT NOT NULL DEFAULT ''`
    );
  }
  if (snapDelivCols.length && !snapDelivCols.includes("kind")) {
    database.exec(
      `ALTER TABLE snapshot_deliverables ADD COLUMN kind TEXT NOT NULL DEFAULT 'recurring'`
    );
  }
  // Structured cadence unit (weekly/monthly/quarterly), added so a deliverable's
  // status can reset on its own real-world period instead of every calendar
  // week regardless of how often it's actually due. Default 'monthly' is the
  // least punishing guess for existing rows with vague/blank free-text
  // cadence; best-effort backfill from that text for the explicit cases.
  if (snapDelivCols.length && !snapDelivCols.includes("cadence_unit")) {
    database.exec(
      `ALTER TABLE snapshot_deliverables ADD COLUMN cadence_unit TEXT NOT NULL DEFAULT 'monthly'`
    );
    database.exec(
      `UPDATE snapshot_deliverables SET cadence_unit = 'quarterly' WHERE lower(cadence) LIKE 'quarter%'`
    );
    database.exec(
      `UPDATE snapshot_deliverables SET cadence_unit = 'weekly' WHERE lower(cadence) LIKE 'week%'`
    );
  }
  // Optional due date for one-time deliverables (recurring items get an
  // implicit due date from their cadence period instead).
  if (snapDelivCols.length && !snapDelivCols.includes("due_date")) {
    database.exec(`ALTER TABLE snapshot_deliverables ADD COLUMN due_date TEXT`);
  }

  // Who last wrote each snapshot entry. Existing rows stay empty rather than
  // being attributed to a guess: "we don't know who logged this" is a true
  // statement about work done before the column existed, and crediting it to
  // whoever happens to own the account now would not be.
  const snapEntryCols = tableColumns(database, "snapshot_entries");
  if (snapEntryCols.length && !snapEntryCols.includes("logged_by")) {
    database.exec(
      `ALTER TABLE snapshot_entries ADD COLUMN logged_by TEXT NOT NULL DEFAULT ''`
    );
  }
  // Completed Basecamp to-do linked as "what happened" under a deliverable week.
  for (const col of [
    "basecamp_todo_id",
    "basecamp_project_id",
    "basecamp_todo_title",
    "basecamp_todo_url",
    "basecamp_todo_completed_at",
    "logged_from",
    "logged_to",
  ] as const) {
    if (snapEntryCols.length && !snapEntryCols.includes(col)) {
      database.exec(
        `ALTER TABLE snapshot_entries ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`
      );
    }
  }
  if (snapEntryCols.length && !snapEntryCols.includes("basecamp_todos")) {
    database.exec(
      `ALTER TABLE snapshot_entries ADD COLUMN basecamp_todos TEXT NOT NULL DEFAULT '[]'`
    );
  }
  // When a weekly row was first sent for approval. A later revision keeps the
  // stamp so the period still counts. Added in migrate(), not the bootstrap
  // CREATE TABLE, so an existing database picks the column up.
  if (snapEntryCols.length && !snapEntryCols.includes("sent_for_approval_at")) {
    database.exec(`ALTER TABLE snapshot_entries ADD COLUMN sent_for_approval_at TEXT`);
  }
  if (snapEntryCols.length) backfillSnapshotSentForApproval(database);

  const snapWinCols = tableColumns(database, "snapshot_wins");
  if (snapWinCols.length && !snapWinCols.includes("week_start")) {
    database.exec(
      `ALTER TABLE snapshot_wins ADD COLUMN week_start TEXT NOT NULL DEFAULT ''`
    );
  }
  if (snapWinCols.length && !snapWinCols.includes("logged_by")) {
    database.exec(
      `ALTER TABLE snapshot_wins ADD COLUMN logged_by TEXT NOT NULL DEFAULT ''`
    );
  }
  if (snapWinCols.length) {
    const unlabeled = database
      .prepare(
        `SELECT id, happened_on, created_at FROM snapshot_wins WHERE week_start = ''`
      )
      .all() as Array<{ id: string; happened_on: string; created_at: string }>;
    if (unlabeled.length) {
      const upd = database.prepare(`UPDATE snapshot_wins SET week_start = ? WHERE id = ?`);
      for (const row of unlabeled) {
        const stamp = /^\d{4}-\d{2}-\d{2}$/.test(row.happened_on)
          ? row.happened_on
          : row.created_at.slice(0, 10);
        const [y, m, d] = stamp.split("-").map(Number);
        upd.run(mondayOf(new Date(y, (m || 1) - 1, d || 1)), row.id);
      }
    }
  }

  // One-time (and other) rows that got restamped onto a later week when someone
  // viewed this week. Put them back on the week the row was first written.
  if (snapEntryCols.length) {
    const flag = database
      .prepare(`SELECT value FROM app_settings WHERE key = 'snapshot_restore_entry_week_from_created'`)
      .get() as { value: string } | undefined;
    if (!flag) {
      const stamp = new Date().toISOString();
      const rows = database
        .prepare(
          `SELECT id, week_start, created_at FROM snapshot_entries`
        )
        .all() as Array<{ id: string; week_start: string; created_at: string }>;
      const upd = database.prepare(
        `UPDATE snapshot_entries SET week_start = ?, updated_at = ? WHERE id = ?`
      );
      for (const row of rows) {
        const origin = mondayOf(new Date(row.created_at));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(origin) || origin >= row.week_start) continue;
        try {
          upd.run(origin, stamp, row.id);
        } catch {
          // UNIQUE (deliverable_id, week_start)
        }
      }
      database
        .prepare(
          `INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', ?)`
        )
        .run("snapshot_restore_entry_week_from_created", stamp);
    }
  }

  // Do not infer "completed" from notes. That stamped done onto weeks that only
  // had WIP text from a later Wk cell.
  if (snapEntryCols.length) {
    const stamp = new Date().toISOString();
    const rows = database
      .prepare(`SELECT id, week_start, status, work_done FROM snapshot_entries`)
      .all() as Array<{ id: string; week_start: string; status: string; work_done: string }>;
    const upd = database.prepare(
      `UPDATE snapshot_entries SET week_start = ?, updated_at = ? WHERE id = ?`
    );
    // Frozen on purpose. Sent-for-approval joined the met set later; folding it
    // into this every-boot rewrite would move old weekly rows.
    const met = new Set<string>(["scheduled", "completed", "shared", "approved"]);
    for (const row of rows) {
      if (!met.has(row.status)) continue;
      let lastWk = 0;
      const re = /\bWk\s*(\d)\b/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(row.work_done))) {
        lastWk = Math.max(lastWk, Number(m[1]));
      }
      if (lastWk < 2) continue;
      const day = Number(row.week_start.slice(8, 10));
      if (day > 7) continue;
      const bumped = addWeeks(row.week_start, lastWk - 1);
      if (bumped === row.week_start) continue;
      try {
        upd.run(bumped, stamp, row.id);
      } catch {
        // UNIQUE (deliverable_id, week_start) — leave the earlier-week row.
      }
    }
  }

  const snapDelivRows = tableColumns(database, "snapshot_deliverables");
  if (snapDelivRows.length) {
    const stamp = new Date().toISOString();
    const rows = database
      .prepare(`SELECT id, name, kind, cadence FROM snapshot_deliverables WHERE active = 1`)
      .all() as Array<{ id: string; name: string; kind: string; cadence: string }>;
    const upd = database.prepare(
      `UPDATE snapshot_deliverables SET kind = 'one_time', cadence = ?, updated_at = ? WHERE id = ?`
    );
    for (const row of rows) {
      if (isExplicitlyRecurring(row.name, row.cadence)) continue;
      if (row.kind === "one_time" && row.cadence === inferDeliverableCadenceLabel(row.name, row.cadence)) {
        continue;
      }
      upd.run(inferDeliverableCadenceLabel(row.name, row.cadence), stamp, row.id);
    }
  }

  // Metric periods are canonicalised to YYYY-MM so a chart's x-axis sorts
  // chronologically and a typo cannot silently start a second series. Anything
  // already in that shape is left alone; the rest is normalised in ./snapshot on
  // read and write, since a lossy in-place rewrite here could collide with the
  // UNIQUE (client_id, metric, period) index.
  const snapMetricCols = tableColumns(database, "snapshot_metrics");
  if (snapMetricCols.length) {
    database.exec(
      `CREATE INDEX IF NOT EXISTS idx_snapmetrics_series
         ON snapshot_metrics(client_id, metric, period)`
    );
  }

  const todoCols = tableColumns(database, "todos");
  if (todoCols.length && !todoCols.includes("list_name")) {
    database.exec(`ALTER TABLE todos ADD COLUMN list_name TEXT NOT NULL DEFAULT ''`);
  }

  const stratCols = tableColumns(database, "client_strategies");
  if (stratCols.length && !stratCols.includes("plan_json")) {
    database.exec(`ALTER TABLE client_strategies ADD COLUMN plan_json TEXT NOT NULL DEFAULT '{}'`);
  }

  const forecastCols = tableColumns(database, "forecast_tasks");
  if (forecastCols.length && !forecastCols.includes("completed")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN completed INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (forecastCols.length && !forecastCols.includes("priority")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'flexible'`
    );
  }
  if (forecastCols.length && !forecastCols.includes("basecamp_todo_id")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN basecamp_todo_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("basecamp_project_id")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN basecamp_project_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("basecamp_todolist_id")) {
    database.exec("ALTER TABLE forecast_tasks ADD COLUMN basecamp_todolist_id TEXT NOT NULL DEFAULT ''");
  }
  if (forecastCols.length && !forecastCols.includes("basecamp_event_id")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN basecamp_event_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("actual_hours")) {
    database.exec(`ALTER TABLE forecast_tasks ADD COLUMN actual_hours REAL NOT NULL DEFAULT 0`);
  }
  if (forecastCols.length && !forecastCols.includes("basecamp_time_entry_id")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN basecamp_time_entry_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("start_time")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN start_time TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("basecamp_step_id")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN basecamp_step_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("tracked_seconds")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN tracked_seconds INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (forecastCols.length && !forecastCols.includes("timer_started_at")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN timer_started_at TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("color")) {
    database.exec(`ALTER TABLE forecast_tasks ADD COLUMN color TEXT NOT NULL DEFAULT ''`);
  }
  if (forecastCols.length && !forecastCols.includes("sort_order")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (forecastCols.length && !forecastCols.includes("kind")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'work'`
    );
    database.exec(
      `UPDATE forecast_tasks SET kind = 'meeting' WHERE TRIM(basecamp_event_id) != ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("google_event_id")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN google_event_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (forecastCols.length && !forecastCols.includes("from_google")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN from_google INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (forecastCols.length && !forecastCols.includes("google_managed")) {
    database.exec(
      `ALTER TABLE forecast_tasks ADD COLUMN google_managed INTEGER NOT NULL DEFAULT 0`
    );
  }
  database.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_forecast_google_event
       ON forecast_tasks(person, google_event_id)
       WHERE google_event_id != ''`
  );
  // The timer dock reads this on a short poll. The person/date index still
  // walks every task that person has ever had.
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_forecast_running
       ON forecast_tasks(person, timer_started_at)
       WHERE timer_started_at != ''`
  );

  database.exec(`DROP TABLE IF EXISTS forecast_todo_repeats`);

  const forecastSubtaskCols = tableColumns(database, "forecast_subtasks");
  if (forecastSubtaskCols.length && !forecastSubtaskCols.includes("basecamp_step_id")) {
    database.exec(
      `ALTER TABLE forecast_subtasks ADD COLUMN basecamp_step_id TEXT NOT NULL DEFAULT ''`
    );
  }

  // Existing actual_hours with no log rows stay on the task's current date so
  // already-logged work is not zeroed. New writes after this use the log date.
  backfillForecastTimeLogs(database);

  // Two-factor and the onboarding gate. Existing rows land with 2FA off and
  // setup_completed_at null, so everybody already in the table is asked to
  // finish setup the next time they sign in rather than being locked out.
  const userCols = tableColumns(database, "users");
  if (userCols.length && !userCols.includes("totp_secret")) {
    database.exec(`ALTER TABLE users ADD COLUMN totp_secret TEXT`);
  }
  if (userCols.length && !userCols.includes("totp_pending_secret")) {
    database.exec(`ALTER TABLE users ADD COLUMN totp_pending_secret TEXT`);
  }
  if (userCols.length && !userCols.includes("totp_confirmed_at")) {
    database.exec(`ALTER TABLE users ADD COLUMN totp_confirmed_at TEXT`);
  }
  if (userCols.length && !userCols.includes("totp_last_counter")) {
    database.exec(
      `ALTER TABLE users ADD COLUMN totp_last_counter INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (userCols.length && !userCols.includes("totp_backup_codes")) {
    database.exec(
      `ALTER TABLE users ADD COLUMN totp_backup_codes TEXT NOT NULL DEFAULT '[]'`
    );
  }
  if (userCols.length && !userCols.includes("setup_completed_at")) {
    database.exec(`ALTER TABLE users ADD COLUMN setup_completed_at TEXT`);
  }
  if (userCols.length && !userCols.includes("notify_internal_reviews")) {
    database.exec(`ALTER TABLE users ADD COLUMN notify_internal_reviews INTEGER`);
  }

  // Public share tokens for Team Hub training. Existing courses get a token
  // on boot so a /learn/<token> link works without a separate backfill.
  const courseCols = tableColumns(database, "courses");
  if (courseCols.length && !courseCols.includes("share_token")) {
    database.exec(`ALTER TABLE courses ADD COLUMN share_token TEXT`);
  }
  if (courseCols.length) {
    database.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_courses_share_token
         ON courses(share_token) WHERE share_token IS NOT NULL`
    );
    const missingShare = database
      .prepare(
        `SELECT id FROM courses WHERE share_token IS NULL OR share_token = ''`
      )
      .all() as Array<{ id: string }>;
    if (missingShare.length) {
      const setShare = database.prepare(
        `UPDATE courses SET share_token = ? WHERE id = ?`
      );
      for (const row of missingShare) {
        setShare.run(nanoid(24), row.id);
      }
    }
  }

  const whiteboardBoardCols = tableColumns(database, "whiteboard_boards");
  if (whiteboardBoardCols.length && !whiteboardBoardCols.includes("folder_id")) {
    database.exec(`ALTER TABLE whiteboard_boards ADD COLUMN folder_id TEXT`);
  }
  if (whiteboardBoardCols.length) {
    database.exec(
      `CREATE INDEX IF NOT EXISTS idx_wb_boards_folder ON whiteboard_boards(folder_id)`
    );
  }
  ensureWhiteboardSharingSchema(database);

  // Move legacy single-html campaigns into campaign_emails
  const campaigns = database
    .prepare(`SELECT id, title, html_content, created_at, updated_at FROM campaigns`)
    .all() as Array<{
    id: string;
    title: string;
    html_content: string;
    created_at: string;
    updated_at: string;
  }>;

  const insertEmail = database.prepare(
    `INSERT INTO campaign_emails
      (id, campaign_id, title, html_content, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`
  );
  const countEmails = database.prepare(
    `SELECT COUNT(*) as count FROM campaign_emails WHERE campaign_id = ?`
  );
  const updateCommentEmail = database.prepare(
    `UPDATE comments SET email_id = ? WHERE campaign_id = ? AND (email_id IS NULL OR email_id = '')`
  );

  for (const campaign of campaigns) {
    const row = countEmails.get(campaign.id) as { count: number };
    if (row.count > 0) {
      // Ensure orphan comments point at first email
      const first = database
        .prepare(
          `SELECT id FROM campaign_emails WHERE campaign_id = ? ORDER BY sort_order ASC, created_at ASC LIMIT 1`
        )
        .get(campaign.id) as { id: string } | undefined;
      if (first) updateCommentEmail.run(first.id, campaign.id);
      continue;
    }

    if (!campaign.html_content?.trim()) continue;

    const emailId = `mig_${campaign.id.slice(0, 8)}_${Date.now().toString(36)}`;
    insertEmail.run(
      emailId,
      campaign.id,
      campaign.title || "Email 1",
      campaign.html_content,
      campaign.created_at,
      campaign.updated_at
    );
    updateCommentEmail.run(emailId, campaign.id);
  }

  // Needed to turn Skylead lifetime counters into 30/60/90-day windows on the
  // Lifecycle client page. Older rows stay at 0 until the next sweep writes.
  const lcStatsCols = tableColumns(database, "lifecycle_campaign_stats");
  if (lcStatsCols.length && !lcStatsCols.includes("accepted")) {
    database.exec(
      `ALTER TABLE lifecycle_campaign_stats ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0`
    );
  }

  const socialBatchCols = tableColumns(database, "social_batches");
  if (socialBatchCols.length && !socialBatchCols.includes("issue_tag")) {
    database.exec(
      `ALTER TABLE social_batches ADD COLUMN issue_tag TEXT NOT NULL DEFAULT ''`
    );
  }
  if (socialBatchCols.length && !socialBatchCols.includes("issue_note")) {
    database.exec(
      `ALTER TABLE social_batches ADD COLUMN issue_note TEXT NOT NULL DEFAULT ''`
    );
  }
  if (socialBatchCols.length && !socialBatchCols.includes("qa_by")) {
    database.exec(`ALTER TABLE social_batches ADD COLUMN qa_by TEXT`);
  }
  if (socialBatchCols.length && !socialBatchCols.includes("qa_at")) {
    database.exec(`ALTER TABLE social_batches ADD COLUMN qa_at TEXT`);
  }
  if (socialBatchCols.length && !socialBatchCols.includes("review_token")) {
    database.exec(
      `ALTER TABLE social_batches ADD COLUMN review_token TEXT NOT NULL DEFAULT ''`
    );
  }
  if (socialBatchCols.length && !socialBatchCols.includes("qa_assignee_slug")) {
    database.exec(
      `ALTER TABLE social_batches ADD COLUMN qa_assignee_slug TEXT NOT NULL DEFAULT ''`
    );
  }
  const missingReviewToken = database
    .prepare(
      `SELECT id FROM social_batches WHERE review_token IS NULL OR review_token = ''`
    )
    .all() as Array<{ id: string }>;
  if (missingReviewToken.length) {
    const setToken = database.prepare(
      `UPDATE social_batches SET review_token = ? WHERE id = ?`
    );
    for (const row of missingReviewToken) {
      setToken.run(nanoid(24), row.id);
    }
  }
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_social_batches_review_token
      ON social_batches(review_token) WHERE review_token != ''
  `);

  const emailAbCols = tableColumns(database, "campaign_emails");
  if (emailAbCols.length && !emailAbCols.includes("html_content_b")) {
    database.exec(
      `ALTER TABLE campaign_emails ADD COLUMN html_content_b TEXT NOT NULL DEFAULT ''`
    );
  }
  if (emailAbCols.length && !emailAbCols.includes("ab_hypothesis")) {
    database.exec(
      `ALTER TABLE campaign_emails ADD COLUMN ab_hypothesis TEXT NOT NULL DEFAULT ''`
    );
  }
  // Split and winner live here, not in the startup CREATE TABLE. An index or
  // column added only in that block is a no-op on a database that already
  // exists, and an index on a column migrate has not added yet takes the
  // process down at boot.
  const emailAbSetupCols = tableColumns(database, "campaign_emails");
  if (emailAbSetupCols.length && !emailAbSetupCols.includes("ab_split_pct")) {
    database.exec(`ALTER TABLE campaign_emails ADD COLUMN ab_split_pct INTEGER`);
  }
  if (emailAbSetupCols.length && !emailAbSetupCols.includes("ab_winning_metric")) {
    database.exec(
      `ALTER TABLE campaign_emails ADD COLUMN ab_winning_metric TEXT NOT NULL DEFAULT 'clicks'`
    );
  }

  const commentVariantCols = tableColumns(database, "comments");
  if (commentVariantCols.length && !commentVariantCols.includes("variant")) {
    database.exec(
      `ALTER TABLE comments ADD COLUMN variant TEXT NOT NULL DEFAULT 'a'`
    );
  }
  const versionVariantCols = tableColumns(database, "campaign_versions");
  const addedVersionVariant =
    versionVariantCols.length > 0 && !versionVariantCols.includes("variant");
  if (addedVersionVariant) {
    database.exec(
      `ALTER TABLE campaign_versions ADD COLUMN variant TEXT NOT NULL DEFAULT 'a'`
    );
  }
  if (
    addedVersionVariant ||
    (versionVariantCols.length > 0 && versionVariantCols.includes("variant"))
  ) {
    database.exec(
      `UPDATE campaign_versions
          SET variant = 'b'
        WHERE note = 'Version B updated'
          AND IFNULL(variant, 'a') != 'b'`
    );
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_versions_campaign_email_variant
        ON campaign_versions(campaign_id, email_id, variant)
    `);
  }
  if (
    commentVariantCols.includes("variant") ||
    (commentVariantCols.length > 0 && !commentVariantCols.includes("variant"))
  ) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_comments_campaign_email_variant
        ON comments(campaign_id, email_id, variant)
    `);
  }

  const bcMsgCols = tableColumns(database, "basecamp_client_messages");
  if (bcMsgCols.length && !bcMsgCols.includes("preview")) {
    database.exec(
      `ALTER TABLE basecamp_client_messages ADD COLUMN preview TEXT NOT NULL DEFAULT ''`
    );
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS social_qa_reviews (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      author_slug TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      feedback TEXT NOT NULL DEFAULT '',
      checklist_json TEXT NOT NULL DEFAULT '{}',
      bc_comment_url TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES social_batches(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_social_qa_reviews_batch ON social_qa_reviews(batch_id);
  `);

  // Optional CRM connections for Lifecycle tracking (Housecall Pro, HubSpot, …).
  // Secrets live in app_settings; this table only stores link state + external ids.
  database.exec(`
    CREATE TABLE IF NOT EXISTS client_integrations (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      external_id TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'linked',
      last_verified_at TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (client_id, provider),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_client_integrations_client
      ON client_integrations(client_id);
    CREATE INDEX IF NOT EXISTS idx_client_integrations_provider
      ON client_integrations(provider, status);
  `);

  // Personal notes. Also in the bootstrap blob; repeated here so a database
  // whose bootstrap stopped early still grows the table on the next boot.
  // SEO Ops Center forecast sync. Runs are immutable receipts. A week's live
  // allocations are the newest accepted run that names that Monday. Deleting
  // a run reveals the previous accepted run for the weeks it owned.
  database.exec(`
    CREATE TABLE IF NOT EXISTS seo_ops_forecast_runs (
      run_id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      canonical_json TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS seo_ops_forecast_weeks (
      run_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      basis TEXT NOT NULL,
      PRIMARY KEY (run_id, week_start),
      FOREIGN KEY (run_id) REFERENCES seo_ops_forecast_runs(run_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_seo_ops_weeks_start
      ON seo_ops_forecast_weeks(week_start, run_id);

    CREATE TABLE IF NOT EXISTS seo_ops_forecast_allocations (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      person_email TEXT NOT NULL,
      person_id TEXT NOT NULL,
      client_id TEXT,
      client_name TEXT NOT NULL,
      bucket TEXT NOT NULL,
      source TEXT NOT NULL,
      minutes INTEGER NOT NULL,
      hours TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES seo_ops_forecast_runs(run_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_seo_ops_alloc_week
      ON seo_ops_forecast_allocations(week_start, run_id);

    -- Per-day items for a version-2 run. Kept out of forecast_tasks so they
    -- cannot be timed, edited, logged to Basecamp, or undone by Plan this week.
    -- The live set is the newest accepted run for that Monday, same as allocations.
    CREATE TABLE IF NOT EXISTS seo_ops_forecast_items (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      person_email TEXT NOT NULL,
      person_id TEXT NOT NULL,
      item_date TEXT NOT NULL,
      item_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      bucket TEXT NOT NULL,
      seo_ops_client_id TEXT,
      rev_client_id TEXT,
      client_name TEXT NOT NULL,
      unmatched INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      source TEXT NOT NULL,
      minutes INTEGER NOT NULL,
      hours TEXT NOT NULL,
      start_time TEXT,
      source_ids_json TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES seo_ops_forecast_runs(run_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_seo_ops_items_week
      ON seo_ops_forecast_items(week_start, run_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_seo_ops_items_key
      ON seo_ops_forecast_items(run_id, person_id, item_date, item_key);
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS personal_notes (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_personal_notes_owner
      ON personal_notes(owner, pinned, updated_at);
  `);

  const failureCols = tableColumns(database, "app_failures");
  if (failureCols.length && !failureCols.includes("raw_detail")) {
    database.exec(
      `ALTER TABLE app_failures ADD COLUMN raw_detail TEXT NOT NULL DEFAULT ''`
    );
  }

  // Contact email and phone repair used to run here, on the first getDb().
  // That call happened inside register(), before Next listened, and the scan
  // across every client was still logging past Railway's 30s healthcheck.
  // The same repairs now run from deferred startup, after the server is up.
  // Schema changes stay in this function so the first real query sees them.

  // Weekly snapshot department notes. The original table held one blob per
  // department. Items are the list the team edits now. The blob is kept and
  // copied once into a single item (see migrateLegacyDepartmentNotes) so a
  // note written before the list is not dropped. Deliverable rows are untouched.
  database.exec(`
    CREATE TABLE IF NOT EXISTS snapshot_department_notes (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      department TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      logged_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (client_id, week_start, department),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_snapdept_week
      ON snapshot_department_notes(client_id, week_start);
    CREATE TABLE IF NOT EXISTS snapshot_department_items (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      department TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      logged_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_snapdept_items
      ON snapshot_department_items(client_id, week_start, department, sort_order);
    CREATE TABLE IF NOT EXISTS snapshot_enrollments (
      client_id TEXT PRIMARY KEY,
      enrolled_at TEXT NOT NULL,
      enrolled_by TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS snapshot_suggestion_dismissals (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      source_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (client_id, week_start, source_key),
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
  `);
  const deptNoteCols = tableColumns(database, "snapshot_department_notes");
  if (deptNoteCols.length && !deptNoteCols.includes("migrated")) {
    database.exec(
      `ALTER TABLE snapshot_department_notes ADD COLUMN migrated INTEGER NOT NULL DEFAULT 0`
    );
  }
  const deptItemCols = tableColumns(database, "snapshot_department_items");
  if (deptItemCols.length && !deptItemCols.includes("completed")) {
    database.exec(
      `ALTER TABLE snapshot_department_items ADD COLUMN completed INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (deptItemCols.length && !deptItemCols.includes("source_key")) {
    database.exec(
      `ALTER TABLE snapshot_department_items ADD COLUMN source_key TEXT NOT NULL DEFAULT ''`
    );
  }
  if (deptItemCols.length && !deptItemCols.includes("mark")) {
    database.exec(
      `ALTER TABLE snapshot_department_items ADD COLUMN mark TEXT NOT NULL DEFAULT ''`
    );
  }
  if (deptItemCols.length && !deptItemCols.includes("status")) {
    database.exec(
      `ALTER TABLE snapshot_department_items ADD COLUMN status TEXT NOT NULL DEFAULT 'in_progress'`
    );
    database.exec(
      `UPDATE snapshot_department_items SET status = 'completed' WHERE completed = 1`
    );
    database.exec(
      `UPDATE snapshot_department_items
         SET status = 'scheduled'
       WHERE completed = 0 AND mark = 'sent'`
    );
  }
  if (deptItemCols.length && !deptItemCols.includes("pin_id")) {
    database.exec(
      `ALTER TABLE snapshot_department_items ADD COLUMN pin_id TEXT NOT NULL DEFAULT ''`
    );
  }
  if (deptItemCols.length && !deptItemCols.includes("source_missing")) {
    database.exec(
      `ALTER TABLE snapshot_department_items ADD COLUMN source_missing INTEGER NOT NULL DEFAULT 0`
    );
  }
  if (deptItemCols.length && !deptItemCols.includes("hidden")) {
    database.exec(
      `ALTER TABLE snapshot_department_items ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`
    );
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS snapshot_department_pins (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      department TEXT NOT NULL,
      body TEXT NOT NULL,
      source_key TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'in_progress',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_snapdept_pins_client
      ON snapshot_department_pins(client_id, active, department);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_snapdept_pin_source
      ON snapshot_department_pins(client_id, department, source_key)
      WHERE active = 1 AND source_key != '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_snapdept_pin_text
      ON snapshot_department_pins(client_id, department, body)
      WHERE active = 1 AND source_key = '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_snapdept_item_pin
      ON snapshot_department_items(client_id, week_start, pin_id)
      WHERE pin_id != '';
  `);

  // Which weekly-snapshot departments a person fills. Empty means the desk
  // still shows every section. The owner sets these on /admin/access.
  // Friday-send account managers see every section either way.
  database.exec(`
    CREATE TABLE IF NOT EXISTS user_snapshot_departments (
      person TEXT NOT NULL,
      department TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (person, department)
    );
  `);

  // Bot Activity tables and the one-time mockup seed. CREATE TABLE IF NOT
  // EXISTS, and the seed refuses to run again or to overwrite rows already
  // there, so an existing production database boots the same way a new one does.
  ensureBotActivitySchema(database);
  // Empty website-ops tables on existing databases. Does not import rows.
  ensureWebsiteOpsSchema(database);
  // Cached Basecamp to-dos and the Home command queue. Additive only.
  ensureHubWorkSchema(database);

  // Email Department client page: strategy, questionnaire, and brand-guide
  // notes, Drive links, and files, plus the inspiration board. Empty tables
  // only. Nothing is imported here.
  database.exec(`
    CREATE TABLE IF NOT EXISTS client_desk_entries (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      section TEXT NOT NULL,
      kind TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      url_key TEXT NOT NULL DEFAULT '',
      stored_name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_client_desk_entries_client
      ON client_desk_entries(client_id, section, kind);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_client_desk_entry_link
      ON client_desk_entries(client_id, section, url_key)
      WHERE kind = 'link' AND url_key != '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_client_desk_entry_text
      ON client_desk_entries(client_id, section)
      WHERE kind = 'text';

    CREATE TABLE IF NOT EXISTS client_desk_inspiration (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      stored_name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_client_desk_inspiration_client
      ON client_desk_inspiration(client_id, created_at);

    -- Native strategy, questionnaire, and brand-guide documents. Empty until
    -- someone writes one or an admin runs the import. Nothing is imported here.
    CREATE TABLE IF NOT EXISTS client_desk_docs (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      section TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      doc_date TEXT NOT NULL DEFAULT '',
      content_md TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      source_key TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_client_desk_docs_client
      ON client_desk_docs(client_id, section, sort_order);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_client_desk_docs_source
      ON client_desk_docs(client_id, section, source_key)
      WHERE source_key != '';

    CREATE TABLE IF NOT EXISTS client_desk_brand (
      client_id TEXT PRIMARY KEY,
      colors_json TEXT NOT NULL DEFAULT '[]',
      fonts_json TEXT NOT NULL DEFAULT '[]',
      voice TEXT NOT NULL DEFAULT '',
      dos_json TEXT NOT NULL DEFAULT '[]',
      donts_json TEXT NOT NULL DEFAULT '[]',
      audience TEXT NOT NULL DEFAULT '',
      messaging TEXT NOT NULL DEFAULT '',
      other_md TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      source_key TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES rev_clients(id) ON DELETE CASCADE
    );
  `);
}

// Insert a login row for every person in the code roster who does not have one
// yet. Never touches an existing row, so it cannot clobber a password someone
// has already set. Overlapping slugs (cassidy, carlos, kyle_morris, luis_romero,
// sylvia, jerald appear in both arrays) get the admin role, matching the "admin label
// wins" rule in team.ts. INSERT ... ON CONFLICT DO NOTHING cannot change role,
// so a later pass promotes leftover forecast rows for anyone now in ADMIN_PEOPLE.
/**
 * Assign known roster members to a weekly-snapshot department, once each.
 * A person who is not in the users table yet is left for a later boot.
 * A department Michael has already cleared is recorded in app_settings and
 * is not put back. Rows already stored are left as they are.
 */
function seedSnapshotDepartments(database: Database.Database) {
  if (!tableColumns(database, "app_settings").includes("key")) return;
  if (!tableColumns(database, "user_snapshot_departments").length) return;

  const row = database
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get(SNAPSHOT_DEPARTMENT_SEED_KEY) as { value: string } | undefined;
  const applied = new Set<string>();
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (typeof entry === "string") applied.add(entry);
        }
      }
    } catch {
      // A broken marker is treated as nothing applied yet. The insert ignores
      // a department that is already stored, so a retry cannot duplicate it.
    }
  }

  const pending = SNAPSHOT_DEPARTMENT_SEED.filter(
    (entry) => !applied.has(`${entry.slug}:${entry.department}`)
  );
  if (!pending.length) return;

  const userExists = database.prepare(`SELECT slug FROM users WHERE slug = ?`);
  const insert = database.prepare(
    `INSERT INTO user_snapshot_departments (person, department, updated_at, updated_by)
     VALUES (?, ?, ?, 'seed')
     ON CONFLICT(person, department) DO NOTHING`
  );
  const now = nowIso();
  let added = false;
  const run = database.transaction(() => {
    for (const entry of pending) {
      if (!userExists.get(entry.slug)) continue;
      insert.run(entry.slug, entry.department, now);
      applied.add(`${entry.slug}:${entry.department}`);
      added = true;
    }
    if (!added) return;
    database
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`
      )
      .run(SNAPSHOT_DEPARTMENT_SEED_KEY, JSON.stringify([...applied]), now);
  });
  run();
}

export function seedUsers(database: Database.Database) {
  const now = nowIso();
  const insert = database.prepare(
    `INSERT INTO users (slug, label, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(slug) DO NOTHING`
  );

  insert.run(OWNER_SLUG, "Michael", "owner", now, now);
  for (const p of ADMIN_PEOPLE) {
    insert.run(p.slug, p.label, "admin", now, now);
  }
  for (const p of PEOPLE) {
    const added = insert.run(p.slug, p.label, "forecast", now, now);
    // Only seed a new account. Preserve later owner edits and existing mailbox ownership.
    if (added.changes && p.slug === "genelle_francisco") {
      database.prepare(
        `UPDATE users SET email = ? WHERE slug = ?
         AND NOT EXISTS (SELECT 1 FROM users WHERE lower(email) = ?)`
      ).run("gfrancisco@marketingempiregroup.com", p.slug, "gfrancisco@marketingempiregroup.com");
    }
  }

  const promote = database.prepare(
    `UPDATE users
        SET role = 'admin', label = ?, updated_at = ?
      WHERE slug = ? AND role = 'forecast'`
  );
  for (const p of ADMIN_PEOPLE) {
    promote.run(p.label, now, p.slug);
  }

  // SEO Ops matches these mailboxes. PR #48 stopped shipping them as a
  // hard-coded list and read users.email instead, but the addresses were
  // never stored, so GET /v1/people came back empty. Fill a blank account
  // only. An email already on this slug, or already on someone else, stays.
  const taken = database.prepare(`SELECT slug FROM users WHERE lower(email) = ?`);
  const fillEmail = database.prepare(
    `UPDATE users
        SET email = ?, updated_at = ?
      WHERE slug = ?
        AND (email IS NULL OR TRIM(email) = '')`
  );
  for (const [slug, email] of Object.entries(KNOWN_FORECAST_SYNC_EMAILS)) {
    const owner = taken.get(email) as { slug: string } | undefined;
    if (owner && owner.slug !== slug) continue;
    fillEmail.run(email, now, slug);
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Attribute leftover `actual_hours` to the task's current `task_date` when
 * that row has no forecast_time_logs yet. Safe to call more than once: tasks
 * that already have a log are skipped, so later writes keep their real log date.
 */
export function backfillForecastTimeLogs(database: Database.Database): number {
  const rows = database
    .prepare(
      `SELECT id, person, task_date, actual_hours, basecamp_time_entry_id
         FROM forecast_tasks
        WHERE actual_hours > 0
          AND NOT EXISTS (
            SELECT 1 FROM forecast_time_logs WHERE task_id = forecast_tasks.id
          )`
    )
    .all() as Array<{
    id: string;
    person: string;
    task_date: string;
    actual_hours: number;
    basecamp_time_entry_id: string;
  }>;
  if (!rows.length) return 0;
  const insert = database.prepare(
    `INSERT INTO forecast_time_logs
       (id, task_id, person, logged_date, hours, basecamp_time_entry_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const ts = nowIso();
  const run = database.transaction(() => {
    for (const row of rows) {
      insert.run(
        nanoid(12),
        row.id,
        row.person,
        row.task_date,
        row.actual_hours,
        row.basecamp_time_entry_id,
        ts
      );
    }
  });
  run();
  return rows.length;
}
