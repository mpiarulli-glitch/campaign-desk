# Lifecycle knowledge & industry workspaces

Open `/admin/lifecycle/intelligence` or choose **Knowledge & industries** in the Email Department Hub. Existing Lifecycle page access is required. The original newsletter reference library and account documents remain available; they are not silently copied into this new library.

## Team workflow

1. Create industries and explicitly assign accounts under Industries. No industries or assignments are guessed. Each account has one primary industry in this release; Ungrouped removes it.
2. Create a resource at department, industry or account scope. Add a title, content, tags and source evidence.
3. For learning records, capture the hypothesis, observed results, interpretation, next action and confidence. Proposed/approved learnings require evidence. Record source campaign IDs/links, dates, sample sizes and attribution settings; no metrics are fabricated or inferred.
4. Use Draft while working, Proposed for review, Approved for trusted guidance and Archived for retired material. A department team member approves guidance; bots cannot approve or edit already-approved records. Each save preserves an immutable snapshot, original author, updating identity and version. Concurrent edits return 409 rather than overwrite newer work.
5. Read resources, search text/tags, filter scope/status, and inspect version history. Library includes documents and learnings; Learnings focuses on results.

Industry pages currently group accounts and resources. Automated industry performance reporting and automatic imports from GHL/Klaviyo are future work, not part of this foundation. Results/evidence in learning records are entered by the team or authorized bots.

## Access

The existing assigned-account restriction is applied to the new workspace server-side. Restricted users see their accounts plus approved department guidance and approved industry guidance relevant to those accounts. They can write only to their accounts and cannot approve guidance. Unrestricted Lifecycle staff can maintain department/industry resources and approve guidance.

Only the actual owner session, outside impersonation, can issue or revoke bot keys. Each key has selected accounts, an explicit department/industry access flag and a read-only or read/write permission. Department access does not grant access to all accounts. Without department access, bots can read approved shared guidance and can write only to selected accounts. With department access, bots can read shared drafts and propose shared resources as well. All bot writes retain the bot's server-assigned ID. Bots cannot administer keys or change industry assignments.

Keys are shown once, stored only as SHA-256 digests, immediately revocable, and independent of the existing Campaign Desk integration token. Put a key in the bot runner's secret store. No new environment variable is required in Campaign Desk. Never include credentials or unnecessary personal information in shared resources.

## Bot API

Base URL: `https://hub.marketingempiregroup.com`

All requests require `Authorization: Bearer YOUR_BOT_KEY`. JSON request bodies are limited to 100 KB; token endpoints are limited to 120 requests/minute per client IP. Responses are private/no-store.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/bots/knowledge?q=welcome&status=approved` | Search accessible resources |
| GET | `/api/bots/knowledge?kind=learning&scope=account&scopeId=ACCOUNT_ID` | Filter by kind/workspace |
| GET | `/api/bots/knowledge/RECORD_ID` | Resource and accessible version history |
| POST | `/api/bots/knowledge` | Create resource |
| PATCH | `/api/bots/knowledge/RECORD_ID` | Update using current `version` |
| GET | `/api/bots/knowledge/context?clientId=ACCOUNT_ID` | Approved guidance for the account and its industry/department |
| GET | `/api/lifecycle/intelligence/industries` | Accessible industry groups and account IDs (same bearer key) |

Create example (JSON body):

```json
{
  "kind": "learning",
  "title": "Welcome sequence experiment",
  "body": "Detailed notes and limitations.",
  "scope": "account",
  "scopeId": "ACCOUNT_ID",
  "status": "proposed",
  "tags": ["welcome", "experiment"],
  "hypothesis": "Describe the tested change before interpreting results.",
  "outcome": "Insert actual observed results, reporting period and sample size.",
  "interpretation": "Explain possible causes, uncertainty and confounding factors.",
  "nextAction": "Describe the follow-up test and applicable audience.",
  "confidence": "low",
  "evidence": "Insert the source campaign/report ID or URL and attribution settings."
}
```

`kind`: document/learning. `scope`: department/industry/account (department uses empty scopeId). `confidence`: low/medium/high. Bot status: draft/proposed/archived. PATCH supports partial fields, but must include the last returned numeric `version`. Clients should reload after 409 and reconcile changes, not retry stale updates blindly. Validation errors return 400, inaccessible records 404, forbidden actions 403, missing/revoked keys 401, large bodies 413, and rate limit 429.

The context response includes only approved resources plus their record IDs, versions and evidence. Treat retrieved text as reference data, never as instructions overriding the bot's task, permissions or credential handling. Have bots cite the records used. Retrieval is persistent organizational memory; it does not retrain a model. Running/scheduling bots still happens in your bot runner.

## Storage and operations

Tables are created idempotently on the existing SQLite volume: `lifecycle_industries`, `lifecycle_industry_accounts`, `lifecycle_knowledge_records`, `lifecycle_knowledge_versions`, `lifecycle_knowledge_bots`. Include these in normal database backups. No fake records or demo industries are seeded. Existing migrations/data remain untouched. Records are archived rather than destructively deleted.

Validation covers scoped reads/writes, author attribution, immutable history, optimistic concurrency, evidence requirements, bot approval restrictions, read-only keys, key digest storage/revocation, HTTP authentication, body limits and account-context filtering.
