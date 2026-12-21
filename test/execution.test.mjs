import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";
const quickstart = "https://docs.fireworks.ai/nexus/quickstart";
const quickstartExcerpt = "Install Nexus and connect a coding agent to your project.";
const sourceBody = `<p>${quickstartExcerpt}</p>`;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const profile = {
  product: "Pilot",
  audience: "technical founders preparing a first launch",
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};

async function call(app, base, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(base + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin: base },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }));
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  assert.equal(
    response.status,
    expected,
    `${method} ${path}: ${typeof body === "string" ? body : JSON.stringify(body)}`,
  );
  return body;
}

async function waitFor(app, path, predicate, { attempts = 300, delay = 5 } = {}) {
  let last;
  for (let index = 0; index < attempts; index += 1) {
    last = await call(app, origin, path);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(`Timed out waiting for ${path}: ${JSON.stringify(last?.status)}`);
}

test("execution swarm is flag-gated, revision-bound, produces exact artifacts, and never sends", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-execution-"));
  const dbPath = join(folder, "workspace.sqlite");
  const fixtures = {
    [quickstart]: {
      status: "fetched",
      title: "Nexus quickstart",
      excerpt: quickstartExcerpt,
      receipt: {
        url: quickstart,
        fetchedAt: "2026-12-17T08:00:00.000Z",
        httpStatus: 200,
        contentType: "text/html; charset=utf-8",
        bytes: Buffer.byteLength(sourceBody),
        contentHash: sha256(sourceBody),
      },
    },
  };
  const retrieveSource = async (url) => fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." };
  const owner = createApp({
    dbPath,
    origin,
    betaOrigin,
    dispatchEnabled: true,
    executionEnabled: true,
    retrieveSource,
  });
  const flagOff = createApp({ dbPath, origin, dispatchEnabled: true, executionEnabled: false, retrieveSource });
  const publicApp = createApp({
    dbPath,
    origin: betaOrigin,
    betaOrigin,
    publicOnly: true,
    betaIntake: true,
    dispatchEnabled: true,
    executionEnabled: true,
    retrieveSource,
  });
  t.after(async () => {
    publicApp.close();
    flagOff.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  await call(owner, origin, "/api/profile", "POST", profile, 201);
  const created = await call(owner, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources: [quickstart],
  }, 201);
  const strategyId = created.id;
  const complete = await waitFor(owner, `/api/strategies/${strategyId}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");

  // The new boundary is absent by default and closed to the public listener.
  await call(flagOff, origin, `/api/strategies/${strategyId}/execution`, "GET", undefined, 404);
  await call(publicApp, betaOrigin, `/api/strategies/${strategyId}/execution`, "GET", undefined, 404);
  assert.equal((await flagOff.fetch(new Request(`${origin}/api/strategies/${strategyId}`))).status, 200);

  // Independent challenge works before selection without changing the strategy revision.
  const beforeChallengeEvents = complete.events;
  const challenge = await call(owner, origin, `/api/strategies/${strategyId}/execution/challenge`, "POST", {
    revision: complete.revision,
  });
  assert.equal(challenge.independent, true);
  assert.equal(challenge.deterministic, true);
  assert.equal(challenge.sourceCoverage.observed.total, 1);
  assert.equal(challenge.sourceCoverage.observed.fetched, 1);
  assert.equal(challenge.missingBuyerEvidence, true);
  assert.equal(challenge.concepts.length, 3);
  for (const concept of challenge.concepts) {
    assert.ok(concept.buyer);
    assert.ok(concept.pain);
    assert.ok(concept.offer);
    assert.ok(concept.timing);
    assert.deepEqual(concept.sourceRefs, [quickstart]);
    assert.ok(concept.hypothesis);
    assert.equal(concept.controlledVariable, "hook");
    assert.ok(concept.cta);
    assert.ok(concept.primaryMetric);
  }
  const afterChallenge = await call(owner, origin, `/api/strategies/${strategyId}`);
  assert.equal(afterChallenge.revision, complete.revision);
  assert.equal(afterChallenge.approval, null);
  assert.deepEqual(afterChallenge.events.slice(0, beforeChallengeEvents.length), beforeChallengeEvents);
  assert.ok(afterChallenge.events.at(-1).type, "strategy.challenged");

  // Existing selection and approval remain the authority.
  const chosen = complete.artifacts.concepts[1];
  const selected = await call(owner, origin, `/api/strategies/${strategyId}/select`, "POST", {
    revision: complete.revision,
    conceptId: chosen.id,
  });
  const approved = await call(owner, origin, `/api/strategies/${strategyId}/approve`, "POST", {
    revision: selected.revision,
  });
  assert.equal(approved.approval.revision, selected.revision);
  const campaignId = approved.approval.campaignId;
  const anchorRevision = approved.approval.revision;

  // Challenge can be recorded for an approved legacy strategy without rewriting approval/history.
  const approvedEvents = approved.events;
  const approvedChallenge = await call(owner, origin, `/api/strategies/${strategyId}/execution/challenge`, "POST", {
    revision: anchorRevision,
  });
  assert.equal(approvedChallenge.sourceCoverage.observed.fetched, 1);
  const afterApprovedChallenge = await call(owner, origin, `/api/strategies/${strategyId}`);
  assert.deepEqual(afterApprovedChallenge.approval, approved.approval);
  assert.deepEqual(afterApprovedChallenge.events.slice(0, approvedEvents.length), approvedEvents);
  assert.equal(afterApprovedChallenge.events.at(-1).type, "strategy.challenged");

  // Exactly three creative directions, with a bounded reroll and strict custom colors.
  const firstCreative = await call(owner, origin, `/api/strategies/${strategyId}/execution/creative-options`, "POST", {
    revision: anchorRevision,
  }, 201);
  assert.equal(firstCreative.options.length, 3);
  assert.equal(new Set(firstCreative.options.map((option) => option.id)).size, 3);
  assert.equal(new Set(firstCreative.options.map((option) => option.layout)).size, 3);
  assert.equal(new Set(firstCreative.options.map((option) => option.typography.family)).size, 3);
  for (const option of firstCreative.options) {
    assert.equal(option.preview.kind, "template");
    assert.equal(option.preview.label, "Template preview");
    assert.match(option.preview.headline, /Pilot/);
    assert.ok(option.contrast.foregroundOnBackground.ratio >= 4.5);
    assert.ok(option.sourceRefs.includes(quickstart));
    for (const color of Object.values(option.palette)) assert.match(color, /^#[0-9a-f]{6}$/i);
  }

  const custom = { background: "#fff8ed", foreground: "#171310", accent: "#b34000" };
  const creative = await call(owner, origin, `/api/strategies/${strategyId}/execution/creative-options/reroll`, "POST", {
    revision: anchorRevision,
    feedback: "Make the founder route warmer and more direct.",
    colors: custom,
  }, 201);
  assert.notEqual(creative.generationId, firstCreative.generationId);
  assert.equal(creative.parentGenerationId, firstCreative.generationId);
  assert.equal(creative.options.length, 3);
  assert.equal(new Set(creative.options.map((option) => option.id)).size, 3);
  for (const option of firstCreative.options) {
    assert.equal(creative.options.some((entry) => entry.id === option.id), false);
  }
  assert.deepEqual(creative.options[0].palette, custom);
  for (const option of creative.options) {
    assert.ok(option.contrast.foregroundOnBackground.ratio >= 4.5);
  }

  const chosenCreative = creative.options[0];
  const creativeSelection = await call(owner, origin, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: creative.generationId,
    optionId: chosenCreative.id,
    creativeRevision: creative.revision,
  });
  assert.equal(creativeSelection.selected.optionId, chosenCreative.id);
  assert.equal(creativeSelection.selected.creativeRevision, creative.revision);
  assert.equal(creativeSelection.selected.generationId, creative.generationId);
  await call(owner, origin, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: firstCreative.generationId,
    optionId: firstCreative.options[0].id,
    creativeRevision: firstCreative.revision,
  }, 409);
  await call(owner, origin, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: "00000000-0000-4000-8000-000000000000",
    optionId: chosenCreative.id,
    creativeRevision: creative.revision,
  }, 404);

  // Produce a package from the selected creative and the existing campaign variants.
  const produced = await call(owner, origin, `/api/strategies/${strategyId}/execution/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision: creative.revision,
  }, 201);
  const pkg = produced.package;
  assert.equal(pkg.ready, false);
  assert.equal(pkg.review, null);
  assert.equal(pkg.stale, false);
  const artifactByKind = new Map(pkg.artifacts.map((artifact) => [artifact.kind, artifact]));
  assert.equal(artifactByKind.get("article").version, 1);
  assert.ok(artifactByKind.get("article").content.includes(profile.claim));
  assert.equal(artifactByKind.get("graphic").mediaType, "image/svg+xml; charset=utf-8");
  assert.ok(artifactByKind.get("graphic").content.includes("<svg"));
  assert.equal(artifactByKind.get("landing").mediaType, "application/json; charset=utf-8");
  assert.equal(artifactByKind.get("landing").content.action.type, "beta-intake");
  assert.equal(artifactByKind.get("landing").content.action.endpoint, "/api/beta");
  assert.equal(artifactByKind.get("landing").content.action.consentRequired, true);
  const campaign = await call(owner, origin, `/api/campaigns/${campaignId}`);
  const xVariant = campaign.variants.find((variant) => variant.channel === "x" && variant.label === "A");
  const linkedinVariant = campaign.variants.find((variant) => variant.channel === "linkedin" && variant.label === "A");
  const socialX = pkg.artifacts.find((artifact) => artifact.kind === "social-x");
  const socialLinkedIn = pkg.artifacts.find((artifact) => artifact.kind === "social-linkedin");
  assert.equal(socialX.variantId, xVariant.id);
  assert.equal(socialX.revision, xVariant.revision);
  assert.equal(socialX.status, xVariant.status);
  assert.equal(socialLinkedIn.variantId, linkedinVariant.id);
  assert.equal(socialLinkedIn.revision, linkedinVariant.revision);
  assert.equal(pkg.sourceRefs.includes(quickstart), true);
  assert.ok(pkg.tasks.every((task) => task.modelId === null));
  assert.ok(pkg.tasks.every((task) => task.startedAt && task.completedAt));

  // Article edits are scoped to the article and invalidate package review.
  const revisedArticle = "# Founder launch bottleneck\n\nRevised article body for the exact package test.";
  const edited = await call(owner, origin, `/api/strategies/${strategyId}/execution/article`, "POST", {
    revision: anchorRevision,
    packageRevision: pkg.revision,
    content: revisedArticle,
  });
  assert.equal(edited.package.artifacts.find((artifact) => artifact.kind === "article").version, 2);
  assert.equal(edited.package.artifacts.find((artifact) => artifact.kind === "article").content, revisedArticle);
  assert.equal(edited.package.review, null);
  assert.equal(edited.package.ready, false);
  assert.ok(edited.package.history.some((entry) => entry.revision === pkg.revision));

  // Independent owner review can reject and pass, with stale revisions rejected.
  const currentPackage = edited.package;
  await call(owner, origin, `/api/strategies/${strategyId}/execution/review`, "POST", {
    revision: anchorRevision,
    packageRevision: currentPackage.revision,
    decision: "pass",
    reason: "Owner review.",
  }, 409);
  const rejected = await call(owner, origin, `/api/strategies/${strategyId}/execution/review`, "POST", {
    revision: anchorRevision,
    packageRevision: currentPackage.revision,
    decision: "reject",
    reason: "The opening is not specific enough yet.",
  });
  assert.equal(rejected.package.review.decision, "reject");
  assert.equal(rejected.package.ready, false);
  const passed = await call(owner, origin, `/api/strategies/${strategyId}/execution/review`, "POST", {
    revision: anchorRevision,
    packageRevision: currentPackage.revision,
    decision: "pass",
    reason: "Claims, CTA, rights and source lineage are owner-reviewed.",
  });
  assert.equal(passed.package.review.decision, "pass");
  assert.equal(passed.package.ready, true);

  // Exact downloads return stored bytes, hash, media type, rights and source refs.
  const articleArtifact = passed.package.artifacts.find((artifact) => artifact.kind === "article");
  const articleResponse = await owner.fetch(new Request(`${origin}/api/strategies/${strategyId}/execution/artifacts/${articleArtifact.id}/download`));
  assert.equal(articleResponse.status, 200);
  assert.equal(articleResponse.headers.get("content-type"), "application/markdown; charset=utf-8");
  const articleBytes = Buffer.from(await articleResponse.arrayBuffer());
  assert.equal(articleBytes.toString("utf8"), revisedArticle);
  assert.equal(articleResponse.headers.get("x-growthlab-content-hash"), sha256(articleBytes));
  assert.equal(articleResponse.headers.get("x-growthlab-artifact-id"), articleArtifact.id);
  assert.match(articleResponse.headers.get("x-growthlab-rights") ?? "", /owner-owned original/i);
  assert.deepEqual(JSON.parse(articleResponse.headers.get("x-growthlab-source-refs") ?? "[]"), [quickstart]);

  const graphicArtifact = passed.package.artifacts.find((artifact) => artifact.kind === "graphic");
  const graphicResponse = await owner.fetch(new Request(`${origin}/api/strategies/${strategyId}/execution/artifacts/${graphicArtifact.id}/download`));
  const graphic = await graphicResponse.text();
  assert.equal(graphicResponse.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.equal(graphicResponse.headers.get("x-growthlab-content-hash"), sha256(Buffer.from(graphic)));
  assert.match(graphic, /Pilot/);
  assert.doesNotMatch(graphic, /<script|href=["']https?:|<image|xlink:href/i);

  // Handoff is guarded until the exact existing X variant is approved, then is idempotent.
  await call(owner, origin, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: passed.package.revision,
    xVariantId: xVariant.id,
    xRevision: xVariant.revision,
    authorize: true,
  }, 409);
  await call(owner, origin, `/api/variants/${xVariant.id}/approve`, "POST", { revision: xVariant.revision });
  const handoff = await call(owner, origin, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: passed.package.revision,
    xVariantId: xVariant.id,
    xRevision: xVariant.revision,
    authorize: true,
  });
  assert.equal(handoff.delivery, "manual-composer");
  assert.equal(handoff.sent, false);
  assert.equal(handoff.receipt, null);
  const composer = new URL(handoff.composerUrl);
  assert.equal(composer.origin, "https://x.com");
  assert.equal(composer.pathname, "/intent/tweet");
  assert.equal(new URL(handoff.betaUrl).origin, betaOrigin);
  const handoffEvents = (await call(owner, origin, `/api/strategies/${strategyId}`)).events
    .filter((event) => event.type === "launch.handoff");
  assert.equal(handoffEvents.length, 1);
  const repeatedHandoff = await call(owner, origin, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: passed.package.revision,
    xVariantId: xVariant.id,
    xRevision: xVariant.revision,
    authorize: true,
  });
  assert.equal(repeatedHandoff.handoffId, handoff.handoffId);
  assert.equal((await call(owner, origin, `/api/strategies/${strategyId}`)).events
    .filter((event) => event.type === "launch.handoff").length, 1);

  // A material existing social revision change returns the package to review.
  const linkedinEdit = await call(owner, origin, `/api/variants/${linkedinVariant.id}`, "PATCH", {
    revision: linkedinVariant.revision,
    hook: "What is slowing your launch decisions?",
  });
  assert.notEqual(linkedinEdit.revision, linkedinVariant.revision);
  const stale = await call(owner, origin, `/api/strategies/${strategyId}/execution`);
  assert.equal(stale.package.ready, false);
  assert.equal(stale.package.review, null);
  assert.equal(stale.package.state, "review_required");
  assert.ok(stale.package.staleReasons.some((reason) => reason.code === "social_revision_changed"));
  await call(owner, origin, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: passed.package.revision,
    xVariantId: xVariant.id,
    xRevision: xVariant.revision,
    authorize: true,
  }, 409);

  // Existing learning authority is projected without inventing outcomes.
  assert.ok(stale.learning);
  assert.equal(stale.learning.outcomes, null);
  assert.ok(stale.learning.nextTest);

  // Owner-confirmed release metadata is read-only and never accesses the repository.
  const release = await call(owner, origin, `/api/strategies/${strategyId}/execution/release`, "POST", {
    revision: anchorRevision,
    commit: "88809ce",
    releasedAt: "2026-12-17T17:00:00.000Z",
    confirm: true,
  }, 201);
  assert.equal(release.commit, "88809ce");
  assert.equal(release.readOnly, true);
  assert.equal(release.repoAccess, false);

  // The same normalized, cursor-enabled owner event boundary carries execution events safely.
  const eventPage = await call(owner, origin, `/api/strategies/${strategyId}/events?mode=replay&limit=100`);
  assert.equal(eventPage.readOnly, true);
  const executionEvents = eventPage.events.filter((event) => [
    "strategy.challenged", "creative.options_ready", "creative.selected", "task.started", "task.completed",
    "artifact.ready", "artifact.revised", "review.completed", "execution.ready", "launch.handoff", "release.observed",
  ].includes(event.type));
  assert.ok(executionEvents.length >= 12);
  assert.ok(executionEvents.some((event) => event.type === "task.started" && event.payload.role));
  assert.ok(executionEvents.some((event) => event.type === "task.completed" && event.payload.modelId === null));
  const executionEventText = JSON.stringify(executionEvents);
  assert.doesNotMatch(executionEventText, /Revised article body for the exact package test/);
  assert.doesNotMatch(executionEventText, /future-founder@example\.org/);

  // Reads never auto-run or mutate.
  const beforeRead = (await call(owner, origin, `/api/strategies/${strategyId}`)).events.length;
  await call(owner, origin, `/api/strategies/${strategyId}/execution`);
  await call(owner, origin, `/api/strategies/${strategyId}/execution`);
  const afterRead = (await call(owner, origin, `/api/strategies/${strategyId}`)).events.length;
  assert.equal(afterRead, beforeRead);
});
