# MEG Sales Dashboard

Native Campaign Desk page: `/admin/sales`. The sidebar and page/API access use the new `page.sales` capability, enabled for admins by default. Grant it to additional staff through Admin Access. Both Team and Individual modes are filters over the same authorized sales dataset; Individual mode is not a privacy boundary.

## Setup

1. As the Campaign Desk owner, open **Sales → Connect GHL**, paste a **location Private Integration Token** for `0GKlxMiOTyF1FJ3vPBfo`, and click **Save & connect**. The server verifies the token against the fixed MEG location and its opportunities, encrypts it with Campaign Desk’s existing secret-storage helper, and saves it in the persistent database. The key is never returned to the browser or shown again. Only the owner can save or replace it; sales viewers see connection status. Required scopes: locations.readonly, users.readonly, opportunities.readonly, contacts.readonly, calendars/events.readonly, conversations.readonly and conversations/message.readonly. No write scopes are needed. Alternatively set `GHL_API_KEY` on the server; a saved UI connection takes precedence. Never use `NEXT_PUBLIC_` variables. Production requires the existing `SESSION_SECRET` for encryption. Rotating that secret requires reconnecting stored integrations.
2. Set optional `GHL_SALES_REPS_JSON` to map immutable GHL user IDs and overrides. Without overrides, the server resolves unique exact names from `/users/`; unresolved owners are flagged, with unavailable KPI totals instead of guessed identities. Chris's Discovery calendar was not supplied and must be configured for meeting reporting.

```json
{
  "luis": { "userId": "ACTUAL_GHL_USER_ID", "quota": 120000 },
  "jaycob": { "userId": "ACTUAL_GHL_USER_ID", "quota": 120000 },
  "lauren": { "userId": "ACTUAL_GHL_USER_ID", "quota": 120000 },
  "jason": { "userId": "ACTUAL_GHL_USER_ID", "quota": 120000 },
  "chris": {
    "userId": "ACTUAL_GHL_USER_ID",
    "calendarId": "ACTUAL_DISCOVERY_CALENDAR_ID",
    "quota": 120000
  }
}
```

Replace the example IDs with real values; do not deploy them as-is. Quotas must be positive USD amounts. Defaults are the amounts requested above. Configuration changes take effect after server restart. Configure quotas here rather than entering a browser-only value.

3. Preserve Campaign Desk's existing persistent SQLite volume. `sales_won_ledger` is created lazily and stores only opportunity ID, original owner, won value, and won timestamp. Back up the volume with the app's existing database backups.
4. Configure a GHL workflow triggered **when an opportunity becomes won**, before any onboarding pipeline/status/owner changes. Set `GHL_SALES_WEBHOOK_SECRET` to a random secret. Send `POST https://hub.marketingempiregroup.com/api/sales/won`, `Content-Type: application/json`, and `Authorization: Bearer <secret>` with actual GHL workflow fields:

```json
{
  "locationId": "0GKlxMiOTyF1FJ3vPBfo",
  "id": "<original opportunity ID>",
  "owner": "<sales rep GHL user ID at close>",
  "value": 0,
  "wonAt": "<actual ISO timestamp when won>"
}
```

The value above describes the payload type; map it to the real opportunity monetary value. The dashboard contains no sample performance data. Duplicate delivery is idempotent by original opportunity ID for owner and won date. The first win's owner and timestamp stay immutable, so an onboarding copy must not trigger a second won event. Use the original ID for backfills as well. Later GHL edits to a won opportunity's monetary value are applied on the next successful scan.

5. Backfill historical wins already moved/reassigned before installation through the same authenticated endpoint using their original IDs, owners, amounts and won dates. Current won opportunities are also captured on successful scans using `lastStatusChangeAt`. Original owner history cannot be reconstructed from current GHL records after reassignment. This integration cannot infer previously deleted wins or changed historical owners. Reopening an opportunity does not erase its original sale. If a still-visible GHL opportunity's monetary value is later corrected, the next scan updates the stored won amount while keeping the original owner and won date.
6. Install dependencies (`npm ci`), run `npm run typecheck`, `npm test`, and `npm run build`, then deploy through Campaign Desk's normal process. Verify live source responses and owner mappings before relying on the dashboard. No production environment variables are changed by this patch.

## API and service layer

