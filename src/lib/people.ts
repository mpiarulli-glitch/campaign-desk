import type { AssetKind, AssetType } from "./asset-kinds";
import { ASSET_KINDS } from "./asset-kinds";
import { ADMIN_PEOPLE } from "./admin-people";

// productionAccess: entry-level forecast users normally get just Forecast,
// Calendar, and Snapshot — this additionally unlocks the (read-only, for
// non-admins) production scheduling tab.
// entryLevel: actually-active restricted forecast-role logins, i.e. the
// people who should show up in the owner's "view as team member" picker.
// cassidy/carlos/michael/kyle_morris/jerald are already covered by full
// admin logins, so they're excluded from that list.
export const SALES_PEOPLE = [
  { slug: "luis_gomez", label: "Luis Gomez", productionAccess: false, entryLevel: true },
  { slug: "jaycob_forrest", label: "Jaycob Forrest", productionAccess: false, entryLevel: true },
] as const;

export function isSalesPerson(slug: string | null | undefined): boolean {
  return SALES_PEOPLE.some(person => person.slug === slug);
}

export function landingPageFor(slug: string | null | undefined): string {
  return isSalesPerson(slug) ? "/admin/sales" : "/admin/hub";
}

export const PEOPLE = [
  ...SALES_PEOPLE,
  { slug: "cassidy", label: "Cassidy", productionAccess: false, entryLevel: false },
  { slug: "sylvia", label: "Sylvia", productionAccess: false, entryLevel: false },
  { slug: "kyle_morris", label: "Kyle Morris", productionAccess: false, entryLevel: false },
  { slug: "luis_romero", label: "Luis Romero", productionAccess: false, entryLevel: false },
  { slug: "carlos", label: "Carlos", productionAccess: false, entryLevel: false },
  { slug: "roy", label: "Roy", productionAccess: false, entryLevel: true },
  { slug: "michael", label: "Michael", productionAccess: false, entryLevel: false },
  { slug: "kristine_turner", label: "Kristine Turner", productionAccess: false, entryLevel: false },
  { slug: "genelle_francisco", label: "Genelle Francisco", productionAccess: false, entryLevel: true },
  { slug: "jack", label: "Jack", productionAccess: true, entryLevel: true },
  { slug: "paula", label: "Paula", productionAccess: true, entryLevel: true },
  { slug: "nathan", label: "Nathan Box", productionAccess: true, entryLevel: true },
  { slug: "randi", label: "Randi", productionAccess: true, entryLevel: true },
  { slug: "abel", label: "Abel", productionAccess: false, entryLevel: true },
  { slug: "mike_hines", label: "Mike Hines", productionAccess: false, entryLevel: false },
  { slug: "lana", label: "Lana Verrecchio", productionAccess: true, entryLevel: true },
  { slug: "saqib", label: "Saqib", productionAccess: false, entryLevel: true },
  { slug: "jerald", label: "Jerald", productionAccess: false, entryLevel: false },
] as const;

// The single owner account. Logging in as this slug issues the null-person
// admin session that every existing owner check reads (see auth.ts), so the
// owner keeps full access while still having a real, self-managed password.
export const OWNER_SLUG = "michael";

/**
 * Whose forecast the current session is acting as — used by the global timer
 * dock, which must never ask for another person's running tasks.
 *
 * Owner sessions carry a null person (that's how every owner check works), so
 * they resolve to OWNER_SLUG. Forecast-role and named-admin sessions use the
 * slug on the cookie. Null when there is no session, or a session with no
 * person that isn't the owner.
 */
export function forecastSlugForSession(session: {
  role: "admin" | "forecast" | null;
  person: string | null;
  owner?: boolean;
} | null): string | null {
  if (!session) return null;
  if (session.owner || (session.role === "admin" && !session.person)) {
    return OWNER_SLUG;
  }
  return session.person;
}

