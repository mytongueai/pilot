# Pilot demo acceptance

A founder can confirm a profile and a sourced claim, turn one founder note into an explicitly labeled campaign for X, LinkedIn and TikTok, and approve and export an exact draft. Each channel has an A/B pair that changes only the hook. After restarting the workspace, a hook edit clears approval and excludes that revision from export until the founder approves it again. A stale approval request is rejected.

A founder can attach a measured result to an exported revision and see the next test without confusing missing observations with measured zero. A beta signup requires consent and credits the exact exported revision once, even after repeat submissions. The public demo serves read-only example data without exposing the workspace or signup addresses.

Acceptance runs through the same Fetch request handler used by the website. The synthetic inputs never leave the process. The approval edge case follows the independently recorded Nexus acceptance scenario from the December 16 checkpoint.

A founder can use a saved narrative in another campaign, optionally include Reels and Shorts export drafts, and preserve the original source when the current profile has changed. After an approved export, a founder can record the published post URL before any measurements arrive. A subsequent draft edit preserves prior approval and publication history without assigning the older result to the new revision.

The owner can open X’s composer with an approved draft and a public beta link attached to its exact revision. A separate public listener can accept a consented signup from that link while serving no workspace API. The owner then sees the attributed count without an email address in the results.

A founder can record when each post was published. Pilot compares results only at the same elapsed time after publication, with a short practical tolerance. It does not treat missing timestamps, pending observations, measured zeros or different channels as comparable. Guidance stays observational and manual.

## Growth Factory promise

A founder can select a commercial objective, enter a founder note, offer, call to action and a small set of explicit public source URLs, and watch a nine-stage Growth Factory run persist real running/complete/blocked or interrupted states through polling. The workspace retrieves only allowed public HTTPS hosts server-side with DNS-pinned IPv4, no redirects or private fields, labels founder-provided information, source-verified excerpts, hypotheses and recommendations, and lets the founder choose one of three differentiated concepts, revise an assumption, and approve a revision-bound strategy that creates a linked existing campaign with six reviewable channel drafts. First draft approval still uses the existing revision-bound endpoint, the first approval timestamp stays stable, and no revenue is invented.

### Highest-risk edge case

A source list can mix an allowed host that fails, an unlisted host, and a structurally unsafe URL (credentials, explicit port, query string with private parameters, IP literal or localhost). The unsafe URL must be rejected without any request, the unlisted host must be skipped with an honest explanation, the allowed failure must leave the run partial or blocked and explicitly tentative, and a workspace restart mid-run must report interrupted work instead of leaving a strategy running. The browser must never fetch source URLs directly, and no owner or private fields may be forwarded to retrieval.

## Sales and waitlist pages promise

A cold visitor to the public beta listener lands on a sales page at `/` that says who Pilot is for, the three-step loop, the Founding Builder review offer and a way to request access. The beta page carries the same offer and links to the offer page at `/sprint`, which states what a founder brings, what they leave with, the $99/month founding rate with five founding seats, and the $199/month price after those seats. The public listener serves the sales page at `/` instead of redirecting to `/demo`, while the owner workspace keeps serving the private workspace at `/`. The sales and offer pages load no script, carry no inline style and no external stylesheet, and the beta signup still accepts a consented submission with attribution.

### Highest-risk edge case

The owner workspace `/` must keep serving the private workspace shell and never the public sales page, and the public listener's `/demo` sample must stay reachable from the sales page after `/` stops redirecting to it.

## Kink picker and breakthrough kit promise

The owner workspace lists fifteen stuck stages ("kinks") in five layers in the founder's own words, each with the symptom, the aim and the gate it targets. Selecting one persists across a workspace restart; an unknown kink is rejected and the selection stays. Given a kink and a lead, the breakthrough kit returns deterministic drafts in the founder's voice: a reply email that names the lead, their product, their live link and the meeting line, a 48-hour follow-up email, a short text reminder, and a call script with the discovery questions. If the founder has a meeting link it goes in every draft; if they only have slots, the slots go in; if they have neither, the meeting line asks for two times instead of inventing a link. The public beta listener exposes none of these routes.

### Highest-risk edge case

A founder with no meeting link and no slots must never get a fabricated booking URL; the kit must fall back to asking for two times, and the persisted kink selection must survive closing and reopening the same SQLite workspace.