- `GET /api/sales?range=Today` (also Yesterday, This Week, This Month, Last 30 Days, Custom). Custom accepts `from=YYYY-MM-DD&to=YYYY-MM-DD`, inclusive calendar dates, maximum 93 days. `refresh=1` bypasses cached results. Responses require the `page.sales` capability and use `Cache-Control: private, no-store`.
- `GET /api/sales/connection`: status only, restricted to sales viewers. `POST /api/sales/connection`: owner-only token verification and encrypted storage; same-origin validation and no key in responses. Successful replacement invalidates cached dashboard reads.
- `POST /api/sales/won`: authenticated GHL workflow ingestion. No browser token or GHL token is returned.
- `src/lib/sales/client.ts`: server-side GHL API v2 using `Version: 2021-07-28`, paginated opportunities, users, pipelines, conversations/call messages and contacts/tasks; per-calendar events in weekly windows. Fixed API host and location. Request timeouts, bounded concurrency and retry on 429/5xx. Upstream response bodies/tokens are not exposed in errors.
- `src/lib/sales/service.ts`: 5-minute in-process cache, concurrent request coalescing, at most 16 cached date ranges. Separate failures per module; incomplete pagination fails the entire affected source instead of showing partial totals. Cache is per app instance. Manual refresh and the dashboard’s 5-minute auto-sync run live reads. Failed sources show unavailable metrics, not zero. Last synced is labeled “Last sync attempt” on partial failures. The Sales page quietly re-reads every 5 minutes while the tab is visible, pauses while `document.hidden`, and refreshes on return if 5 minutes have elapsed.
- `src/lib/sales/store.ts`: durable won ledger on the existing SQLite database.
- `src/components/sales/SalesDashboard.tsx` and `sales.css`: responsive controls, tooltips, skeletons, KPI deltas, leaderboard, quotas, grouped bars, stage drilldown, meetings, follow-up queue and CSV export (with spreadsheet formula protection).

## Metric definitions and limits

- Reporting uses `America/Los_Angeles` with DST-aware boundaries. Weeks begin Monday. Previous period is the immediately preceding equal number of calendar days; today is compared with the full previous day. The custom upper date is inclusive. Quota attainment always uses the current Pacific month, regardless of reporting range.
- Outbound dials count outbound `TYPE_CALL` messages. GHL message `userId` determines attribution; the sender phone matches the supplied roster only when no user ID exists. Automated/API calls may be attributed by GHL to an assigned user; these are included. Unattributed calls are excluded with a coverage notice. Calls are not restricted by conversation last-message type, which would miss older calls followed by texts.
- Answered calls mean GHL call status answered, completed or connected; this is connection rate, not verified human answer rate. Voicemail/no-answer/busy/failed calls are excluded from answers.
- Booked means non-cancelled Discovery appointments **scheduled to occur** in the selected period, not bookings created during that period. Show rate uses past appointments with showed/noshow outcomes; unrecorded outcomes are excluded. Upcoming queue includes confirmed meetings from now through the next three Pacific calendar days. Missing Discovery calendars are surfaced as incomplete coverage, not assigned unrelated calendars.
- Pipeline is the **current open** value and count, across all pipelines for selected owners, with a selector and stage drilldown. Date filters do not imply historical open snapshots. A historical pipeline delta is intentionally unavailable rather than fabricated. Pipeline selection only affects the breakdown; other KPI cards remain across all pipelines.
- Won revenue means the current GHL opportunity monetary value credited to the original owner, not payments received. It is never restricted to an active sales pipeline. The ledger retains original owner and won date through onboarding moves and owner changes once captured, and refreshes monetary value from GHL on each successful scan. Do not count onboarding opportunities as additional sales.
- Contact tasks are fetched for every paginated contact, then filtered to incomplete assigned tasks. This is intentionally complete but can be slow for a large location; call scans can also be expensive. For high volume, add scheduled incremental ingestion into the existing DB rather than narrowing searches silently or displaying truncated totals. The current 5-minute cache is request-driven, with the open Sales tab quietly re-reading on that same interval. Enable the won workflow to capture changes while nobody is viewing the dashboard.
- No private token is required to render the empty/error states. Actual GHL data and production end-to-end verification require the token and mappings above.

