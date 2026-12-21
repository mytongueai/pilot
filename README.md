# Pilot runtime guide

Pilot turns an owner-approved founder note into reviewable organic campaigns and records manual learning evidence. The editable workspace is private and loopback-only. Runtime drafting is deterministic and offline; no external model, publishing connector, analytics service or paid campaign is used at runtime.

The earlier README was a planning-only snapshot. The planning documents remain in the private development repository. Early concept, architecture, the v1 offline reference and the v2 specification were prepared with ChatGPT; that planning work is disclosed and was not a verified Nexus implementation. The application code in this repository was built from scratch during the Buildathon window, and the earlier v1 offline reference was not reused. See `submission/BUILDLOG.md` and `submission/EVIDENCE.csv` for development provenance, observed local runs and pending evidence.

## Requirements and tests

- Node.js 22.13 or newer (verified with Node v22.23.0).
- No npm dependencies are required.
- Run the complete suite with `npm test`.
- The current suite has 82 passing Node tests. It uses synthetic inputs and temporary SQLite databases. It is not a measured application run and does not represent user traffic.
- Test checksums and the prior staged acceptance results are recorded in `submission/TEST-LOG.md`.

## Start the private owner workspace

For a single local owner listener:

```bash
npm start
```

Open `http://127.0.0.1:4173`. The editable workspace refuses non-loopback hosting unless public-only mode is explicitly selected. Work is stored in `.data/workspace.sqlite` by default. Keep that file and any private source proof out of public copies.

A confirmed profile requires a public HTTPS source URL and one claim the owner has checked. Additional article links or source proof can stay private; do not publish private dashboards, credentials or unrelated IP.

### Two-listener setup: private owner workspace and public beta intake

Run the owner workspace and the public beta listener as two separate loopback processes on distinct ports with the same explicit private absolute SQLite path. This example uses `127.0.0.1:4173` for the owner and `127.0.0.1:4174` for the public beta process, and `/Users/eric/.private/growthlab/workspace.sqlite` for both. Choose your own private absolute path outside the repository, restrict its permissions (for example `chmod 700`), and keep it out of public copies.

Owner process, loopback only, not proxied:

```bash
GROWTHLAB_HOST=127.0.0.1 \
GROWTHLAB_PORT=4173 \
GROWTHLAB_ORIGIN=http://127.0.0.1:4173 \
GROWTHLAB_BETA_ORIGIN=https://beta.example.org \
GROWTHLAB_DB=/Users/eric/.private/growthlab/workspace.sqlite \
npm start
```

Public beta process, loopback only, reachable from the public hostname only through the HTTPS reverse proxy:

```bash
GROWTHLAB_HOST=127.0.0.1 \
GROWTHLAB_PORT=4174 \
GROWTHLAB_PUBLIC_ONLY=1 \
GROWTHLAB_BETA_INTAKE=1 \
GROWTHLAB_ORIGIN=https://beta.example.org \
GROWTHLAB_BETA_ORIGIN=https://beta.example.org \
GROWTHLAB_DB=/Users/eric/.private/growthlab/workspace.sqlite \
npm start
```

- Both processes bind loopback only. The owner workspace is not exposed by the proxy and remains private on `127.0.0.1:4173`.
- Node does not terminate TLS. An existing HTTPS reverse proxy for the public hostname must route only to the public beta process (`127.0.0.1:4174`) and preserve the Host header as `beta.example.org`, which must match `GROWTHLAB_ORIGIN`. For example, nginx:

```nginx
server {
  listen 443 ssl;
  server_name beta.example.org;
  # Use an existing certificate for beta.example.org.
  ssl_certificate     /etc/ssl/beta.example.org.crt;
  ssl_certificate_key /etc/ssl/beta.example.org.key;
  location / {
    proxy_pass http://127.0.0.1:4174;
    proxy_set_header Host $host;
  }
}
```

- The public beta listener serves `/beta` and `POST /api/beta`; it does not serve the workspace API or the owner-only CSV download (`/api/beta/requests.csv` returns 404).
- The owner process sets `GROWTHLAB_BETA_ORIGIN=https://beta.example.org` so exported beta links point to the public beta listener.
- Simulated reverse-proxy headers on loopback are not a public deployment.
- To reach a loopback-only owner workspace on a remote host, an SSH tunnel is acceptable only after the existing VM host key is independently verified. Do not bypass host authentication. The actual SSH check failed because the host key changed, and the trusted private-network path timed out. No deployment is claimed.
- Stop both processes before copying the database.

## Owner-led X composer, link and observation flow

