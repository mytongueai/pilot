import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4173";
const publicOrigin = "https://beta.example.org";

const digest = (value) => createHash("sha256").update(value).digest("hex");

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

test("Growth Factory runs nine stages, retrieves only allowed public sources, creates a linked campaign, and records stable approvals without inventing revenue", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-factory-"));
  const dbPath = join(folder, "workspace.sqlite");
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  const calls = [];
  const quickstartHtml = "<html><head><title>Nexus quickstart</title></head><body><p>Install Nexus and connect a coding agent to your project.</p></body></html>";
  const fixtures = {
    "https://docs.fireworks.ai/nexus/quickstart": {
      status: "fetched",
      title: "Nexus quickstart",
      excerpt: "Install Nexus and connect a coding agent to your project.",
      receipt: {
        url: "https://docs.fireworks.ai/nexus/quickstart",
        fetchedAt: "2026-12-16T20:00:00.000Z",
        httpStatus: 200,
        contentType: "text/html; charset=utf-8",
        bytes: Buffer.byteLength(quickstartHtml),
        contentHash: digest(quickstartHtml),
      },
    },
    "https://ultra-fast-buildathon.fireworks.ai/rules": {
      status: "blocked",
      reason: "Synthetic fixture: the source request timed out.",
    },
  };
  const retrieveSource = async (url, options) => {
    calls.push({ url, options: { ...options, signal: options?.signal ? "present" : "absent" } });
    if (url === "https://docs.fireworks.ai/nexus/quickstart") await gate;
    return fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in the synthetic fixture." };
  };
  const owner = createApp({ dbPath, origin, retrieveSource });
  t.after(async () => {
    releaseGate?.();
    owner.close();
    await rm(folder, { recursive: true });
  });

  await call(owner, origin, "/api/profile", "POST", profile, 201);

  const sources = [
    "https://docs.fireworks.ai/nexus/quickstart",
    "https://ultra-fast-buildathon.fireworks.ai/rules",
    "https://unlisted.example.net/research",
  ];
  const created = await call(owner, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources,
  }, 201);

  assert.equal(created.status, "running");
  assert.equal(created.usable, false);
  assert.equal(created.timestamps.strategyApprovedAt, null);
  assert.equal(created.timestamps.firstDraftApprovedAt, null);
  const id = created.id;

  const running = await call(owner, origin, `/api/strategies/${id}`);
  assert.equal(running.status, "running");
  assert.equal(running.usable, false);
  assert.equal(running.timestamps.startedAt, created.timestamps.startedAt);
  assert.ok(running.events.some((event) => event.type === "strategy.created"));
  assert.equal(running.stages.find((stage) => stage.key === "source-support").state, "running");
  assert.ok(running.stages.filter((stage) => stage.state === "complete").length >= 2);
  assert.equal(calls.some((entry) => entry.url.includes("unlisted")), false);

  releaseGate();
  const complete = await waitFor(owner, `/api/strategies/${id}`, (strategy) => strategy.status !== "running");

  assert.equal(complete.status, "partial");
  assert.equal(complete.usable, true);
  assert.equal(complete.tentative, true);
  assert.deepEqual(complete.stages.map((stage) => stage.key), [
    "product-intelligence",
    "customer-pain",
    "source-support",
    "competitive-positioning",
    "offer-conversion",
    "campaign-concepts",
    "founder-voice",
    "approval-queue",
    "measurement-plan",
  ]);
  assert.equal(complete.stages.find((stage) => stage.key === "source-support").state, "partial");
  for (const stage of complete.stages.filter((entry) => entry.key !== "source-support")) {
    assert.equal(stage.state, "complete", stage.key);
  }
  assert.ok(complete.stages.every((stage) => !["running", "pending"].includes(stage.state)));
  assert.equal(complete.sources.total, 3);
  assert.equal(complete.sources.fetched, 1);
  assert.equal(complete.sources.skipped, 1);
  assert.equal(complete.sources.blocked, 1);

  const fetched = complete.sources.items.find((item) => item.status === "fetched");
  assert.equal(fetched.url, "https://docs.fireworks.ai/nexus/quickstart");
  assert.equal(fetched.title, "Nexus quickstart");
  assert.match(fetched.excerpt, /Install Nexus/);
  assert.equal(fetched.untrusted, true);
  assert.equal(fetched.evidenceClass, "source-verified-excerpt");
  assert.equal(fetched.receipt.contentHash, digest(quickstartHtml));
  assert.equal(fetched.receipt.httpStatus, 200);
  assert.match(fetched.receipt.contentType, /text\/html/);
  assert.ok(fetched.receipt.bytes > 0);
  assert.ok(fetched.fetchedAt);
  const skipped = complete.sources.items.find((item) => item.status === "skipped");
  assert.match(skipped.reason, /allowed source list/i);
  assert.equal(skipped.fetchedAt, null);
  const blocked = complete.sources.items.find((item) => item.status === "blocked");
  assert.match(blocked.reason, /timed out/i);

  assert.equal(calls.length, 2);
  for (const entry of calls) {
    assert.match(entry.url, /^https:\/\/(?:docs\.fireworks\.ai|ultra-fast-buildathon\.fireworks\.ai)\//);
    assert.ok(entry.options.allowedHosts.includes("docs.fireworks.ai"));
    assert.ok(entry.options.timeoutMs > 0);
    assert.ok(entry.options.maxBytes > 0);
    const serialized = JSON.stringify(entry);
    assert.doesNotMatch(serialized, /Pilot|Request beta access|launch workspace|founder note/i);
    assert.doesNotMatch(serialized, /cookie|authorization|password/i);
  }

  const { artifacts } = complete;
  assert.equal(artifacts.productIntelligence.product, profile.product);
  assert.equal(artifacts.productIntelligence.evidenceClass, "founder-provided");
  assert.equal(artifacts.productIntelligence.confirmedClaim.text, profile.claim);
  assert.equal(artifacts.customerPain.evidenceClass, "hypothesis");
  assert.ok(artifacts.customerPain.painHypotheses.length >= 2);
  for (const hypothesis of artifacts.customerPain.painHypotheses) {
    assert.equal(hypothesis.evidenceClass, "hypothesis");
  }
  assert.equal(artifacts.concepts.length, 3);
  assert.equal(new Set(artifacts.concepts.map((concept) => concept.title)).size, 3);
  assert.equal(new Set(artifacts.concepts.map((concept) => concept.angle)).size, 3);
  assert.equal(new Set(artifacts.concepts.map((concept) => concept.founderNote)).size, 3);
  assert.ok(artifacts.concepts.every((concept) => concept.evidenceClass === "recommendation"));
  assert.match(artifacts.founderVoice.generator, /deterministic/i);
  assert.ok(artifacts.founderVoice.variations.length >= 3);
  assert.ok(artifacts.founderVoice.variations.some((variation) => variation.channel === "x"));
  assert.equal(artifacts.competitivePositioning.competitorClaims.length, 0);
  assert.match(artifacts.competitivePositioning.limitation, /hypothesis/i);
  assert.equal(artifacts.measurementPlan.revenue, null);
  assert.match(artifacts.measurementPlan.revenueNote, /no revenue/i);
  assert.ok(Date.parse(complete.timestamps.usableAt) >= Date.parse(complete.timestamps.startedAt));
  assert.ok(complete.elapsed.toUsableMs >= 0);

  const beforeRejected = calls.length;
  for (const bad of [
    "http://docs.fireworks.ai/nexus/quickstart",
    "https://user:pass@docs.fireworks.ai/nexus/quickstart",
    "https://docs.fireworks.ai:8443/nexus/quickstart",
    "https://docs.fireworks.ai/nexus/quickstart?token=private",
    "https://127.0.0.1/private",
    "https://localhost/private",
    "https://[::1]/private",
  ]) {
    await call(owner, origin, "/api/strategies", "POST", {
      objective: "validate-demand",
      note: "A synthetic founder note.",
      cta: "Join the test.",
      sources: [bad],
    }, 422);
  }
  assert.equal(calls.length, beforeRejected);

  const chosen = complete.artifacts.concepts[1];
  const selected = await call(owner, origin, `/api/strategies/${id}/select`, "POST", {
    revision: complete.revision,
    conceptId: chosen.id,
  });
  assert.equal(selected.selection.conceptId, chosen.id);
  assert.equal(selected.selection.selectionSource, "founder");
  assert.notEqual(selected.revision, complete.revision);
  assert.ok(selected.events.some((event) => event.type === "concept.selected"));
  await call(owner, origin, `/api/strategies/${id}/select`, "POST", {
    revision: complete.revision,
    conceptId: chosen.id,
  }, 409);

  const assumption = selected.assumptions.find((entry) => entry.id === "core-pain") ?? selected.assumptions[0];
  const revisedText = "Founders with a working product may need a repeatable way to turn a launch into a clear offer.";
  const revised = await call(owner, origin, `/api/strategies/${id}/assumptions`, "POST", {
    revision: selected.revision,
    assumptionId: assumption.id,
    statement: revisedText,
  });
  const updatedAssumption = revised.assumptions.find((entry) => entry.id === assumption.id);
  assert.equal(updatedAssumption.statement, revisedText);
  assert.equal(updatedAssumption.original, assumption.statement);
  assert.equal(updatedAssumption.revised, true);
  assert.ok(updatedAssumption.revisedAt);
  assert.notEqual(revised.revision, selected.revision);
  assert.equal(revised.selection.conceptId, chosen.id);
  assert.equal(revised.artifacts.concepts.length, 3);
  assert.ok(revised.events.some((event) => event.type === "assumption.revised"));
  await call(owner, origin, `/api/strategies/${id}/assumptions`, "POST", {
    revision: selected.revision,
    assumptionId: assumption.id,
    statement: "A stale revision edit.",
  }, 409);

  await call(owner, origin, "/api/profile", "POST", {
    ...profile,
    product: "Changed Product",
    sourceUrl: "https://example.org/changed",
    claim: "A changed claim.",
    confirmed: true,
  }, 201);

  const approved = await call(owner, origin, `/api/strategies/${id}/approve`, "POST", {
    revision: revised.revision,
  });
  assert.ok(approved.approval.approvedAt);
  assert.equal(approved.timestamps.strategyApprovedAt, approved.approval.approvedAt);
  assert.ok(approved.approval.campaignId);
  assert.equal(approved.approvalQueue.approved, true);
  assert.equal(approved.approvalQueue.variants.length, 6);
  assert.match(approved.approvalQueue.reviewUrl, /#review$/);
  assert.equal(approved.revenue, null);
  assert.match(approved.revenueNote, /no revenue/i);

  const campaignId = approved.approval.campaignId;
  const campaign = await call(owner, origin, `/api/campaigns/${campaignId}`);
  assert.equal(campaign.variants.length, 6);
  assert.deepEqual([...new Set(campaign.variants.map((variant) => variant.channel))], ["x", "linkedin", "tiktok"]);
  assert.ok(campaign.variants.every((variant) => variant.status === "pending"));
  const chosenConcept = revised.artifacts.concepts.find((concept) => concept.id === chosen.id);
  assert.ok(campaign.note.includes(chosenConcept.founderNote));
  assert.equal(campaign.cta, chosenConcept.cta);
  assert.equal(campaign.source.url, profile.sourceUrl);
  assert.equal(campaign.profile.product, profile.product);
  assert.equal(approved.linkedCampaign.id, campaignId);
  assert.equal(approved.linkedCampaign.reviewUrl, approved.approvalQueue.reviewUrl);

  const repeated = await call(owner, origin, `/api/strategies/${id}/approve`, "POST", {
    revision: revised.revision,
  });
  assert.equal(repeated.approval.approvedAt, approved.approval.approvedAt);
  assert.equal(repeated.approval.campaignId, campaignId);
  const workspace = await call(owner, origin, "/api/workspace");
  assert.equal(workspace.campaigns.length, 1);

  const [firstDraft, secondDraft] = campaign.variants;
  const firstApproval = await call(owner, origin, `/api/variants/${firstDraft.id}/approve`, "POST", {
    revision: firstDraft.revision,
  });
  assert.equal(firstApproval.status, "approved");
  const afterFirst = await call(owner, origin, `/api/strategies/${id}`);
  assert.equal(afterFirst.timestamps.firstDraftApprovedAt, firstApproval.approvedAt);
  assert.equal(afterFirst.approval.firstDraftApprovedAt, firstApproval.approvedAt);
  assert.ok(afterFirst.elapsed.toFirstDraftApprovalMs >= 0);
  assert.ok(afterFirst.events.some((event) => event.type === "draft.approved"));
  await call(owner, origin, `/api/variants/${secondDraft.id}/approve`, "POST", {
    revision: secondDraft.revision,
  });
  const afterSecond = await call(owner, origin, `/api/strategies/${id}`);
  assert.equal(afterSecond.timestamps.firstDraftApprovedAt, firstApproval.approvedAt);

  const publicApp = createApp({
    dbPath,
    origin: publicOrigin,
    publicOnly: true,
    betaIntake: true,
    retrieveSource,
  });
  try {
    assert.equal((await owner.fetch(new Request(`${origin}/factory`))).status, 200);
    const home = await (await owner.fetch(new Request(`${origin}/`))).text();
    assert.match(home, /href="\/factory"/);
    assert.equal((await publicApp.fetch(new Request(`${publicOrigin}/factory`))).status, 404);
    assert.equal((await publicApp.fetch(new Request(`${publicOrigin}/factory.js`))).status, 404);
    assert.equal((await publicApp.fetch(new Request(`${publicOrigin}/api/strategies`))).status, 404);
    assert.equal((await publicApp.fetch(new Request(`${publicOrigin}/api/strategies/${id}`))).status, 404);
    assert.equal((await publicApp.fetch(new Request(`${publicOrigin}/api/strategies`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: publicOrigin },
      body: JSON.stringify({ objective: "paying-customers", note: "No public runs.", cta: "Request access." }),
    }))).status, 404);
  } finally {
    publicApp.close();
  }
});

