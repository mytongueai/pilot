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
const CTA = "Request a written second look.";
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

async function setupProducedRun(t, prefix) {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  const dbPath = join(folder, "workspace.sqlite");
  const sourceBody = `<p>${sourceExcerpt}</p>`;
  const retrieveSource = async () => ({
    status: "fetched",
    title: "Nexus quickstart",
    excerpt: sourceExcerpt,
    receipt: {
      url: sourceUrl,
      fetchedAt: "2026-12-17T08:00:00.000Z",
      httpStatus: 200,
      contentType: "text/html; charset=utf-8",
      bytes: Buffer.byteLength(sourceBody),
      contentHash: "0".repeat(64),
    },
  });
  const owner = createApp({ dbPath, origin, betaOrigin, dispatchEnabled: true, executionEnabled: true, campaignEnabled: true, retrieveSource });
  t.after(async () => {
    owner.close();
    await rm(folder, { recursive: true, force: true });
  });
  await call(owner, "/api/profile", "POST", {
    product: "Harbor Line Dental",
    audience: "adults holding a big dental estimate",
    voice: "Plain, warm, specific",
    sourceUrl,
    claim: "Harbor Line Dental reviews a $1,400+ treatment estimate line by line in writing before you book.",
    confirmed: true,
  }, 201);
  const created = await call(owner, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "The biggest leak is unscheduled treatment already sitting in the practice's estimates.",
    offer: `Pre-Dental Check. Send your estimate. In 72 hrs: a one-page brief. Next step: ${CTA}`,
    cta: CTA,
    sources: [sourceUrl],
  }, 201);
  const strategyId = created.id;
  const complete = await waitFor(owner, `/api/strategies/${strategyId}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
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
  await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", {
    guidance: "Plain, warm, specific",
    authorized: true,
  });
  const produced = await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision: creative.revision,
  }, 201);
  const snapshot = async () => ({
    strategy: await call(owner, `/api/strategies/${strategyId}`),
    execution: await call(owner, `/api/strategies/${strategyId}/execution`),
    board: await call(owner, `/api/strategies/${strategyId}/campaign-board`),
  });
  return { owner, strategyId, produced, snapshot };
}

const card = (view, id) => view.cards.find((entry) => entry.id === id);
const visit = (entry, agent) => entry.visits.find((item) => item.agent === agent);

test("the campaign page exposes the Swarm tab and derives real agent visits, cursors and the founder gate from a produced run", async (t) => {
  const { owner, produced, snapshot } = await setupProducedRun(t, "growthlab-swarm-e2e-");

  // User-visible route contract: the Swarm tab and panel are part of the owner campaign page.
  const html = await call(owner, "/campaign");
  assert.match(html, /data-mode="swarm"/, "the campaign page has a Swarm tab");
  assert.match(html, /id="campaign-panel-swarm"/, "the campaign page has a Swarm panel");
  assert.match(html, /id="campaign-swarm"/, "the campaign page has the Swarm canvas mount");

  assert.equal(typeof campaign.deriveSwarmView, "function", "public/campaign.js exports the Swarm view derivation");

  // Freshly produced package: every deliverable is produced and pending review; the quality gate passes.
  let snap = await snapshot();
  let view = campaign.deriveSwarmView({ ...snap, product: "Harbor Line Dental" });
  for (const id of ["bet", "evidence", "voice", "x", "linkedin", "ig", "carousel", "blog", "results", "approval"]) {
    assert.ok(card(view, id), `Swarm canvas has the ${id} card`);
  }
  const xCard = card(view, "x");
  assert.equal(visit(xCard, "writer").state, "done");
  assert.equal(visit(xCard, "editor").state, "pending");
  assert.equal(visit(xCard, "qa").state, "passed");
  assert.equal(xCard.state, "pending");
  assert.match(xCard.content.text, /Harbor Line Dental reviews/);
  assert.equal(xCard.content.cta, CTA);
  assert.equal(visit(card(view, "ig"), "designer").state, "done");
  assert.equal(visit(card(view, "carousel"), "designer").state, "done");
  assert.equal(card(view, "bet").content.conceptTitle, snap.strategy.artifacts.concepts[0].title);
  assert.equal(card(view, "approval").state, "reviewing");

  // Stream lines are the real persisted events in order, each attributed to the agent that did the work.
  assert.equal(view.stream.length, snap.strategy.events.length);
  for (let index = 1; index < view.stream.length; index += 1) {
    assert.ok(view.stream[index].seq > view.stream[index - 1].seq, "stream is ordered by event sequence");
  }
  assert.ok(view.stream.some((line) => line.type === "concept.selected" && line.agent === "strategist"));
  assert.ok(view.stream.some((line) => line.type === "artifact.ready" && line.agent === "writer"));
  assert.ok(view.stream.some((line) => line.type === "campaign.produced" && line.agent === "writer"));
  assert.equal(view.stream.at(-1).type, "campaign.stage_completed");
  assert.equal(view.stream.at(-1).agent, "writer", "production completion is attributed to the Writer who produced the assets");

  // Reject the Instagram caption: the card shows the rejection with its reason and the Founder gate is blocked.
  const igAsset = snap.board.assets.find((asset) => asset.kind === "social-ig");
  const rejectReason = "Caption is not specific enough for the buyer.";
  await call(owner, `/api/strategies/${snap.strategy.id}/campaign-board/review`, "POST", {
    packageRevision: snap.board.packageRevision,
    artifactId: igAsset.id,
    contentHash: igAsset.contentHash,
    decision: "reject",
    reason: rejectReason,
  });
  snap = await snapshot();
  view = campaign.deriveSwarmView({ ...snap, product: "Harbor Line Dental" });
  const rejectedIg = card(view, "ig");
  assert.equal(rejectedIg.state, "rejected");
  assert.equal(visit(rejectedIg, "editor").state, "rejected");
  assert.match(visit(rejectedIg, "editor").detail, /Caption is not specific enough/);
  assert.equal(card(view, "approval").state, "blocked");
  assert.equal(view.cursors.find((cursor) => cursor.agent === "editor").cardId, "ig", "Editor cursor sits on the rejected card");
  assert.ok(view.stream.some((line) => line.type === "campaign.artifact_reviewed" && line.tone === "rej" && line.agent === "editor"));

  // Pass the rejected asset and the rest, then approve: the gate shows approved with publication still manual.
  await call(owner, `/api/strategies/${snap.strategy.id}/campaign-board/review`, "POST", {
    packageRevision: snap.board.packageRevision,
    artifactId: igAsset.id,
    contentHash: igAsset.contentHash,
    decision: "pass",
    reason: reviewReason,
  });
  snap = await snapshot();
  for (const asset of snap.board.assets) {
    if (asset.reviewStatus === "passed") continue;
    await call(owner, `/api/strategies/${snap.strategy.id}/campaign-board/review`, "POST", {
      packageRevision: snap.board.packageRevision,
      artifactId: asset.id,
      contentHash: asset.contentHash,
      decision: "pass",
      reason: reviewReason,
    });
  }
  snap = await snapshot();
  const approved = await call(owner, `/api/strategies/${snap.strategy.id}/campaign-board/approve`, "POST", {
    packageRevision: snap.board.packageRevision,
    confirm: true,
  });
  assert.equal(approved.approval.publicationAuthorized, false);
  snap = await snapshot();
  view = campaign.deriveSwarmView({ ...snap, product: "Harbor Line Dental" });
  const gate = card(view, "approval");
  assert.equal(gate.state, "approved");
  assert.equal(gate.content.approved, true);
  assert.equal(gate.content.publicationAuthorized, false);
  assert.equal(view.cursors.find((cursor) => cursor.agent === "founder").cardId, "approval");
  assert.equal(view.stream.at(-1).agent, "founder", "the approval stage completion is attributed to the Founder");
  assert.ok(view.stream.some((line) => line.type === "campaign.approved" && line.agent === "founder"));
  for (const id of ["x", "linkedin", "ig", "carousel", "blog"]) {
    assert.equal(card(view, id).state, "passed", `${id} card shows passed after review`);
  }
  assert.equal(view.stats.approved, true);
  assert.equal(view.stats.published, false);

  // Replay edge case: at a cursor before the review events, the rejection and the approval are not visible yet.
  const events = snap.strategy.events;
  const firstReview = events.find((event) => event.type === "campaign.artifact_reviewed");
  assert.ok(firstReview, "the run has review events");
  const before = campaign.deriveReplayProjection(events, firstReview.sequence - 1, snap.strategy.id);
  const replayView = campaign.deriveSwarmView({ replay: true, replayProjection: before, product: "Harbor Line Dental" });
  assert.equal(card(replayView, "ig").state, "pending");
  assert.equal(visit(card(replayView, "ig"), "editor").state, "pending");
  assert.equal(card(replayView, "approval").state, "reviewing");
  assert.equal(card(replayView, "approval").content.approved, false);
  assert.ok(replayView.stream.every((line) => line.seq < firstReview.sequence), "replay stream stops at the cursor");
  assert.notEqual(replayView.cursors.find((cursor) => cursor.agent === "founder")?.cardId, "approval", "founder cursor is not on approval before the approval event");

  const after = campaign.deriveReplayProjection(events, events.at(-1).sequence, snap.strategy.id);
  const replayEnd = campaign.deriveSwarmView({ replay: true, replayProjection: after, product: "Harbor Line Dental" });
  assert.equal(card(replayEnd, "approval").state, "approved");
  assert.equal(replayEnd.stream.length, events.length);
  assert.equal(produced.assets.length, 6);
});