API references: [GHL opportunities v2](https://marketplace.gohighlevel.com/docs/2021-07-28/ghl/opportunities/search-opportunity/index.html), [conversations](https://marketplace.gohighlevel.com/docs/2021-07-28/ghl/conversations/search-conversation/index.html), [messages](https://marketplace.gohighlevel.com/docs/2021-07-28/ghl/conversations/get-messages/index.html).

## Per-rep KPI goals

Every rep has targets of **50 outbound calls per day**, **at least 5 Discovery meetings per week and 20 per month**, **9 proposals sent per month** (within 3 business days of qualifying the sales conversation), and **2–3 closed-won sales per month** at **$60,000+ annualized per deal**. The monthly annualized revenue expectation is **$120,000 minimum** and **$180,000 target**. Scorecards show live progress, remaining activity, and completion. Multi-day reports show 50 calls per selected calendar day and a daily breakdown; surplus on one day does not complete a different day's goal. Monthly KPIs always use the current Pacific month independently of the reporting range. Discovery goals count non-cancelled appointments scheduled within that entire month, including future bookings; missing calendar mappings show unavailable. Deal counts use the original-owner won ledger and survive onboarding moves. CSV export includes targets and KPI actuals.

The company target is **$10M in revenue recognized during the year**. Road To $10M shows the annual bar plus a Jan–Dec monthly breakdown against an even **$833.3K/mo** pace. The default basis is Full contract (`Value × Contract Length`); Opportunity value remains available as a toggle. The equal-share planning target is $2M annually / approximately $166,667 monthly per rep. Recognized revenue actuals are explicitly unavailable until an authoritative recognition data source is connected. GHL opportunity monetary values are labeled as sales/opportunity value and are not assumed to be recognized revenue, cash collected, or annual contract value. Signing a 12-month agreement does not recognize its full value on the signing date. Existing client revenue and the timing of new sales are needed to forecast the company goal.

## Interactive winner board

The Sales arena ranks the selected reps by Calls, Discoveries, Wins, or Sales value within the selected reporting period. Positive tied scores share the same competition rank; zero or unavailable activity does not produce a winner. Podium cards and compact challenger rows open a keyboard-accessible native-dialog rep spotlight with activity rings and current pipeline/sales details. Milestone badges appear only for actual completed daily/monthly goals. Light, dark, mobile and reduced-motion preferences are supported. The detailed leaderboard and CSV export remain available in the expandable full team scorecard.

Calls now use the location-wide `/conversations/messages/export` endpoint with `channel=Call`, date boundaries, complete cursor pagination, and a count-completeness check. This avoids scanning every conversation and fails unavailable rather than showing truncated totals. The legacy v2 API version header is preserved and was verified against live MEG calls.

Follow-up tasks sync independently through `GET /api/sales/tasks` so the contact sweep does not delay the sales board. This endpoint requires `page.sales`, uses a separate 5-minute cache and request coalescing, and accepts `refresh=1`. It returns its own synced timestamp; the queue shows loading or a clean failure state until a complete task read succeeds. `/api/sales` now returns `tasks: []` with `available.tasks: false`; consumers needing follow-ups should use the separate task endpoint. Manual refresh starts both reads. Large contact sweeps can still be slow, but they no longer block sales metrics.

## Sales pipeline scope

The selector, open-deal response, pipeline breakdown and per-rep open-pipeline KPIs are restricted to verified pipeline IDs for Luis Gomez, Jaycob Forrest, Jorge Ventura, Chris Evans, Jason Lucaci and Lauren York. Team breakdown includes every open deal in those pipelines, including Jorge's deals; Individual view filters those deals to the selected roster owner. Top KPI totals and the five-rep leaderboard remain scoped to the configured roster. Unrelated onboarding, agency, inbound and old-team pipelines are excluded. Won attribution still scans and retains wins across all pipelines so onboarding moves do not erase credit.

Jaime Folgal's pipeline has not been created yet (confirmed by the owner). It is intentionally omitted. Once created, verify its GHL ID and add it to the allowlist in `src/lib/sales/pipelines.ts`.

## Rep scorecard

The Sales tab opens on Road To $10M, factual progress (YTD won, this period won, open pipeline, remaining), monthly progress bars, then the five KPI cards, then the winner board. **Rep performance** is a compact scorecard: one row per rep with calls, Discoveries, Strategy / Proposal, Agreements Sent and sign rate, closed-won, open pipeline, and a status pill. Click a row to open conversion rates and coaching. The Goals tab uses the 50-call / 5-weekly and 20-monthly Discovery / 9-proposal / 2–3 win / $120K–$180K annualized targets. Team Discovery totals include every rep with a linked calendar and note any unlinked calendar instead of blanking the team KPI. Call coaching uses elapsed Pacific business days and shows `X / Y` progress, or `No dial logs synced` when a rep has no dial activity. The GHL connection form, win-celebration preview, and data-coverage notes sit behind the header gear.

Strategy counts use live calendar events, not an Agreement Sent stage proxy. Verified calendar IDs are configured in the roster for Luis, Jaycob, Lauren, Chris, and both active Jason Strategy calendars. Optional `GHL_SALES_REPS_JSON` entries can override `strategyCalendarIds` with an array of real IDs. No additional token scopes are required beyond `calendars/events.readonly` already used for Discovery events. Chris's Discovery mapping remains unavailable until a calendar is explicitly configured.

Activity tiles show call attempts, non-cancelled/non-deleted Discovery and Strategy appointments scheduled within the selected reporting period (including future bookings), and original-owner wins in that period. Progression rates use **distinct contacts**, chronological event ordering, and only past scheduled meeting times within the same selected period. Repeated calls, repeated meetings and multiple wins on one contact cannot inflate a contact-progression rate. Call → Discovery matches a past scheduled Discovery after the contact's first outbound call; Discovery → Strategy matches a past scheduled Strategy after the contact's first Discovery; Strategy → Win matches a retained original-owner win after the contact's first Strategy. These rates describe same-period scheduled progression, not lifetime conversion or confirmed attendance. They can change as a period matures; longer reporting periods give contacts more time to progress.

Missing calendar mappings, unavailable sources, missing contact links, zero starting contacts, and undated historical wins produce an unavailable rate with an explanation. Actual zero progression with a nonzero, complete denominator displays 0%. Historical wins with missing original dates do not produce a guessed period win total in the funnel. Verified ledger backfills restore coverage. Coaching cues use the actual 50/day, 5/week and 20/month Discovery, 9/month proposal, and 2–3 win / $120K–$180K goals, with no invented industry conversion benchmarks. CSV export includes Strategy counts, progression percentages and starting-contact denominators.

The won ledger gains a nullable `contactId` column through an additive migration. Existing owner, amount and won timestamp stay unchanged. Original contacts are attached from real opportunity records when available and retained after subsequent onboarding moves/deletions. The `/api/sales/won` workflow payload may optionally include `contactId`; historical workflows without it remain supported. Provide the original GHL contact ID in future deliveries/backfills to preserve Strategy → Win linkage.

## Full contract value toggle

The private `/road-to-10m/<key>` view uses this same Sales dashboard, including monthly progress and the Full contract default. The header toggle switches won value between **Full contract** (the default: opportunity `Value` × the GHL opportunity custom field **Contract Length**, in months) and raw monthly **Opportunity value**. A `$2,500` deal with Contract Length `6` counts as `$15,000`. Full contract applies to Road To $10M, Monthly Progress, the Won value KPI card, the winner board, Rep KPI goals monthly revenue, the team scorecard, CSV export, and the win celebration banner. Deals with no Contract Length, an empty value, or `0` count as 1 month (raw Value) and are flagged on the KPI card.

Contract Length is stored as `contractMonths` on `sales_won_ledger`. It is kept current on every scan, because the field can be filled in after the close. Won monetary value is likewise refreshed from the live GHL opportunity on each scan. The won webhook also accepts an optional `contractMonths` number (1 to 120). The parser accepts numeric `6`, string `"6"`, and labels such as `"6 months"`.

To find the field, set `GHL_CONTRACT_LENGTH_FIELD_ID` to the custom field's ID, or give the Sales token the `locations/customFields.readonly` scope so it can look the field up by name, `contract_length`, or `contractLength`. Opportunity payloads that already include the field name can also be parsed without that lookup. Without a usable Contract Length, Full contract falls back to 1 month and the dashboard shows a warning.

## Agreements Sent and sign rate

Agreements Sent counts documents or mapped pipeline deals in the selected period. Sign rate is signed ÷ sent, and shows `—` when none were sent. The dashboard never invents agreement totals.

Preferred live source: GHL Documents & Contracts `GET /proposals/document`. This needs the `documents_contracts/list.readonly` scope on the Sales Private Integration Token. Sent documents are those with status sent, viewed, completed, or accepted. Signed documents are completed or accepted. Credit goes to the document creator, or to a roster user listed as a recipient.

If that API is missing scope (401/403) or returns no documents, Sales falls back to pipeline stages named Agreement Sent, Contract Sent, or Proposal Sent, plus Agreement Signed / Contract Signed / Proposal Signed. Won deals in the period also count as signed. Override the stage names or IDs with `GHL_AGREEMENT_STAGES_JSON`. If neither documents nor matching stages are available, the scorecard shows **Not tracked** and a data-coverage note explains which scope or stage mapping is needed.
