import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4175";
const betaOrigin = "https://beta.example.org";
const sourceUrl = "https://docs.fireworks.ai/nexus/quickstart";
const sourceExcerpt = "Install Nexus and connect a coding agent to your project.";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const KINDS = ["social-x", "social-linkedin", "social-ig", "graphic", "carousel", "article"];
const WRITING_KINDS = ["social-x", "social-linkedin", "social-ig", "carousel", "article"];
const profile = {
  product: "Pilot",
  audience: "technical founders preparing a first launch",
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};
const voiceExample = "We ship the smallest reviewable version first.";
const reviewReason = "Claims, CTA, rights and exact revision are owner-reviewed.";

async function call(app, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(origin + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin },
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
    last = await call(app, path);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(`Timed out waiting for ${path}: ${JSON.stringify(last?.status)}`);
}

function assertSafeSvg(svg) {
  assert.match(svg, /^<svg\b/);
  assert.doesNotMatch(svg, /<script|href=["']https?:|<image|xlink:href|javascript:/i);
  assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ""), /https?:\/\//i);
  const tags = new Set([...svg.matchAll(/<([a-z][a-z0-9-]*)[\s>]/gi)].map((match) => match[1].toLowerCase()));
  for (const tag of tags) {
    assert.ok(["svg", "title", "desc", "rect", "path", "text"].includes(tag), `unexpected SVG element <${tag}>`);
  }
}

async function setupApprovedStrategy(t, prefix) {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  const dbPath = join(folder, "workspace.sqlite");
  const sourceBody = `<p>${sourceExcerpt}</p>`;
  const fixtures = {
    [sourceUrl]: {
      status: "fetched",
      title: "Nexus quickstart",
      excerpt: sourceExcerpt,
      receipt: {
        url: sourceUrl,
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
    dbPath, origin, betaOrigin, dispatchEnabled: true, executionEnabled: true, campaignEnabled: true, retrieveSource,
  });
  const flagOff = createApp({
    dbPath, origin, betaOrigin, dispatchEnabled: true, executionEnabled: true, campaignEnabled: false, retrieveSource,
  });
  const publicApp = createApp({
    dbPath, origin: betaOrigin, betaOrigin, publicOnly: true, betaIntake: true,
    dispatchEnabled: true, executionEnabled: true, campaignEnabled: true, retrieveSource,
  });
  t.after(async () => {
    publicApp.close();
    flagOff.close();
    owner.close();
    await rm(folder, { recursive: true, force: true });
  });

  await call(owner, "/api/profile", "POST", profile, 201);
  const created = await call(owner, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources: [sourceUrl],
  }, 201);
  const strategyId = created.id;
  const complete = await waitFor(owner, `/api/strategies/${strategyId}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
  const chosen = complete.artifacts.concepts[0];
  const selected = await call(owner, `/api/strategies/${strategyId}/select`, "POST", {
    revision: complete.revision,
    conceptId: chosen.id,
  });
  const approved = await call(owner, `/api/strategies/${strategyId}/approve`, "POST", {
    revision: selected.revision,
  });
  const anchorRevision = approved.approval.revision;
  const campaignId = approved.approval.campaignId;
  const creative = await call(owner, `/api/strategies/${strategyId}/execution/creative-options`, "POST", {
    revision: anchorRevision,
  }, 201);
  const option = creative.options[0];
  await call(owner, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: creative.generationId,
    optionId: option.id,
    creativeRevision: creative.revision,
  });
  return {
    owner, flagOff, publicApp, dbPath, strategyId, anchorRevision, campaignId, chosen,
    creative, creativeRevision: creative.revision, option,
  };
}

test("campaign board is flag-gated, owner-only and absent from public listeners", async (t) => {
  const fx = await setupApprovedStrategy(t, "growthlab-campaign-flags-");
  const { owner, flagOff, publicApp, dbPath, strategyId } = fx;
  assert.throws(
    () => createApp({
      dbPath,
      origin,
      dispatchEnabled: true,
      executionEnabled: false,
      campaignEnabled: true,
    }),
    /GROWTHLAB_CAMPAIGN_ENABLED requires GROWTHLAB_EXECUTION_ENABLED/,
  );

  // Flag off: every new route and projection asset is absent.
  await call(flagOff, `/api/strategies/${strategyId}/campaign-board`, "GET", undefined, 404);
  await call(flagOff, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", { guidance: "direct" }, 404);
  for (const path of ["/campaign", "/campaign.js", "/campaign.css"]) {
    const response = await flagOff.fetch(new Request(origin + path));
    assert.equal(response.status, 404, `flag-off ${path}`);
  }

  // Public-only listener: closed even when the flag is on.
  await call(publicApp, `/api/strategies/${strategyId}/campaign-board`, "GET", undefined, 404);
  for (const path of ["/campaign", "/campaign.js", "/campaign.css"]) {
    const response = await publicApp.fetch(new Request(betaOrigin + path));
    assert.equal(response.status, 404, `public ${path}`);
  }

  // Owner-only: cross-site API access is refused and the private projection loads.
  const crossSite = await owner.fetch(new Request(`${origin}/api/strategies/${strategyId}/campaign-board`, {
    headers: { "sec-fetch-site": "cross-site" },
  }));
  assert.equal(crossSite.status, 403);
  const board = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  assert.equal(board.runId, strategyId);
  assert.equal(board.strategyId, strategyId);
  assert.deepEqual(board.assets, []);
  assert.deepEqual(board.missingKinds, KINDS);
  assert.equal(board.voice, null);
  assert.equal(board.approval, null);
  assert.equal(board.ready, false);
  assert.equal(board.allPassed, false);
  assert.equal(board.packageRevision, null);

  // Existing routes are unchanged when the campaign flag is off.
  assert.equal((await call(flagOff, `/api/strategies/${strategyId}`)).id, strategyId);
  assert.equal((await call(flagOff, `/api/strategies/${strategyId}/execution`)).enabled, true);
});

test("campaign board produces real IG and carousel assets, downloads exact bytes, reviews, edits, invalidates and approves", async (t) => {
  const fx = await setupApprovedStrategy(t, "growthlab-campaign-e2e-");
  const { owner, flagOff, strategyId, anchorRevision, campaignId, creativeRevision } = fx;

  // Historic v4 promotion: an existing execution package is NOT promoted until explicit board produce.
  const execProduced = await call(owner, `/api/strategies/${strategyId}/execution/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision,
  }, 201);
  const execByKind = new Map(execProduced.package.artifacts.map((artifact) => [artifact.kind, artifact]));
  assert.ok(execByKind.has("article") && execByKind.has("graphic") && execByKind.has("social-x"));
  const beforeProduce = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  assert.deepEqual(beforeProduce.assets, []);
  assert.equal(beforeProduce.packageRevision, null);
  assert.equal(beforeProduce.ready, false);

  // Persistent authorized limited-context voice profile with versioning and stale-input guards.
  await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", {
    guidance: "direct, practical, curious",
    example: voiceExample,
    authorized: false,
  }, 422);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", { example: voiceExample }, 422);
  const voiced = await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", {
    guidance: "direct, practical, curious",
    example: voiceExample,
    authorized: true,
  });
  assert.equal(voiced.voice.version, 1);
  assert.equal(voiced.voice.authorized, true);
  assert.equal(voiced.voice.limitedContext, true);
  assert.equal(voiced.voice.exampleProvided, true);
  assert.equal(voiced.voice.guidance, "direct, practical, curious");
  assert.equal(voiced.voice.example, voiceExample);
  assert.match(voiced.voice.revision, /^[a-f0-9]{64}$/);
  const voice1 = voiced.voice.revision;
  const voiceAgain = await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", {
    guidance: "direct, practical, curious",
    example: voiceExample,
    authorized: true,
  });
  assert.equal(voiceAgain.voice.revision, voice1);
  assert.equal(voiceAgain.voice.version, 1);
  let events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  assert.equal(events.filter((event) => event.type === "campaign.voice_recorded").length, 1);
  assert.equal(JSON.stringify(events).includes(voiceExample), false, "voice example must not enter the event ledger");

  // Explicit produce is bound to the exact strategy anchor and selected creative revision.
  await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: "00000000-0000-4000-8000-000000000000",
    creativeRevision,
  }, 409);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision: "stale-creative-revision",
  }, 409);
  const produced = await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision,
  }, 201);
  assert.equal(produced.runId, strategyId);
  assert.deepEqual(produced.assets.map((asset) => asset.kind), KINDS);
  assert.equal(produced.ready, false);
  assert.equal(produced.allPassed, false);
  assert.deepEqual(produced.missingKinds, []);
  assert.equal(produced.approval, null);
  assert.match(produced.packageRevision, /^[a-f0-9]{64}$/);
  assert.equal(produced.package.version, 1);
  const packageRevision1 = produced.packageRevision;
  const firstAssets = new Map(produced.assets.map((asset) => [asset.kind, asset]));
  for (const asset of produced.assets) {
    assert.match(asset.revision, /^[a-f0-9]{64}$/);
    assert.match(asset.contentHash, /^[a-f0-9]{64}$/);
    assert.equal(asset.review, null);
    assert.equal(asset.reviewStatus, "pending");
    assert.equal(asset.stale, false);
    assert.equal(asset.downloadUrl, `/api/strategies/${strategyId}/campaign-board/artifacts/${asset.id}/download`);
  }

  // Reuse exact existing execution artifacts for X, LinkedIn, blog and the original graphic.
  for (const kind of ["social-x", "social-linkedin", "graphic", "article"]) {
    assert.equal(firstAssets.get(kind).id, execByKind.get(kind).id, `${kind} should reuse the execution artifact id`);
    assert.equal(firstAssets.get(kind).contentHash, execByKind.get(kind).contentHash, `${kind} should reuse exact content`);
  }
  const campaign = await call(owner, `/api/campaigns/${campaignId}`);
  const xVariant = campaign.variants.find((variant) => variant.channel === "x" && variant.label === "A");
  const linkedinVariant = campaign.variants.find((variant) => variant.channel === "linkedin" && variant.label === "A");
  assert.equal(firstAssets.get("social-x").variantId, xVariant.id);
  assert.equal(firstAssets.get("social-x").variantRevision, xVariant.revision);
  assert.equal(firstAssets.get("social-linkedin").variantId, linkedinVariant.id);
  assert.equal(firstAssets.get("social-linkedin").variantRevision, linkedinVariant.revision);
  assert.equal(firstAssets.get("social-x").lineage.voiceRevision, voice1);

  // Real safe Instagram caption plus the shared original graphic.
  const ig = firstAssets.get("social-ig");
  assert.equal(typeof ig.content.caption, "string");
  assert.ok(ig.content.caption.length > 20);
  assert.ok(ig.content.caption.includes("Request beta access."));
  assert.doesNotMatch(ig.content.caption, /<script|javascript:|on[a-z]+\s*=/i);
  assert.equal(ig.contentHash, sha256(Buffer.from(JSON.stringify(ig.content), "utf8")));

  // Real versioned carousel: 4–6 actual SVG slides with caption and exact per-slide hashes.
  const carousel = firstAssets.get("carousel");
  assert.equal(typeof carousel.content.caption, "string");
  assert.ok(carousel.content.caption.length > 20);
  assert.ok(Array.isArray(carousel.content.slides));
  assert.ok(carousel.content.slides.length >= 4 && carousel.content.slides.length <= 6);
  assert.equal(new Set(carousel.content.slides.map((slide) => slide.contentHash)).size, carousel.content.slides.length);
  for (const [index, slide] of carousel.content.slides.entries()) {
    assert.equal(typeof slide.id, "string");
    assert.ok(slide.title.length > 0);
    assertSafeSvg(slide.svg);
    assert.equal(slide.contentHash, sha256(Buffer.from(slide.svg, "utf8")));
    assert.equal(carousel.slideDownloads[index].ordinal, index + 1);
    assert.equal(carousel.slideDownloads[index].contentHash, slide.contentHash);
    assert.equal(
      carousel.slideDownloads[index].downloadUrl,
      `/api/strategies/${strategyId}/campaign-board/artifacts/${carousel.id}/slides/${index + 1}/download`,
    );
  }
  const carouselText = carousel.content.slides.map((slide) => slide.svg).join(" ");
  assert.ok(carouselText.includes("Pilot"));
  assert.ok(carouselText.includes("Request beta access."));
  assert.equal(carousel.contentHash, sha256(Buffer.from(JSON.stringify(carousel.content), "utf8")));

  // Real local task receipts and artifact events, with no private content in the ledger.
  events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  const productionStarted = events.filter((event) => event.type === "task.started" && event.stage === "production");
  const productionCompleted = events.filter((event) => event.type === "task.completed" && event.stage === "production");
  assert.equal(productionStarted.length, 2);
  assert.equal(productionCompleted.length, 2);
  for (const task of productionCompleted) {
    assert.equal(task.modelId, null);
    assert.equal(task.modelFamily, null);
    assert.equal(task.provider, "local-deterministic");
    assert.equal(task.harness, "node-native");
    assert.equal(task.spend, null);
    assert.ok(Date.parse(task.startedAt) <= Date.parse(task.completedAt));
    assert.equal(task.outputRefs.length, 1);
    assert.match(task.outputRefs[0], /^artifact:/);
  }
  assert.ok(events.some((event) => event.type === "artifact.ready" && event.artifactId === ig.id && event.contentHash === ig.contentHash));
  assert.ok(events.some((event) => event.type === "artifact.ready" && event.artifactId === carousel.id && event.contentHash === carousel.contentHash));
  assert.ok(events.some((event) => event.type === "campaign.produced" && event.packageRevision === packageRevision1));
  const ledger = JSON.stringify(events);
  assert.equal(ledger.includes(ig.content.caption), false, "caption must not enter the event ledger");
  assert.equal(ledger.includes(carousel.content.slides[0].svg), false, "slide SVG must not enter the event ledger");
  assert.equal(ledger.includes(voiceExample), false, "voice example must not enter the event ledger");
  assert.equal(ledger.includes("A private launch workspace for founders"), false, "offer text must not enter the event ledger");

  // Idempotent re-produce: same exact package revision, no duplicate work or events.
  const produceEvents = events.filter((event) => event.type === "campaign.produced").length;
  const reprod = await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision,
  }, 201);
  assert.equal(reprod.packageRevision, packageRevision1);
  assert.equal(reprod.package.version, 1);
  events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  assert.equal(events.filter((event) => event.type === "campaign.produced").length, produceEvents);

  // Exact image bytes and content hashes for current artifacts and carousel slides.
  const graphic = firstAssets.get("graphic");
  const graphicResponse = await owner.fetch(new Request(origin + graphic.downloadUrl));
  assert.equal(graphicResponse.status, 200);
  assert.equal(graphicResponse.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.equal(graphicResponse.headers.get("x-growthlab-artifact-id"), graphic.id);
  assert.equal(graphicResponse.headers.get("x-growthlab-content-hash"), graphic.contentHash);
  assert.equal(graphicResponse.headers.get("x-growthlab-revision"), graphic.revision);
  const graphicBytes = Buffer.from(await graphicResponse.arrayBuffer());
  assert.equal(sha256(graphicBytes), graphic.contentHash);
  assert.equal(graphicBytes.toString("utf8"), graphic.content);
  assertSafeSvg(graphicBytes.toString("utf8"));

  const carouselResponse = await owner.fetch(new Request(origin + carousel.downloadUrl));
  assert.equal(carouselResponse.status, 200);
  assert.equal(carouselResponse.headers.get("content-type"), "application/json; charset=utf-8");
  const carouselBytes = Buffer.from(await carouselResponse.arrayBuffer());
  assert.equal(sha256(carouselBytes), carousel.contentHash);
  assert.deepEqual(JSON.parse(carouselBytes.toString("utf8")), carousel.content);

  for (const ordinal of [1, carousel.content.slides.length]) {
    const slide = carousel.content.slides[ordinal - 1];
    const slideResponse = await owner.fetch(new Request(origin + carousel.slideDownloads[ordinal - 1].downloadUrl));
    assert.equal(slideResponse.status, 200);
    assert.equal(slideResponse.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.equal(slideResponse.headers.get("x-growthlab-artifact-id"), carousel.id);
    assert.equal(slideResponse.headers.get("x-growthlab-slide-id"), slide.id);
    assert.equal(slideResponse.headers.get("x-growthlab-slide-ordinal"), String(ordinal));
    assert.equal(slideResponse.headers.get("x-growthlab-content-hash"), slide.contentHash);
    const slideBytes = Buffer.from(await slideResponse.arrayBuffer());
    assert.equal(sha256(slideBytes), slide.contentHash);
    assert.equal(slideBytes.toString("utf8"), slide.svg);
  }
  await call(owner, `/api/strategies/${strategyId}/campaign-board/artifacts/${carousel.id}/slides/${carousel.content.slides.length + 1}/download`, "GET", undefined, 404);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/artifacts/${carousel.id}/slides/0/download`, "GET", undefined, 404);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/artifacts/${graphic.id}/slides/1/download`, "GET", undefined, 404);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/artifacts/00000000-0000-4000-8000-000000000000/download`, "GET", undefined, 404);

  // Existing v4 download remains authoritative for execution artifacts.
  const execGraphicResponse = await owner.fetch(new Request(`${origin}/api/strategies/${strategyId}/execution/artifacts/${execByKind.get("graphic").id}/download`));
  assert.equal(execGraphicResponse.status, 200);
  assert.equal(sha256(Buffer.from(await execGraphicResponse.arrayBuffer())), execByKind.get("graphic").contentHash);

  // Per-asset exact review guards and reject/edit loop.
  await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: packageRevision1,
    confirm: true,
  }, 409);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: "stale-package-revision",
    artifactId: firstAssets.get("social-x").id,
    contentHash: firstAssets.get("social-x").contentHash,
    decision: "pass",
    reason: reviewReason,
  }, 409);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: packageRevision1,
    artifactId: firstAssets.get("social-x").id,
    contentHash: "stale-content-hash",
    decision: "pass",
    reason: reviewReason,
  }, 409);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: packageRevision1,
    artifactId: "00000000-0000-4000-8000-000000000000",
    contentHash: firstAssets.get("social-x").contentHash,
    decision: "pass",
    reason: reviewReason,
  }, 404);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: packageRevision1,
    artifactId: firstAssets.get("social-x").id,
    contentHash: firstAssets.get("social-x").contentHash,
    decision: "maybe",
    reason: reviewReason,
  }, 422);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: packageRevision1,
    artifactId: firstAssets.get("social-x").id,
    contentHash: firstAssets.get("social-x").contentHash,
    decision: "pass",
    reason: "ok",
  }, 409);
  const passedX = await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: packageRevision1,
    artifactId: firstAssets.get("social-x").id,
    contentHash: firstAssets.get("social-x").contentHash,
    decision: "pass",
    reason: reviewReason,
  });
  const reviewedX = passedX.assets.find((asset) => asset.kind === "social-x");
  assert.equal(reviewedX.reviewStatus, "passed");
  assert.equal(reviewedX.review.decision, "pass");
  assert.equal(reviewedX.review.contentHash, reviewedX.contentHash);
  assert.equal(reviewedX.review.revision, reviewedX.revision);
  events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  assert.ok(events.some((event) => event.type === "campaign.artifact_reviewed" && event.artifactId === reviewedX.id && event.decision === "pass"));
  assert.equal(JSON.stringify(events).includes(reviewReason), false, "review reason text must not enter the event ledger");

  const rejectedCarousel = await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: packageRevision1,
    artifactId: carousel.id,
    contentHash: carousel.contentHash,
    decision: "reject",
    reason: "The caption needs a clearer next step before approval.",
  });
  assert.equal(rejectedCarousel.assets.find((asset) => asset.kind === "carousel").reviewStatus, "rejected");
  assert.equal(rejectedCarousel.approval, null);

  // Board edit creates a new exact version, keeps unaffected reviews and archives the old version.
  const revisedCaption = "Updated carousel caption for the exact review loop.";
  const editedCarousel = await call(owner, `/api/strategies/${strategyId}/campaign-board/edit`, "POST", {
    packageRevision: packageRevision1,
    artifactId: carousel.id,
    contentHash: carousel.contentHash,
    content: revisedCaption,
  });
  const carouselV2 = editedCarousel.assets.find((asset) => asset.kind === "carousel");
  assert.notEqual(carouselV2.id, carousel.id);
  assert.equal(carouselV2.version, 2);
  assert.equal(carouselV2.content.caption, revisedCaption);
  assert.deepEqual(
    carouselV2.content.slides.map((slide) => slide.contentHash),
    carousel.content.slides.map((slide) => slide.contentHash),
  );
  assert.equal(carouselV2.review, null);
  assert.equal(carouselV2.reviewStatus, "pending");
  assert.equal(editedCarousel.assets.find((asset) => asset.kind === "social-x").reviewStatus, "passed");
  assert.equal(editedCarousel.assets.find((asset) => asset.kind === "social-x").review.reason, reviewReason);
  assert.notEqual(editedCarousel.packageRevision, packageRevision1);
  assert.equal(editedCarousel.package.version, 2);
  assert.ok(editedCarousel.archive.packages >= 1);
  assert.ok(editedCarousel.archive.artifacts.some((artifact) => artifact.id === carousel.id && artifact.contentHash === carousel.contentHash));
  events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  assert.ok(events.some((event) => event.type === "artifact.revised" && event.artifactId === carouselV2.id && event.contentHash === carouselV2.contentHash));
  assert.equal(JSON.stringify(events).includes(revisedCaption), false, "edited caption must not enter the event ledger");

  // Approve is blocked while an asset is pending, then requires exact confirmation.
  const packageRevision2 = editedCarousel.packageRevision;
  await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: packageRevision2,
    confirm: true,
  }, 409);
  const passedCarousel = await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: packageRevision2,
    artifactId: carouselV2.id,
    contentHash: carouselV2.contentHash,
    decision: "pass",
    reason: reviewReason,
  });
  assert.equal(passedCarousel.allPassed, false);
  assert.equal(passedCarousel.ready, false);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: packageRevision2,
    confirm: false,
  }, 422);
  await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: packageRevision1,
    confirm: true,
  }, 409);

  // Pass the remaining four assets at their exact current revisions.
  const currentByKind = new Map(passedCarousel.assets.map((asset) => [asset.kind, asset]));
  for (const kind of ["social-linkedin", "social-ig", "graphic", "article"]) {
    const asset = currentByKind.get(kind);
    if (asset.reviewStatus === "passed") continue;
    await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
      packageRevision: packageRevision2,
      artifactId: asset.id,
      contentHash: asset.contentHash,
      decision: "pass",
      reason: reviewReason,
    });
  }
  const allPassedBoard = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  assert.equal(allPassedBoard.allPassed, true);
  assert.equal(allPassedBoard.ready, false);
  const approved = await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: packageRevision2,
    confirm: true,
  });
  assert.equal(approved.ready, true);
  assert.ok(approved.approval);
  assert.equal(approved.approval.packageRevision, packageRevision2);
  assert.equal(approved.approval.confirmedBy, "owner");
  assert.equal(approved.approval.publicationAuthorized, false);
  assert.equal(approved.approval.artifacts.length, 6);
  for (const kind of KINDS) {
    const asset = approved.assets.find((entry) => entry.kind === kind);
    const ref = approved.approval.artifacts.find((entry) => entry.kind === kind);
    assert.ok(ref, `approval manifest should include ${kind}`);
    assert.equal(ref.id, asset.id);
    assert.equal(ref.revision, asset.revision);
    assert.equal(ref.contentHash, asset.contentHash);
  }
  const approvalId = approved.approval.id;
  const repeatedApprove = await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: packageRevision2,
    confirm: true,
  });
  assert.equal(repeatedApprove.approval.id, approvalId);
  events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  assert.equal(events.filter((event) => event.type === "campaign.approved").length, 1);

  // Editing any asset invalidates that asset and the final manifest, keeping other reviews.
  const igBeforeEdit = approved.assets.find((asset) => asset.kind === "social-ig");
  const igEdit = await call(owner, `/api/strategies/${strategyId}/campaign-board/edit`, "POST", {
    packageRevision: packageRevision2,
    artifactId: igBeforeEdit.id,
    contentHash: igBeforeEdit.contentHash,
    content: "A tighter Instagram caption for the exact review desk.",
  });
  const igV2 = igEdit.assets.find((asset) => asset.kind === "social-ig");
  assert.notEqual(igV2.id, igBeforeEdit.id);
  assert.equal(igV2.content.caption, "A tighter Instagram caption for the exact review desk.");
  assert.equal(igV2.reviewStatus, "pending");
  assert.equal(igEdit.approval, null);
  assert.equal(igEdit.ready, false);
  assert.ok(igEdit.approvalHistory.some((manifest) => manifest.id === approvalId));
  for (const kind of ["social-x", "social-linkedin", "graphic", "carousel", "article"]) {
    assert.equal(igEdit.assets.find((asset) => asset.kind === kind).reviewStatus, "passed", `${kind} review should survive`);
  }
  events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  assert.ok(events.some((event) => event.type === "execution.stale" && event.code === "artifact_edited" && event.artifactId === igV2.id));

  // Reuse existing X/LinkedIn draft edit authority instead of duplicating drafts.
  const xBeforeEdit = igEdit.assets.find((asset) => asset.kind === "social-x");
  const newHook = "A sharper founder opening for the exact draft";
  const xEdit = await call(owner, `/api/strategies/${strategyId}/campaign-board/edit`, "POST", {
    packageRevision: igEdit.packageRevision,
    artifactId: xBeforeEdit.id,
    contentHash: xBeforeEdit.contentHash,
    content: newHook,
  });
  const xV2 = xEdit.assets.find((asset) => asset.kind === "social-x");
  assert.notEqual(xV2.id, xBeforeEdit.id);
  assert.equal(xV2.content.hook, newHook);
  const campaignAfterXEdit = await call(owner, `/api/campaigns/${campaignId}`);
  assert.equal(campaignAfterXEdit.variants.length, campaign.variants.length, "no duplicate draft should be created");
  const liveX = campaignAfterXEdit.variants.find((variant) => variant.id === xVariant.id);
  assert.equal(liveX.hook, newHook);
  assert.notEqual(liveX.revision, xVariant.revision);
  assert.equal(xV2.variantRevision, liveX.revision);
  assert.ok(campaignAfterXEdit.approvals.some((event) => event.action === "edit" && event.variantId === xVariant.id));
  assert.equal(xEdit.assets.find((asset) => asset.kind === "social-linkedin").reviewStatus, "passed");
  assert.equal(xEdit.approval, null);

  // A change through the existing variant route is detected as stale and re-produced without losing unaffected reviews.
  const newLinkedinHook = "A clearer LinkedIn opening for the exact draft";
  await call(owner, `/api/variants/${linkedinVariant.id}`, "PATCH", {
    revision: linkedinVariant.revision,
    hook: newLinkedinHook,
  });
  const afterVariantPatch = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  const staleLinkedin = afterVariantPatch.assets.find((asset) => asset.kind === "social-linkedin");
  assert.equal(staleLinkedin.stale, true);
  assert.equal(staleLinkedin.reviewStatus, "stale");
  assert.ok(staleLinkedin.staleReasons.some((reason) => reason.code === "social_revision_changed"));
  await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
    packageRevision: afterVariantPatch.packageRevision,
    artifactId: staleLinkedin.id,
    contentHash: staleLinkedin.contentHash,
    decision: "pass",
    reason: reviewReason,
  }, 409);
  const reprodAfterVariant = await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision,
  }, 201);
  const freshLinkedin = reprodAfterVariant.assets.find((asset) => asset.kind === "social-linkedin");
  assert.equal(freshLinkedin.stale, false);
  assert.equal(freshLinkedin.content.hook, newLinkedinHook);
  assert.equal(freshLinkedin.reviewStatus, "pending");
  for (const kind of ["article", "graphic", "carousel"]) {
    assert.equal(
      reprodAfterVariant.assets.find((asset) => asset.kind === kind).id,
      afterVariantPatch.assets.find((asset) => asset.kind === kind).id,
      `${kind} should be reused`,
    );
    assert.equal(reprodAfterVariant.assets.find((asset) => asset.kind === kind).reviewStatus, "passed", `${kind} review should survive`);
  }

  // Pass the pending assets, approve, then change voice: writing reviews invalidate, graphic review survives.
  const currentBoard = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  for (const kind of KINDS) {
    const asset = currentBoard.assets.find((entry) => entry.kind === kind);
    if (asset.reviewStatus === "passed") continue;
    await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
      packageRevision: currentBoard.packageRevision,
      artifactId: asset.id,
      contentHash: asset.contentHash,
      decision: "pass",
      reason: reviewReason,
    });
  }
  const approvedBeforeVoice = await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: currentBoard.packageRevision,
    confirm: true,
  });
  assert.equal(approvedBeforeVoice.ready, true);
  const voice2 = await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", {
    guidance: "warm, friendly, conversational",
    example: "Here is the short version we would actually say out loud.",
    authorized: true,
  });
  assert.equal(voice2.voice.version, 2);
  assert.notEqual(voice2.voice.revision, voice1);
  assert.equal(voice2.voice.history.length, 1);
  assert.equal(voice2.voice.history[0].revision, voice1);
  assert.equal(voice2.approval, null);
  assert.equal(voice2.ready, false);
  for (const kind of WRITING_KINDS) {
    const asset = voice2.assets.find((entry) => entry.kind === kind);
    assert.equal(asset.stale, true, `${kind} should be stale after a voice revision`);
    assert.equal(asset.reviewStatus, "stale");
    assert.ok(asset.staleReasons.some((reason) => reason.code === "voice_changed"));
  }
  const graphicAfterVoice = voice2.assets.find((asset) => asset.kind === "graphic");
  assert.equal(graphicAfterVoice.stale, false);
  assert.equal(graphicAfterVoice.reviewStatus, "passed");
  const graphicReviewId = graphicAfterVoice.review.id;
  events = (await call(owner, `/api/strategies/${strategyId}`)).events;
  assert.equal(JSON.stringify(events).includes("warm, friendly, conversational"), false);
  assert.equal(JSON.stringify(events).includes("Here is the short version we would actually say out loud."), false);

  // Re-produce after a voice revision rebuilds writing assets and keeps the unaffected graphic.
  const reprodAfterVoice = await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision,
  }, 201);
  assert.equal(reprodAfterVoice.assets.find((asset) => asset.kind === "graphic").id, graphicAfterVoice.id);
  assert.equal(reprodAfterVoice.assets.find((asset) => asset.kind === "graphic").review.id, graphicReviewId);
  assert.equal(reprodAfterVoice.assets.find((asset) => asset.kind === "graphic").reviewStatus, "passed");
  for (const kind of WRITING_KINDS) {
    const asset = reprodAfterVoice.assets.find((entry) => entry.kind === kind);
    assert.equal(asset.stale, false);
    assert.equal(asset.lineage.voiceRevision, voice2.voice.revision);
    assert.equal(asset.reviewStatus, "pending");
  }

  // Pass the rewritten writing assets and approve before the style revision.
  for (const kind of WRITING_KINDS) {
    const asset = reprodAfterVoice.assets.find((entry) => entry.kind === kind);
    await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
      packageRevision: reprodAfterVoice.packageRevision,
      artifactId: asset.id,
      contentHash: asset.contentHash,
      decision: "pass",
      reason: reviewReason,
    });
  }
  const boardBeforeStyle = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  const writingBeforeStyle = new Map(boardBeforeStyle.assets
    .filter((asset) => ["article", "social-x", "social-linkedin", "social-ig"].includes(asset.kind))
    .map((asset) => [asset.kind, asset]));
  const approvedBeforeStyle = await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: boardBeforeStyle.packageRevision,
    confirm: true,
  });
  assert.equal(approvedBeforeStyle.ready, true);

  // A creative/style revision invalidates dependent visuals only and rebuilds them on produce.
  const reroll = await call(owner, `/api/strategies/${strategyId}/execution/creative-options/reroll`, "POST", {
    revision: anchorRevision,
    feedback: "Try a calmer palette for the exact style revision.",
    preset: "signal",
  }, 201);
  const newOption = reroll.options[0];
  await call(owner, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: reroll.generationId,
    optionId: newOption.id,
    creativeRevision: reroll.revision,
  });
  const boardAfterStyle = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  assert.equal(boardAfterStyle.approval, null);
  for (const kind of ["graphic", "carousel"]) {
    const asset = boardAfterStyle.assets.find((entry) => entry.kind === kind);
    assert.equal(asset.stale, true, `${kind} should be stale after a style revision`);
    assert.equal(asset.reviewStatus, "stale");
    assert.ok(asset.staleReasons.some((reason) => reason.code === "creative_changed"));
  }
  for (const kind of ["article", "social-x", "social-linkedin", "social-ig"]) {
    const asset = boardAfterStyle.assets.find((entry) => entry.kind === kind);
    assert.equal(asset.stale, false, `${kind} should not be stale after a style revision`);
    assert.equal(asset.reviewStatus, "passed", `${kind} review should survive a style revision`);
    assert.equal(asset.id, writingBeforeStyle.get(kind).id);
  }
  const reprodAfterStyle = await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision: reroll.revision,
  }, 201);
  for (const kind of ["graphic", "carousel"]) {
    const asset = reprodAfterStyle.assets.find((entry) => entry.kind === kind);
    assert.equal(asset.stale, false);
    assert.equal(asset.reviewStatus, "pending");
    assert.notEqual(asset.id, boardAfterStyle.assets.find((entry) => entry.kind === kind).id);
  }
  const newGraphic = reprodAfterStyle.assets.find((asset) => asset.kind === "graphic");
  assert.notEqual(newGraphic.contentHash, graphicAfterVoice.contentHash);
  for (const kind of ["article", "social-x", "social-linkedin", "social-ig"]) {
    assert.equal(reprodAfterStyle.assets.find((entry) => entry.kind === kind).id, writingBeforeStyle.get(kind).id, `${kind} should be reused`);
    assert.equal(reprodAfterStyle.assets.find((entry) => entry.kind === kind).reviewStatus, "passed");
  }
  const finalBoard = await call(owner, `/api/strategies/${strategyId}/campaign-board`);
  for (const kind of ["graphic", "carousel"]) {
    const asset = finalBoard.assets.find((entry) => entry.kind === kind);
    await call(owner, `/api/strategies/${strategyId}/campaign-board/review`, "POST", {
      packageRevision: finalBoard.packageRevision,
      artifactId: asset.id,
      contentHash: asset.contentHash,
      decision: "pass",
      reason: reviewReason,
    });
  }
  const finalApproval = await call(owner, `/api/strategies/${strategyId}/campaign-board/approve`, "POST", {
    packageRevision: finalBoard.packageRevision,
    confirm: true,
  });
  assert.equal(finalApproval.ready, true);
  assert.equal(finalApproval.approval.artifacts.length, 6);

  // Approval never publishes or sends; no export or handoff was created by the board.
  const finalCampaign = await call(owner, `/api/campaigns/${campaignId}`);
  assert.equal(finalCampaign.approvals.some((event) => event.action === "approve"), false);
  assert.equal((await call(owner, `/api/strategies/${strategyId}/execution`)).handoff, null);
  await call(flagOff, `/api/strategies/${strategyId}/campaign-board`, "GET", undefined, 404);
  assert.equal((await call(flagOff, `/api/strategies/${strategyId}`)).id, strategyId);
});