/* ---------------------------------------------------------------------------
   Team focus
   ---------------------------------------------------------------------------
   Which kinds of work a person owns. Everything scoped per team reads from this
   one map, so a new rule is one line here rather than a new flag threaded
   through the app.

     absent from the map -> owns everything (the default; most admins)
     a list              -> the campaign calendar shows those types by default
     an empty list       -> does no campaign work, so those features are hidden

   "By default" is deliberate: the calendar has a "See all" toggle, so this is
   the view someone starts in, not a wall. The one exception is an empty list,
   which hides the feature outright.

   Snapshot fill uses PERSON_TEAM (below), not this map. Calendar types and
   snapshot deliverable teams are related but not 1:1 — LinkedIn outreach is
   email-team work even though it is not a calendar asset type.
   ------------------------------------------------------------------------- */
export const TEAM_FOCUS: Record<string, readonly AssetType[]> = {
  // SEO: blog content.
  abel: ["blog_post"],
  carlos: ["blog_post"],
  // Social: posts and the video/carousel work that feeds production.
  randi: ["social_post", "social_video_carousel"],
  lana: ["social_post", "social_video_carousel"],
  // Web team, no campaign work for now.
  roy: [],
};

// The asset types this person's calendar shows by default. null means no
// restriction at all, which is different from [] meaning "none".
export function teamFocus(slug: string | null): readonly AssetType[] | null {
  if (!slug) return null;
  return Object.prototype.hasOwnProperty.call(TEAM_FOCUS, slug)
    ? TEAM_FOCUS[slug]
    : null;
}

// False only for people whose focus is explicitly empty.
export function doesCampaignWork(slug: string | null): boolean {
  const focus = teamFocus(slug);
  return focus === null || focus.length > 0;
}

// Role-default campaign kind scope from TEAM_FOCUS. The owner can override
// this per person on /admin/access (see effectiveCampaignKind in ./access).
// Returns null when the list is unrestricted.
export type CampaignKindScope = "blog" | "interactive" | "no_blog";

export function isCampaignKindScope(value: unknown): value is CampaignKindScope {
  return value === "blog" || value === "interactive" || value === "no_blog";
}

export function campaignKindFor(slug: string | null): CampaignKindScope | null {
  if (slug === OWNER_SLUG) return "no_blog";
  const focus = teamFocus(slug);
  if (!focus) return null;
  return focus.length === 1 && focus[0] === "blog_post" ? "blog" : null;
}

/** Asset kinds a scoped campaigns session may create and send for approval. */
export function assetKindsForCampaignScope(
  scope: CampaignKindScope | null
): AssetKind[] | null {
  if (scope === "blog") return ["blog"];
  if (scope === "interactive") return ["interactive"];
  if (scope === "no_blog") {
    return ASSET_KINDS.map((k) => k.kind).filter((k) => k !== "blog");
  }
  return null;
}

export function kindAllowedForCampaignScope(
  kind: AssetKind,
  scope: CampaignKindScope | null
): boolean {
  const allowed = assetKindsForCampaignScope(scope);
  return !allowed || allowed.includes(kind);
}

/* ---------------------------------------------------------------------------
   Teams
   ---------------------------------------------------------------------------
   A team owns deliverables. Deliverable editors can show someone the portion
   their team is responsible for, which needs two halves: which team a person
   is on (below) and which team owns a deliverable (snapshot_deliverables.team).
   The weekly snapshot desk is a separate list: departments stored on
   user_snapshot_departments. The owner and Friday-send account managers
   (canSeeFridayAsk) still see every section. A person with no department
   stored sees every section too. PERSON_TEAM does not drive that desk.

   Specialists (a slug in PERSON_TEAM) default to their own work. Account
   managers are an explicit list (SNAPSHOT_ACCOUNT_MANAGERS): they see every
   row, with Client Services (strategy, brand, production) sorted to the
   top. Untagged rows are classified from their category/name rather than
   shown to every specialist — see snapshot-fill.ts.
   ------------------------------------------------------------------------- */
export type Team =
  | "email"
  | "seo"
  | "social"
  | "web"
  | "onboarding"
  | "client_services"
  | "ads";

export const TEAMS: Array<{ slug: Team; label: string }> = [
  { slug: "email", label: "Email" },
  { slug: "seo", label: "SEO" },
  { slug: "social", label: "Social" },
  { slug: "web", label: "Web" },
  { slug: "onboarding", label: "Onboarding" },
  { slug: "client_services", label: "Client Services" },
  { slug: "ads", label: "Ads" },
];

