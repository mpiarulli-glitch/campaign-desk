# Road to $10M private viewing link

`/road-to-10m/<key>` opens a read-only Sales dashboard without account login. Anyone holding the URL can view the live sales metrics, deals, appointments, tasks, and CSV export. Share only within the intended team.

The deployed source stores only the SHA-256 digest of a randomly generated 256-bit viewing key in `src/lib/sales/sharing.ts`. The actual URL is delivered privately to the owner and is never committed. To revoke the link, remove or replace its digest and redeploy; replacing it issues a new link and invalidates the previous one.

Shared JSON routes validate the same key and support only dashboard data, tasks, and win celebrations. They do not authorize account access, connection settings, or writes. They use real GHL data and the normal server cache without allowing forced upstream refreshes. The shared page uses the same Road To $10M hero, monthly progress bars, Full contract default (`Value × Contract Length`), and 5-minute quiet refresh as `/admin/sales`, reading through that cache. Authenticated Sales routes retain their existing access checks. Both page and API are marked noindex and no-store; referrer policy prevents forwarding the private key to linked sites. Local `SALES_DASHBOARD_DEMO=1` serves the same fixture data on the shared routes without calling GHL.
