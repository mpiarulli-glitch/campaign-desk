// Email Team ownership of a client account.
//
// This is not rev_clients.account_manager. That field is the client-services
// account manager (Cassidy, Kyle Morris, Luis) and still drives review queues,
// Basecamp mentions, and Client Services. An email owner is one Email Team
// member, stored as a roster slug, or "" when the account is unassigned.
//
// Colors are pinned to the slug, not to list order, so adding a person does
// not reshuffle anyone else's color.

import { PEOPLE, personLabel, personTeam } from "./people";

export const EMAIL_OWNER_UNASSIGNED = "unassigned";

/** Tones 0 and 1 are reserved so the current Email Team stays distinct. */
const PINNED_TONE: Record<string, string> = {
  michael: "0",
  kristine_turner: "1",
};

const HASHED_TONE_COUNT = 6;

export interface EmailTeamMember {
  slug: string;
  label: string;
  tone: string;
}

export function isEmailTeamSlug(slug: string | null | undefined): boolean {
  const key = (slug || "").trim();
  return Boolean(key) && personTeam(key) === "email";
}

export function emailOwnerTone(slug: string): string {
  const key = (slug || "").trim();
  if (!key) return "";
  const pinned = PINNED_TONE[key];
  if (pinned) return pinned;
  let hash = 0;
  for (const char of key) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return String(2 + (hash % HASHED_TONE_COUNT));
}

export function emailTeamMembers(): EmailTeamMember[] {
  return PEOPLE.filter((person) => personTeam(person.slug) === "email")
    .map((person) => ({
      slug: person.slug,
      label: person.label,
      tone: emailOwnerTone(person.slug),
    }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.slug.localeCompare(b.slug));
}

export function emailOwnerLabel(slug: string): string {
  const key = (slug || "").trim();
  if (!key) return "Unassigned";
  return personLabel(key);
}

export function emailOwnerInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "–";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Stored value: a current Email Team slug, or "" for unassigned / unknown. */
export function normalizeStoredEmailOwner(raw: string | null | undefined): string {
  const slug = (raw || "").trim();
  return isEmailTeamSlug(slug) ? slug : "";
}

/**
 * A write from the owner control. "" and "unassigned" clear the owner.
 * Anything that is not a current Email Team slug is rejected.
 */
export function parseEmailOwnerInput(raw: string): string | null {
  const value = raw.trim();
  if (!value || value === EMAIL_OWNER_UNASSIGNED) return "";
  return isEmailTeamSlug(value) ? value : null;
}

export interface OwnerChoice {
  value: string;
  label: string;
}

/** Filter dropdown: All, each Email Team member, Unassigned. */
export function ownerFilterChoices(): OwnerChoice[] {
  return [
    { value: "all", label: "All" },
    ...emailTeamMembers().map((person) => ({ value: person.slug, label: person.label })),
    { value: EMAIL_OWNER_UNASSIGNED, label: "Unassigned" },
  ];
}

/** The one control that sets an account's owner. */
export function ownerAssignChoices(): OwnerChoice[] {
  return [
    { value: "", label: "Unassigned" },
    ...emailTeamMembers().map((person) => ({ value: person.slug, label: person.label })),
  ];
}

/**
 * Saved campaign-list filters used to store an account-manager slug in `owner`.
 * Those values are not Email Team members, so they fall back to All instead of
 * hiding every campaign.
 */
export function coerceOwnerFilter(raw: string | null | undefined): string {
  const value = (raw || "").trim();
  if (!value || value === "all") return "all";
  if (value === EMAIL_OWNER_UNASSIGNED) return EMAIL_OWNER_UNASSIGNED;
  return isEmailTeamSlug(value) ? value : "all";
}

export function matchesOwnerFilter(
  storedOrKey: string | null | undefined,
  filter: string | null | undefined
): boolean {
  const key = coerceOwnerFilter(filter);
  if (key === "all") return true;
  const slug = normalizeStoredEmailOwner(
    storedOrKey === EMAIL_OWNER_UNASSIGNED ? "" : storedOrKey
  );
  if (key === EMAIL_OWNER_UNASSIGNED) return slug === "";
  return slug === key;
}

export function emailOwnerDisplay(stored: string | null | undefined): {
  label: string;
  key: string;
} {
  const slug = normalizeStoredEmailOwner(stored);
  if (!slug) return { label: "Unassigned", key: EMAIL_OWNER_UNASSIGNED };
  return { label: emailOwnerLabel(slug), key: slug };
}