test("a process restart mid-run reports interrupted work instead of leaving a strategy running", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-factory-restart-"));
  const dbPath = join(folder, "workspace.sqlite");
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  const retrieveSource = async (url) => {
    if (url === "https://docs.fireworks.ai/nexus/quickstart") await gate;
    return { status: "blocked", reason: "Synthetic restart fixture." };
  };
  let app = createApp({ dbPath, origin, retrieveSource });
  t.after(async () => {
    releaseGate?.();
    app?.close();
    await rm(folder, { recursive: true });
  });

  await call(app, origin, "/api/profile", "POST", profile, 201);
  const created = await call(app, origin, "/api/strategies", "POST", {
    objective: "launch-product",
    note: "I am preparing the first public launch of Pilot.",
    cta: "Request beta access.",
    sources: ["https://docs.fireworks.ai/nexus/quickstart", "https://unlisted.example.net/rules"],
  }, 201);
  const running = await call(app, origin, `/api/strategies/${created.id}`);
  assert.equal(running.status, "running");
  assert.ok(running.stages.some((stage) => stage.state === "running"));

  app.close();
  releaseGate();
  app = createApp({ dbPath, origin, retrieveSource });
  const interrupted = await call(app, origin, `/api/strategies/${created.id}`);
  assert.equal(interrupted.status, "interrupted");
  assert.equal(interrupted.usable, false);
  assert.equal(interrupted.timestamps.usableAt, null);
  assert.ok(interrupted.stages.some((stage) => stage.state === "interrupted"));
  assert.ok(interrupted.stages.every((stage) => stage.state !== "running"));
  assert.ok(interrupted.events.some((event) => event.type === "strategy.interrupted"));
});
