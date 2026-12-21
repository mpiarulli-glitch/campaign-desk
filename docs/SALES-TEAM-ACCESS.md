# Sales team logins

This change adds two separate named accounts:

| Name | Account slug | Default access |
| --- | --- | --- |
| Luis Gomez | `luis_gomez` | Sales dashboard and shared Home |
| Jaycob Forrest | `jaycob_forrest` | Sales dashboard and shared Home |

These are standard user accounts, not administrators. Luis Gomez is separate from the existing Luis Romero administrator. Neither new account can manage other accounts, API keys, Forecast, campaign editing, or other departments by default. The owner can adjust access through the existing Access page.

## After deployment

1. Sign in to Campaign Desk as the owner and open **Accounts** (`/admin/users`).
2. Find each person and create their individual invite link using the existing account action.
3. Share each private invite only with its intended recipient. Links expire after 72 hours and work once. No invitation emails are sent by this code change.
4. Each person opens their link, sets their own password, and completes the existing two-factor setup. No default/shared Sales password is provided, and shared environment passwords do not work for these two new accounts.
5. After setup, their login opens `/admin/sales` directly. The normal Sales page/API permissions still apply. They can view the Sales team dashboard but cannot change its GHL token.

Sales-only access does not require a Basecamp connection because it does not expose work-writing tools. Password and two-factor requirements remain. Granting any additional capability restores the normal Basecamp setup requirement when that integration is configured. Existing users' credentials and setup requirements are preserved.

Accounts are seeded into the persistent user database when the deployed app initializes it. Reseeding does not overwrite passwords, invite status, deactivation, or owner permission overrides. This file describes the intended deployed behavior; a local code change alone does not create accounts in production.