export function isTeam(v: unknown): v is Team {
  return TEAMS.some((t) => t.slug === v);
}

export function teamLabelFor(slug: string): string {
  return TEAMS.find((t) => t.slug === slug)?.label || slug;
}

/**
 * Snapshot fill roster (stated 2026-08-28).
 *
 *    Specialist slug → team. The owner slug is on email so Michael's fill list
 * starts there even though the owner session itself carries a null person.
 * Cassidy and Kyle Morris are client services here and also account managers
 * (SNAPSHOT_ACCOUNT_MANAGERS): they get a team focus label but still see every
 * deliverable unscoped via isSnapshotAccountManager in snapshot fill.
 *
 *   michael      email
 *   kristine_turner email
 *   abel         seo
 *   carlos       seo
 *   randi        social
 *   lana         social
 *   roy          web
 *   saqib        web
 *   luis_romero  onboarding
 *   cassidy      client_services
 *   kyle_morris  client_services
 *   mike_hines   ads
 */
export const PERSON_TEAM: Record<string, Team> = {
  michael: "email",
  kristine_turner: "email",
  abel: "seo",
  carlos: "seo",
  randi: "social",
  lana: "social",
  roy: "web",
  saqib: "web",
  luis_romero: "onboarding",
  cassidy: "client_services",
  kyle_morris: "client_services",
  mike_hines: "ads",
};

/** Cassidy and Kyle Morris: every deliverable, Client Services rows first. */
export const SNAPSHOT_ACCOUNT_MANAGERS = ["cassidy", "kyle_morris"] as const;

/**
 * Who may open the Friday ask tab and send that week's snapshot by hand.
 *
 * Michael (the owner session), Morris Kyle (`kyle_morris`, not Kyle Onstott),
 * Cassidy, Luis Romero, and Jerald. These are existing roster slugs. The
 * Client Services send route uses the same list, so a visible Send now button
 * is the decision the server enforces.
 */
export const FRIDAY_ASK_PEOPLE = [
  OWNER_SLUG,
  "kyle_morris",
  "cassidy",
  "luis_romero",
  "jerald",
] as const;

export function canSeeFridayAsk(input: {
  person?: string | null;
  owner?: boolean;
}): boolean {
  if (input.owner) return true;
  const slug = input.person || "";
  return (FRIDAY_ASK_PEOPLE as readonly string[]).includes(slug);
}

/**
 * Manual Friday snapshot send.
 *
 * An admin session that still holds Weekly Snapshots (`page.client_services`),
 * and is on the Friday ask allowlist. The owner passes. A forecast session
 * does not, even with a page grant. Pause, enroll, and add stay on the
 * broader admin check and do not call this.
 */
export function canSendFridaySnapshot(
  who: {
    role: "admin" | "forecast" | null;
    person: string | null;
    owner: boolean;
  } | null,
  holdsWeeklySnapshots: boolean
): boolean {
  if (!who || !holdsWeeklySnapshots) return false;
  if (who.role !== "admin") return false;
  return canSeeFridayAsk({ person: who.person, owner: who.owner });
}

export function isSnapshotAccountManager(slug: string | null): boolean {
  return Boolean(slug) && (SNAPSHOT_ACCOUNT_MANAGERS as readonly string[]).includes(slug!);
}

export function personTeam(slug: string | null): Team | null {
  if (!slug) return null;
  return PERSON_TEAM[slug] ?? null;
}

// Roster members with no specialist team. Account managers for snapshot fill
// are the explicit SNAPSHOT_ACCOUNT_MANAGERS list, not everyone in this gap.
export function peopleWithoutTeam(): Array<{ slug: string; label: string }> {
  return PEOPLE.filter((p) => !PERSON_TEAM[p.slug]).map((p) => ({
    slug: p.slug,
    label: p.label,
  }));
}

export function personLabel(slug: string): string {
  return PEOPLE.find((p) => p.slug === slug)?.label || slug;
}

