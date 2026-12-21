import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import * as campaign from "../public/campaign.js";

const origin = "http://127.0.0.1:4175";
const betaOrigin = "https://beta.example.org";
const sourceUrl = "https://docs.fireworks.ai/nexus/quickstart";
const sourceExcerpt = "Install Nexus and connect a coding agent to your project.";
const CTA = "Reply to book a $99/month builder review.";
const reviewReason = "Claims, CTA, rights and exact revision are owner-reviewed.";

async function call(app, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(origin + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }));
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  assert.equal(response.status, expected, `${method} ${path}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
  return body;
}

async function waitFor(app, path, predicate, { attempts = 300, delay = 5 } = {}) {
  let last;
  for (let index = 0; index < attempts; index += 1) {
    last = await call(app, path);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(`Timed out waiting for ${path}: ${JSON.stringify(last?.status)}`);
}

test("Swarm cinema focuses the latest real event card and the launch kit exports only the approved exact text", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-cinema-"));
  const dbPath = join(folder, "workspace.sqlite");
  const retrieveSource = async () => ({
    status: "fetched",
    title: "Nexus quickstart",
    excerpt: sourceExcerpt,
    receipt: { url: sourceUrl, fetchedAt: "2026-12-17T08:00:00.000Z", httpStatus: 200, contentType: "text/html; charset=utf-8", bytes: 80, contentHash: "0".repeat(64) },
  });
  const owner = createApp({ dbPath, origin, betaOrigin, dispatchEnabled: true, executionEnabled: true, campaignEnabled: true, retrieveSource });
  t.after(async () => {
    owner.close();
    await rm(folder, { recursive: true, force: true });
  });
  await call(owner, "/api/profile", "POST", {
    product: "Eric Chong",
    audience: "founders and builders",
    voice: "First-person founder voice. Real numbers, no hype.",
    sourceUrl,
    claim: "Eric Chong is building Pilot, the growth system that launched itself.",
    handles: { x: "ericofchong" },
    confirmed: true,
  }, 201);
  const created = await call(owner, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "Ran the same coding task twice today: plain Codex versus Codex routed through Fireworks Nexus Auto. Both passed 4/4. One task, n=1.",
    offer: "$99/month builder review from Learn Real AI.",
    cta: CTA,
    sources: [sourceUrl],
  }, 201);
  const strategyId = created.id;
  const complete = await waitFor(owner, `/api/strategies/${strategyId}`, (strategy) => strategy.status !== "running");
  const chosen = complete.artifacts.concepts[0];
  const selected = await call(owner, `/api/strategies/${strategyId}/select`, "POST", { revision: complete.revision, conceptId: chosen.id });
  const approved = await call(owner, `/api/strategies/${strategyId}/approve`, "POST", { revision: selected.revision });
  const anchorRevision = approved.approval.revision;
  const creative = await call(owner, `/api/strategies/${strategyId}/execution/creative-options`, "POST", { revision: anchorRevision }, 201);
  await call(owner, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: creative.generationId,
    optionId: creative.options[0].id,
    creativeRevision: creative.revision,
  });
  await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", { guidance: "First-person founder voice. Real numbers, no hype.", authorized: true });
  await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision: creative.revision,
  }, 201);

  const snapshot = async () => ({
    strategy: await call(owner, `/api/strategies/${strategyId}`),
    execution: await call(owner, `/api/strategies/${strategyId}/execution`),
    board: await call(owner, `/api/strategies/${strategyId}/campaign-board`),
  });

  assert.equal(typeof campaign.buildLaunchKit, "function", "public/campaign.js exports buildLaunchKit");

  // Produced but not reviewed: focus is the last produced asset card; the active wire leads to Results.
  let snap = await snapshot();
  let view = campaign.deriveSwarmView({ ...snap, product: "Eric Chong", handles: { x: "ericofchong" } });
  assert.equal(view.focusCard, "blog", "focus is on the last produced deliverable card");
  assert.equal(view.wires.find((wire) => wire.id === "blog-results").state, "active", "wire leaving the focus card is active");

  // Unapproved package: the kit must not present it as ready to post.
  let kit = campaign.buildLaunchKit({ view, handles: { x: "ericofchong" } });
  assert.match(kit, /NOT APPROVED/);
  assert.match(kit, /not published/i);

  // Reject the Instagram caption: focus moves to the rejected card and the kit stays blocked.
  const igAsset = snap.board.assets.find((asset) => asset.kind === "social-ig");
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: snap.board.packageRevision,
    artifactId: igAsset.id,
    contentHash: igAsset.contentHash,
    decision: "reject",
    reason: "Caption is not specific enough for the buyer.",
  });
  snap = await snapshot();
  view = campaign.deriveSwarmView({ ...snap, product: "Eric Chong", handles: { x: "ericofchong" } });
  assert.equal(view.focusCard, "ig", "focus follows the latest event to the rejected card");
  kit = campaign.buildLaunchKit({ view, handles: { x: "ericofchong" } });
  assert.match(kit, /BLOCKED/);
  assert.match(kit, /Caption is not specific enough/);

  // Pass everything and approve: focus lands on the founder gate; the kit has the exact approved text.
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: snap.board.packageRevision,
    artifactId: igAsset.id,
    contentHash: igAsset.contentHash,
    decision: "pass",
    reason: reviewReason,
  });
  snap = await snapshot();
  for (const asset of snap.board.assets) {
    if (asset.reviewStatus === "passed") continue;
    await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
      packageRevision: snap.board.packageRevision,
      artifactId: asset.id,
      contentHash: asset.contentHash,
      decision: "pass",
      reason: reviewReason,
    });
  }
  snap = await snapshot();
  await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", { packageRevision: snap.board.packageRevision, confirm: true });
  snap = await snapshot();
  view = campaign.deriveSwarmView({ ...snap, product: "Eric Chong", handles: { x: "ericofchong" } });
  assert.equal(view.focusCard, "approval", "focus lands on the founder approval gate");
  await call(owner, `/api/strategies/${strategyId}/campaign-board/results`, "POST", { type: "target", requests: 3, days: 7 });
  snap = await snapshot();
  view = campaign.deriveSwarmView({ ...snap, product: "Eric Chong", handles: { x: "ericofchong" } });
  assert.equal(view.focusCard, "results", "focus follows the latest event to the Results card");

  kit = campaign.buildLaunchKit({ view, handles: { x: "ericofchong" } });
  const xAsset = snap.board.assets.find((asset) => asset.kind === "social-x");
  const xText = `${xAsset.content.hook}\n\n${xAsset.content.body}\n\n${xAsset.content.cta}`;
  assert.ok(kit.includes(xText), "kit includes the exact approved X text");
  assert.ok(kit.includes("@ericofchong"), "kit names the real X handle");
  assert.ok(kit.includes("LinkedIn"), "kit names the LinkedIn channel");
  assert.ok(kit.includes("Reply to book a $99/month builder review."), "kit carries the exact CTA");
  assert.ok(kit.includes("3 requests in 7 days"), "kit carries the recorded target");
  assert.match(kit, /publicationAuthorized: false/);
  assert.match(kit, /not published/i);
  assert.doesNotMatch(kit, /NOT APPROVED|BLOCKED/);
});
