// A/B tests live on one email: Version A in html_content, Version B in
// html_content_b. The subject line stays shared. This module is safe to import
// from client components.

import { renderAssetDoc, type AssetKind, type BodyFormat } from "./asset-kinds";

export type AbVariant = "a" | "b";

export type AbEmailFields = {
  id?: string;
  title?: string;
  html_content?: string | null;
  html_content_b?: string | null;
  ab_hypothesis?: string | null;
  ab_split_pct?: number | null;
  ab_winning_metric?: string | null;
  kind?: string | null;
  body_format?: string | null;
  media_url?: string | null;
};

export function parseVariant(value: unknown): AbVariant {
  return value === "b" ? "b" : "a";
}

/** An email is an A/B test once a hypothesis is set, B has content, or B was started. */
export function emailIsAb(
  email: AbEmailFields,
  bStartedIds?: ReadonlySet<string>
): boolean {
  if ((email.ab_hypothesis || "").trim()) return true;
  if ((email.html_content_b || "").trim()) return true;
  if (email.id && bStartedIds?.has(email.id)) return true;
  return false;
}

export function versionBMissing(
  email: AbEmailFields,
  bStartedIds?: ReadonlySet<string>
): boolean {
  return emailIsAb(email, bStartedIds) && !(email.html_content_b || "").trim();
}

export function clientReviewBlockMessage(
  emails: AbEmailFields[],
  bStartedIds?: ReadonlySet<string>
): string | null {
  const blocked = emails.filter((email) => versionBMissing(email, bStartedIds));
  if (!blocked.length) return null;
  const names = blocked.map((email) => (email.title || "").trim() || "An email");
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const verb = names.length === 1 ? "is an A/B test" : "are A/B tests";
  return `${list} ${verb}, but Version B has no content yet. Add Version B before copying the client review link or sending it to the client.`;
}

export function bStartedIdsFromVersions(
  versions: Array<{ email_id?: string | null; variant?: string | null; note?: string | null }>
): Set<string> {
  const ids = new Set<string>();
  for (const version of versions) {
    const started =
      version.variant === "b" || (version.note || "") === "Version B updated";
    if (started && version.email_id) ids.add(version.email_id);
  }
  return ids;
}

export function abSplitPct(email: AbEmailFields): number {
  const n = email.ab_split_pct;
  if (n == null || !Number.isFinite(Number(n))) return 50;
  const rounded = Math.round(Number(n));
  if (rounded < 1) return 1;
  if (rounded > 99) return 99;
  return rounded;
}

export function abWinningMetric(email: AbEmailFields): "clicks" | "opens" {
  return email.ab_winning_metric === "opens" ? "opens" : "clicks";
}

/** undefined = leave the stored value alone. null = clear the split. */
export function parseSplitPct(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return undefined;
  return abSplitPct({ ab_split_pct: n });
}

export function parseWinningMetric(value: unknown): "clicks" | "opens" | undefined {
  if (value === undefined) return undefined;
  return value === "opens" ? "opens" : "clicks";
}

export function abSplitNote(email: AbEmailFields): string {
  const pct = abSplitPct(email);
  const metric = abWinningMetric(email);
  return `${pct}% / ${100 - pct}% split. Winner is chosen by ${metric}.`;
}

export function abPushReminder(email: AbEmailFields): string {
  const pct = abSplitPct(email);
  const metric = abWinningMetric(email);
  return `${pct}% / ${100 - pct}% split, winner by ${metric}. Set the A/B test up by hand in GHL.`;
}

export function abVersionLines(
  titles: Array<string | null | undefined> | undefined
): string[] {
  return (titles || [])
    .map((title) => (title || "").trim())
    .filter(Boolean)
    .map((title) => `${title} includes Version A and B.`);
}

/** Fields the client review payload adds for an email. Empty when it is not an A/B test. */
export function clientReviewVariantFields(email: AbEmailFields) {
  const ab = emailIsAb(email);
  return {
    html_content_b: email.html_content_b || "",
    ab_hypothesis: email.ab_hypothesis || "",
    ab_split_pct: email.ab_split_pct ?? null,
    ab_winning_metric: abWinningMetric(email),
    ab_test: ab,
    ab_split_note: ab ? abSplitNote(email) : "",
  };
}

export function templateName(
  campaignTitle: string,
  emailTitle: string,
  variant: AbVariant,
  max = 120
): string {
  const suffix = variant === "b" ? " - B" : "";
  const base = `${campaignTitle} - ${emailTitle}`;
  if (!suffix) return base.slice(0, max);
  if (base.length + suffix.length <= max) return base + suffix;
  return base.slice(0, Math.max(0, max - suffix.length)) + suffix;
}

export type PushJob = {
  emailId: string;
  title: string;
  variant: AbVariant;
  name: string;
  subject: string;
  html: string;
};

export function emailPushJobs(args: {
  campaignTitle: string;
  email: AbEmailFields & {
    id: string;
    title: string;
    html_content: string;
    subjects?: Array<{ id: string; subject: string }>;
    chosen_subject_id?: string | null;
  };
  nameLimit?: number;
}): PushJob[] {
  const email = args.email;
  const subject =
    email.subjects?.find((s) => s.id === email.chosen_subject_id)?.subject ||
    email.subjects?.[0]?.subject ||
    email.title;
  const limit = args.nameLimit ?? 120;
  const render = (html: string) =>
    renderAssetDoc({
      html_content: html,
      kind: (email.kind || "email") as AssetKind,
      body_format: (email.body_format || "html") as BodyFormat,
      media_url: email.media_url || null,
    }).html;

  const jobs: PushJob[] = [
    {
      emailId: email.id,
      title: email.title,
      variant: "a",
      name: templateName(args.campaignTitle, email.title, "a", limit),
      subject,
      html: render(email.html_content || ""),
    },
  ];
  if ((email.html_content_b || "").trim()) {
    jobs.push({
      emailId: email.id,
      title: `${email.title} (Version B)`,
      variant: "b",
      name: templateName(args.campaignTitle, email.title, "b", limit),
      subject,
      html: render(email.html_content_b || ""),
    });
  }
  return jobs;
}