/**
 * Display name for a stored actor tag, as written by sessionActor in ./auth.
 *
 * Consults both rosters because they do not fully overlap: Kyle Onstott is an
 * admin login who is not on the forecast roster, and personLabel alone would
 * render him as his raw slug.
 *
 * A tag can carry an `:impersonated` marker. That is kept visible on purpose. The
 * session cookie does not record which admin was acting, so the only honest
 * reading of an impersonated write is "this is filed under Randi, but Randi may
 * not have typed it" — and crediting it to her flatly would be a small lie in a
 * record whose entire job is saying who did the work.
 */
export function actorLabel(tag: string): string {
  if (!tag) return "";
  const [slug, marker] = tag.split(":");
  if (!slug) return "";
  const label =
    PEOPLE.find((p) => p.slug === slug)?.label ||
    ADMIN_PEOPLE.find((p) => p.slug === slug)?.label ||
    slug;
  return marker === "impersonated" ? `${label} (via admin)` : label;
}

/** Name to show on a snapshot row, or empty when a script imported the sheet. */
export function snapshotAuthorLabel(tag: string): string {
  if (!tag || tag.startsWith("import:")) return "";
  return actorLabel(tag);
}

export function isValidPerson(slug: string): boolean {
  return PEOPLE.some((p) => p.slug === slug);
}

// Exactly who can see Production scheduling, by slug. An explicit list rather
// than "any admin", because being an admin and needing the shoot schedule are
// different things: Carlos is an admin on the SEO side and has no reason to see
// it. The owner is included so the rule reads in one place, though the owner
// passes every check anyway.
export const PRODUCTION_ACCESS: readonly string[] = [
  OWNER_SLUG, // michael
  "jack",
  "paula",
  "nathan",
  "randi",
  "lana",
  "cassidy",
  "sylvia",
  "luis_romero",
  "kyle_morris",
  "kyle_onstott",
] as const;

export function hasProductionAccess(slug: string): boolean {
  return PRODUCTION_ACCESS.includes(slug);
}

/**
 * Website Ops. The people who already run the website sheet: Roy, Saqib,
 * Luis, Carlos, Jerald, Sylvia, and Morris (Kyle Morris). Everyone else is
 * off until the owner turns on page.website at /admin/access. The owner
 * passes every check before this list is consulted.
 */
export const WEBSITE_OPS_ACCESS: readonly string[] = [
  OWNER_SLUG,
  "roy",
  "saqib",
  "luis_romero",
  "carlos",
  "jerald",
  "sylvia",
  "kyle_morris",
];

export function hasWebsiteOpsAccess(slug: string): boolean {
  return (WEBSITE_OPS_ACCESS as readonly string[]).includes(slug);
}

/**
 * Campaign calendar is an owner-only tool. The owner session (null person) and
 * Michael's named admin login both pass; impersonating does not, so "view as
 * Cassidy" matches what Cassidy would see.
 */
export function hasOwnerToolsAccess(session: {
  role: "admin" | "forecast" | null;
  person: string | null;
  owner?: boolean;
  impersonating?: boolean;
} | null): boolean {
  if (!session || session.impersonating) return false;
  if (session.role !== "admin") return false;
  return Boolean(session.owner) || session.person === OWNER_SLUG;
}

/**
 * Social QA is its own page, not a Campaigns tab. The social pair does the
 * work; owner plus a short leadership list can look back when something goes
 * wrong. Everyone else is off until granted on /admin/access.
 */
export const SOCIAL_QA_PEOPLE = [
  OWNER_SLUG,
  "randi",
  "lana",
  "cassidy",
  "sylvia",
  "kyle_morris",
] as const;

export function hasSocialQaAccess(session: {
  role: "admin" | "forecast" | null;
  person: string | null;
  owner?: boolean;
  impersonating?: boolean;
} | null): boolean {
  if (!session) return false;
  if (session.role !== "admin" && session.role !== "forecast") return false;
  const slug = session.person;
  const ownerSession =
    !session.impersonating &&
    session.role === "admin" &&
    (Boolean(session.owner) || slug === OWNER_SLUG || slug === null);
  if (ownerSession) return true;
  return Boolean(slug) && (SOCIAL_QA_PEOPLE as readonly string[]).includes(slug!);
}