1. Save the confirmed source profile.
2. Enter a genuine founder note, launch goal and call to action. Offline generation creates A and B drafts for X, LinkedIn and TikTok. The pair changes only the opening hook.
3. Edit and approve the exact draft revision. Editing a hook creates a new pending revision and clears approval for that revision.
4. If using the public beta listener, set `GROWTHLAB_BETA_ORIGIN` on the owner process before export so links point to the public HTTPS intake.
5. Export the approved drafts. Export is manual and revision-bound.
6. For an approved X draft, open `composerUrl`. It opens the X composer with the exact approved text and the attributed beta link. Review the text, link, destination and account before posting.
7. Publish manually from X. Pilot does not send, schedule, deploy or access the account.
8. Record the published URL and UTC publication time in Pilot. This receipt is owner-reported.
9. Record manual exposure and click counts for each variant at the same elapsed time after publication. The learning guide allows a five minute timing tolerance. Missing publication or observation timestamps are missing window evidence, not a match. A pending observation is distinct from a measured zero.
10. Review the next test. Comparisons are within one channel, manual and observational. They do not prove causation and are not compared across platforms.

Beta requests require consent. The owner summary shows an attributed count and does not expose email addresses. The private Learn section can download the consented requests as a formula-safe CSV with exact attribution. The public listener cannot access that CSV.

## Runtime modes and environment variables

| Variable | Effect |
| --- | --- |
| `GROWTHLAB_ORIGIN` | Externally visible origin used for Host and same-origin checks. In editable mode it must be loopback. Public-only mode may use a public origin. Beta intake requires HTTPS. |
| `GROWTHLAB_PUBLIC_ONLY` | Set to `1` for the separate read-only sample site. It serves `/demo`, has no workspace API and redirects `/` to `/demo`. |
| `GROWTHLAB_BETA_INTAKE` | Set to `1` only with public-only mode, an HTTPS origin and an explicit database path. It serves the beta page and accepts consented signups. It does not serve the workspace API. |
| `GROWTHLAB_BETA_ORIGIN` | Public HTTPS origin used for beta links in exports. It does not enable intake by itself. Set it on the owner process before exporting when the beta listener is separate. Use the same value as `GROWTHLAB_ORIGIN` when one listener serves beta intake. |
| `GROWTHLAB_DB` | SQLite database path. The default is `.data/workspace.sqlite`. Beta intake requires an explicit absolute path. Use the same private absolute path for both listeners only when intentionally sharing attribution data. |
| `GROWTHLAB_PORT` | Listen port. The default is `4173`. Use distinct loopback ports (for example `4173` owner and `4174` public beta) when running both listeners. |
| `GROWTHLAB_HOST` | Listen host. The default is `127.0.0.1`. Keep both listeners on loopback. |

### Public read-only demo

Use a distinct loopback port when the owner workspace is already on `4173`:

```bash
GROWTHLAB_HOST=127.0.0.1 \
GROWTHLAB_PORT=4175 \
GROWTHLAB_PUBLIC_ONLY=1 \
GROWTHLAB_ORIGIN=https://demo.example.org \
npm start
```

This mode is separate from the owner workspace and contains synthetic example data only. Node does not terminate TLS. Place it behind an existing HTTPS reverse proxy that preserves the configured Host header.

## Tested capabilities

- Confirmed profile and source claim handling.
- Offline A/B draft generation with the body and call to action held constant.
- X, LinkedIn and TikTok defaults, plus optional Instagram Reels and YouTube Shorts export drafts.
- Revision-aware review, approval and manual export.
- Persistence across restart and stale revision rejection.
- Owner-reported publication receipts.
- Manual observations with measured zero and missing counts kept distinct.
- Elapsed-window guidance with a five minute tolerance and no causal claim.
- Consent-based beta intake attributed once to an exported revision.
- Private, formula-safe CSV download of consented beta requests; the public listener returns not found.
- Public read-only sample isolation.
- X composer URL with the approved text and attributed public beta link.
- Two loopback listeners sharing one SQLite path: a synthetic smoke test passed for the complete flow, including the owner-only contact download and public route denial. Simulated reverse-proxy headers on loopback are not a public deployment.

## Observed local run and verification

- Real input local run observed at 2026-12-17T07:41:47.289Z (December 16, 2026, 11:41:47 p.m. PST). The input was the launch announcement text supplied in the private GTM copy, which is not part of this public entry. The app generated six offline pending drafts across X, LinkedIn and TikTok. No draft was owner approved, and no post, actual engagement or real beta request occurred. This is a local real-input application result, not measured public traction.
- Separately, a synthetic independent Chrome walkthrough and a two localhost listener smoke test passed for the complete flow, including the owner-only contact download and public route denial. Both used synthetic data. Simulated reverse-proxy headers on loopback are not a public deployment.
- `npm test` passes the full synthetic Node suite (82 tests at this writing) with Node v22.23.0. The suite uses synthetic inputs and temporary SQLite databases and is not a measured application run.

