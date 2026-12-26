# iPad review workflow

Open `/admin/reviews` for the signed-in account's review and revision inbox. Home also shows a compact inbox. Filters and task preferences are remembered per account. Existing campaign access rules apply to queue results and direct review routes.

Review tools stay visible while scrolling. Focus mode uses an email/feedback split on wide screens and a single column in portrait. Reading size, selected email/version, focus mode and scroll position resume locally.

General feedback, replies and unsent pins save automatically on the current device, separately for each account, review, email and version. IndexedDB stores images; a synchronous text backup protects recent typing during page closure. If image bytes cannot be recovered, the interface asks for reattachment. Drafts are not synchronized between devices. Clearing browser storage removes them. Offline drafts never submit automatically; failed requests preserve feedback for retry.

Next review skips revision work, waits for drafts to save and blocks navigation if unsent feedback cannot be safely saved. Navigation is disabled while submitting. Empty reviews remain navigable if storage is unavailable.

The layout follows the visual viewport when an on-screen keyboard covers the page, keeping feedback actions above it. Touch targets and inputs are sized for tablets. Keyboard geometry has automated coverage; physical iPad keyboard behavior should also be checked on supported hardware.