export function socialQaAssigneeOptions(): Array<{ slug: string; label: string }> {
  return SOCIAL_QA_PEOPLE.filter((slug) => slug !== OWNER_SLUG).map((slug) => ({
    slug,
    label:
      PEOPLE.find((p) => p.slug === slug)?.label ||
      ADMIN_PEOPLE.find((p) => p.slug === slug)?.label ||
      slug,
  }));
}

export function defaultSocialQaAssignee(createdBySlug: string): string {
  const slug = createdBySlug.split(":")[0];
  if (slug === "randi") return "lana";
  if (slug === "lana") return "randi";
  return "lana";
}

/**
 * Kyle Onstott, Sylvia, Luis, and Morris land on a team-ops home instead of
 * the campaign dashboard: every forecast, production highlights, and a door
 * into Client Services.
 */
export const LEADERSHIP_HOME_SLUGS = [
  "kyle_onstott",
  "sylvia",
  "luis_romero",
  "kyle_morris",
] as const;

export function usesLeadershipHome(slug: string | null): boolean {
  return Boolean(slug) && (LEADERSHIP_HOME_SLUGS as readonly string[]).includes(slug!);
}

// SEO side of the team. They work on blog content only, so the campaigns list is
// filtered to blog assets for them rather than showing every client email.
export const SEO_ONLY_PEOPLE: readonly string[] = ["abel", "carlos"] as const;

export function isSeoOnly(slug: string | null): boolean {
  return Boolean(slug) && SEO_ONLY_PEOPLE.includes(slug as string);
}

export function entryLevelPeople() {
  return PEOPLE.filter((p) => p.entryLevel);
}

// An account manager is stored on a client as a first name, and the Basecamp
// display name does not follow from it. "Kyle" is Morris Kyle; Kyle Onstott is a
// different person who was being notified instead. "Luis" matched Luis Romero
// only by luck of roster order, with Debbie/Luis Mares also a candidate.
//
// Mapped explicitly, because a notification that pings the wrong colleague is
// worse than one that pings nobody. An unmapped value resolves to nothing rather
// than the nearest name.
/**
 * Extra Basecamp display names for a roster slug.
 *
 * Nathan Box is the name on the Video Editing roster. The production schedule
 * also writes him as Nate Box. Both are this login. A bare "Nate" is not
 * included: other people in the account use that first name.
 *
 * His Marketing Empire Group address is not stored. Basecamp masks other
 * people's emails, and the known-mailbox list only has addresses that were
 * already confirmed (Carlos and Abel). A blank email is how every other
 * roster row without a confirmed address is stored.
 */
export const BASECAMP_NAME_ALIASES: Record<string, readonly string[]> = {
  nathan: ["Nathan Box", "Nate Box"],
};

/** Label plus any extra Basecamp names, without duplicates. */
export function basecampNamesFor(slug: string): string[] {
  const label = PEOPLE.find((p) => p.slug === slug)?.label || "";
  const extra = BASECAMP_NAME_ALIASES[slug] || [];
  return [...new Set([label, ...extra].map((name) => name.trim()).filter(Boolean))];
}

/** Roster slug when this string is exactly someone's label or Basecamp alias. */
export function slugForBasecampName(name: string): string | null {
  const key = (name || "").trim().toLowerCase();
  if (!key) return null;
  for (const person of PEOPLE) {
    if (basecampNamesFor(person.slug).some((candidate) => candidate.toLowerCase() === key)) {
      return person.slug;
    }
  }
  return null;
}

export const ACCOUNT_MANAGER_BASECAMP_NAME: Record<string, string> = {
  kyle: "Morris Kyle",
  cassidy: "Cassidy Merideth",
  luis: "Luis Romero",
  sylvia: "Sylvia Artiga",
  randi: "Randi",
  lana: "Lana Verrecchio",
};

// Basecamp display name used when CC'ing Sylvia on review notes. Same mapping
// as the account-manager table so a first-name match cannot ping the wrong person.
export const SYLVIA_BASECAMP_NAME = ACCOUNT_MANAGER_BASECAMP_NAME.sylvia;

export function basecampNameForManager(value: string): string {
  return ACCOUNT_MANAGER_BASECAMP_NAME[(value || "").trim().toLowerCase()] || "";
}