## Development provenance

Nexus CLI v0.12.8 and Codex CLI 0.178.0 were verified. All three genuine completed Nexus tasks used `nexus/auto` restricted to Fireworks hosted models (Fireworks-only). The authenticated Pro plan was active and overage was disabled. Hardware provider identity beneath Auto, billed cost, private registration match, selected entry option/category and the private dashboard screenshot remain unverified.

- Nexus task 1 authored `app/drafts.mjs` and `app/learning.mjs` (channel drafts and next-test guidance) in commit `bed7b96`. Elapsed 93.332 s, 17 requests, 96,860 uncached input tokens, 838,500 cache-read tokens and 55,004 output tokens; billed cost unavailable.
- A separate Codex session (not a Nexus task) built the workspace, UI and core flow in commit `63217ca`, covering the SQLite workspace, narrative library, approval and export flow, receipt and beta intake, and X composer handoff. No Nexus receipt applies to this separate Codex session and none is pending.
- Nexus task 2 corrected comparable elapsed observation windows and added the regression in `test/learning.test.mjs` in commit `1d4f6d3`. Elapsed 383.409 s, 50 requests, 192,137 uncached input tokens, 3,001,511 cache-read tokens and 36,322 output tokens; billed cost unavailable.
- Nexus task 3 added the private consented lead export and the founder video runbook in commit `3224884`. Elapsed 133.743 s, 27 requests, 154,660 uncached input tokens, 1,151,785 cache-read tokens and 26,270 output tokens; billed cost unavailable.
- The current documentation task updated documentation files only. Its Nexus metrics will be captured separately by the operator. No source code or frozen test was changed.
- Parallel supervisor records are kept in the private development repository.

A prior X announcement was published manually through ChatGPT and Blotato: https://x.com/ericofchong/status/2133451297625936270 . It is an external baseline, not Pilot output.

## Remaining gates

- No app-generated post has been published or recorded.
- No actual measured engagement from an app-generated post has been captured. Results remain pending.
- No actual public beta opt-in has been verified.
- No public deployment is claimed. Simulated reverse-proxy headers on loopback are not a public deployment. The actual SSH check failed because the host key changed, and the trusted private-network path timed out. No host-key or access bypass was attempted.
- Public GitHub visibility, MIT licensing and fresh-clone review are recorded in `submission/EVIDENCE.csv`. The final HackerSquad submission was entered by the owner on December 20, 2026 before the deadline. Actual registration, entry option and account match, redacted dashboard evidence, human-narrated video and per-builder attachments remain the owner's records and are not verified here.
- Keep synthetic tests separate from measured application runs. Do not substitute one for the other.

## Human-led launch checklist

1. Confirm official rules, registration, category and account evidence privately.
2. Start the private workspace and save a checked source profile.
3. Generate and approve the X A and B drafts.
4. If authorized, start the HTTPS beta listener on its separate loopback port and export with the public beta origin.
5. Open each X composer link, verify the exact draft and link, then publish manually.
6. Record each X URL and publication time immediately.
7. Record both observations at the same elapsed time after publication.
8. Use a human-recorded TikTok video as the first video test. Keep the founder voice human; no AI voiceover.
9. Treat LinkedIn as the default organic peer to X. Use Instagram Reels and YouTube Shorts only as optional export formats.
10. Record actual opt-ins and engagement as they arrive. Do not manufacture values, repeat posts or claim causation.

## Growth Factory (owner-only)

The private owner workspace includes a Growth Factory at `/factory` (rail link **Growth Factory**). It selects one of four commercial objectives, persists nine stages and real run events, retrieves only explicit allowlisted public HTTPS sources server-side, lets the founder select one of three concepts, revise an assumption and approve a revision-bound strategy, then creates a linked campaign with six reviewable channel drafts through the existing generator. Draft approval stays on the existing revision-bound endpoint; the first draft approval timestamp is stable, and elapsed times, source coverage and validated source receipts are recorded without inventing revenue. Runtime generation is deterministic and offline; no model call, web search, publishing, deployment, dependency or spend is added. The demo case, `GROWTHLAB_SOURCE_HOSTS`, public-only denial and test commands are documented in the private development repository. The original seven-test suite is unchanged; `test/factory.test.mjs` adds two Growth Factory tests and `test/sources.test.mjs` adds three retrieval-guard tests. Opportunity evaluation, owner qualification, the Swarm opportunity node and owner-recorded commercial outcomes are documented in the private development repository; `test/opportunity.test.mjs` covers the lineage and privacy boundary.
