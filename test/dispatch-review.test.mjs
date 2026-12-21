import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { deriveSwarmState, replayIsReadOnly } from "../public/swarm.js";

const origin = "http://127.0.0.1:4173";
const publicOrigin = "https://beta.example.org";
const quickstart = "https://docs.fireworks.ai/nexus/quickstart";
const rules = "https://ultra-fast-buildathon.fireworks.ai/rules";
const quickstartExcerpt = "Install Nexus and connect a coding agent to your project.";
const rulesExcerpt = "Build something useful before the deadline and submit your entry with a public link.";
const digest = (value) => createHash("sha256").update(value).digest("hex");

const privateObservation = "Synthetic founder observation: two private pilot calls mentioned launch friction.";
const privateRationale = "Synthetic rationale kept owner-only for the decision aid.";
const privateLimitations = "Synthetic limitation: small sample and no measured engagement.";
const correctionStatement = "The quickstart excerpt describes setup, not customer demand.";

const profile = {
  product: "Pilot",
  audience: "technical founders preparing a first launch",
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};

const factorIds = ["urgency", "productFit", "buyingIntent", "reachableDistribution", "deliveryReadiness"];

function sourceFixtures() {
  const quickstartBody = `<p>${quickstartExcerpt}</p>`;
  const rulesBody = `<p>${rulesExcerpt}</p>`;
  return {
    [quickstart]: {
      status: "fetched",
      title: "Nexus quickstart",
      excerpt: quickstartExcerpt,
      receipt: {
        url: quickstart,
        fetchedAt: "2026-12-17T08:00:00.000Z",
        httpStatus: 200,
        contentType: "text/html; charset=utf-8",
        bytes: Buffer.byteLength(quickstartBody),
        contentHash: digest(quickstartBody),
      },
    },
    [rules]: {
      status: "fetched",
      title: "Buildathon rules",
      excerpt: rulesExcerpt,
      receipt: {
        url: rules,
        fetchedAt: "2026-12-17T08:00:01.000Z",
        httpStatus: 200,
        contentType: "text/html; charset=utf-8",
        bytes: Buffer.byteLength(rulesBody),
        contentHash: digest(rulesBody),
      },
    },
  };
}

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

async function text(app, base, path, expected = 200) {
  const response = await app.fetch(new Request(base + path));
  const body = await response.text();
  assert.equal(response.status, expected, `GET ${path}: ${body}`);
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

test("dispatch evidence review and five-factor decision aid stay owner-only, revision-bound and support-aware end to end", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-dispatch-review-"));
  const dbPath = join(folder, "workspace.sqlite");
  const offDbPath = join(folder, "flag-off.sqlite");
  const fixtures = sourceFixtures();
  const retrieveSource = async (url) => fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." };
  const owner = createApp({ dbPath, origin, dispatchEnabled: true, retrieveSource });
  const beta = createApp({
    dbPath,
    origin: publicOrigin,
    publicOnly: true,
    betaIntake: true,
    dispatchEnabled: true,
    retrieveSource,
  });
  const flagOff = createApp({ dbPath: offDbPath, origin, dispatchEnabled: false, retrieveSource });
  t.after(async () => {
    flagOff.close();
    beta.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  await call(owner, origin, "/api/profile", "POST", profile, 201);
  const created = await call(owner, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources: [quickstart, rules],
  }, 201);
  const complete = await waitFor(owner, `/api/strategies/${created.id}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
  assert.equal(complete.usable, true);
  const strategyId = complete.id;
  const opportunityId = complete.opportunity.id;

  // Evidence review is exposed with immutable raw receipts and separate owner review state.
  assert.ok(complete.evidenceReview, "dispatch-on strategy should expose evidenceReview");
  assert.equal(complete.evidenceReview.sources.length, 2);
  const quickstartReview = complete.evidenceReview.sources.find((source) => source.url === quickstart);
  const rulesReview = complete.evidenceReview.sources.find((source) => source.url === rules);
  assert.ok(quickstartReview.sourceId.startsWith("src_"));
  assert.ok(rulesReview.sourceId.startsWith("src_"));
  for (const source of [quickstartReview, rulesReview]) {
    assert.equal(source.status, "fetched");
    assert.equal(source.reviewStatus, "unreviewed");
    assert.equal(source.active, true);
    assert.equal(source.reviewable, true);
    assert.equal(source.untrusted, true);
    assert.ok(source.receipt.contentHash);
    assert.ok(source.excerpt);
  }
  assert.equal(complete.evidenceReview.counts.unreviewed, 2);
  assert.equal(complete.evidenceReview.counts.active, 2);

  // Decision aid starts with all five factors unknown and no composite.
  const decisionAid = complete.opportunity.decisionAid;
  assert.ok(decisionAid, "dispatch-on opportunity should expose decisionAid");
  assert.deepEqual(decisionAid.factors.map((factor) => factor.id), factorIds);
  assert.deepEqual(decisionAid.factors.map((factor) => factor.weight), [0.25, 0.25, 0.2, 0.15, 0.15]);
  assert.deepEqual(decisionAid.factors.map((factor) => factor.weightPercent), [25, 25, 20, 15, 15]);
  for (const factor of decisionAid.factors) {
    assert.equal(factor.status, "unknown");
    assert.equal(factor.score, null);
    assert.equal(factor.provenance, null);
    assert.equal(factor.observedDate, null);
  }
  assert.equal(decisionAid.composite, null);
  assert.equal(decisionAid.compositeScore, null);
  assert.deepEqual(decisionAid.missingFactors, factorIds);
  assert.match(decisionAid.note, /do not qualify/i);
  assert.match(decisionAid.note, /not validated demand|imply validated demand/i);

  // Explicit zero is a valid rated score, distinct from unknown; composite stays null until all five are supported.
  const zeroRated = await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "urgency",
    score: 0,
    support: { kind: "retrieved-source", sourceIds: [quickstartReview.sourceId] },
    rationale: "The retrieved page does not show urgency.",
    limitations: "Single product documentation page only.",
  });
  let urgency = zeroRated.decisionAid.factors.find((factor) => factor.id === "urgency");
  assert.equal(urgency.status, "rated");
  assert.equal(urgency.score, 0);
  assert.equal(urgency.provenance, "retrieved-source");
  assert.deepEqual(urgency.support.sourceIds, [quickstartReview.sourceId]);
  assert.deepEqual(urgency.support.sourceUrls, [quickstart]);
  assert.equal(urgency.observedDate.date, "2026-12-17T08:00:00.000Z");
  assert.equal(urgency.observedDate.verified, true);
  assert.equal(urgency.observedDate.basis, "retrieved-source-receipt");
  assert.equal(zeroRated.decisionAid.composite, null);
  assert.equal(zeroRated.decisionAid.compositeScore, null);
  assert.equal(zeroRated.decisionAid.missingFactors.includes("urgency"), false);
  assert.equal(zeroRated.decisionAid.missingFactors.length, 4);

  // Invalid support, invalid score and stale revision are rejected.
  await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "productFit",
    score: 7,
    support: { kind: "retrieved-source", sourceIds: ["src_missing"] },
    rationale: "Synthetic rationale.",
    limitations: "Synthetic limitation.",
  }, 422);
  await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "productFit",
    score: 7,
    support: { kind: "founder-provided", observation: "" },
    rationale: "Synthetic rationale.",
    limitations: "Synthetic limitation.",
  }, 422);
  await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "productFit",
    score: 11,
    support: { kind: "retrieved-source", sourceIds: [quickstartReview.sourceId] },
    rationale: "Synthetic rationale.",
    limitations: "Synthetic limitation.",
  }, 422);
  await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: "0".repeat(64),
    factor: "productFit",
    score: 7,
    support: { kind: "retrieved-source", sourceIds: [quickstartReview.sourceId] },
    rationale: "Synthetic rationale.",
    limitations: "Synthetic limitation.",
  }, 409);

  // Founder-provided support is distinguished from retrieved sources and keeps its own observed-date basis.
  const founderRated = await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "productFit",
    score: 7,
    support: {
      kind: "founder-provided",
      observation: privateObservation,
      observedAt: "2026-12-16T18:00:00.000Z",
    },
    rationale: privateRationale,
    limitations: privateLimitations,
  });
  const productFit = founderRated.decisionAid.factors.find((factor) => factor.id === "productFit");
  assert.equal(productFit.status, "rated");
  assert.equal(productFit.score, 7);
  assert.equal(productFit.provenance, "founder-provided");
  assert.equal(productFit.support.observation, privateObservation);
  assert.equal(productFit.observedDate.date, "2026-12-16T18:00:00.000Z");
  assert.equal(productFit.observedDate.verified, false);
  assert.equal(productFit.observedDate.basis, "founder-recorded-observation");
  assert.equal(founderRated.decisionAid.composite, null);

  await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "buyingIntent",
    score: 5,
    support: { kind: "founder-provided", observation: privateObservation },
    rationale: privateRationale,
    limitations: privateLimitations,
  });
  const fourRated = await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "reachableDistribution",
    score: 4,
    support: { kind: "retrieved-source", sourceIds: [rulesReview.sourceId] },
    rationale: privateRationale,
    limitations: privateLimitations,
  });
  assert.equal(fourRated.decisionAid.composite, null);
  assert.equal(fourRated.decisionAid.missingFactors.length, 1);
  assert.deepEqual(fourRated.decisionAid.missingFactors, ["deliveryReadiness"]);
  const reachable = fourRated.decisionAid.factors.find((factor) => factor.id === "reachableDistribution");
  assert.equal(reachable.observedDate.date, "2026-12-17T08:00:01.000Z");
  assert.equal(reachable.observedDate.verified, true);

  const fullyRated = await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: complete.revision,
    factor: "deliveryReadiness",
    score: 8,
    support: { kind: "founder-provided", observation: privateObservation },
    rationale: privateRationale,
    limitations: privateLimitations,
  });
  assert.deepEqual(fullyRated.decisionAid.missingFactors, []);
  assert.ok(fullyRated.decisionAid.composite);
  assert.equal(fullyRated.decisionAid.composite.score, 4.55);
  assert.equal(fullyRated.decisionAid.compositeScore, 4.55);
  assert.equal(fullyRated.decisionAid.composite.scaleMax, 10);
  assert.equal(fullyRated.decisionAid.composite.factorsUsed, 5);
  assert.match(fullyRated.decisionAid.composite.label, /not validated demand/i);
  // An owner assessment never qualifies the opportunity or fabricates commercial outcomes.
  assert.equal(fullyRated.qualification.qualified, false);
  assert.equal(fullyRated.qualification.status, "unqualified");
  assert.equal(fullyRated.status, "context-only");
  assert.equal(fullyRated.commercial.qualifiedLeads, 0);
  assert.equal(fullyRated.commercial.payments, 0);
  const demandField = fullyRated.fields.find((field) => field.id === "demand");
  assert.equal(demandField.status, "gap");

  // Why-now: inferred statements and deadlines carry no verified date; observed why-now requires support.
  const inferredWhyNow = await call(owner, origin, `/api/opportunities/${opportunityId}/why-now`, "POST", {
    revision: complete.revision,
    kind: "inferred",
    statement: "Founders may be planning launches before the end of the year.",
    deadline: "Estimated end-of-year launch window.",
  });
  assert.equal(inferredWhyNow.decisionAid.whyNow.kind, "inferred");
  assert.equal(inferredWhyNow.decisionAid.whyNow.verifiedDate, null);
  assert.equal(inferredWhyNow.decisionAid.whyNow.observedDate, null);
  assert.equal(inferredWhyNow.decisionAid.whyNow.inferred, true);
  assert.match(inferredWhyNow.decisionAid.whyNow.label, /inferred/i);
  assert.equal(inferredWhyNow.decisionAid.whyNow.deadline.kind, "inferred-estimate");
  assert.equal(inferredWhyNow.decisionAid.whyNow.deadline.verifiedDate, null);
  assert.match(inferredWhyNow.decisionAid.whyNow.deadline.label, /inferred/i);

  await call(owner, origin, `/api/opportunities/${opportunityId}/why-now`, "POST", {
    revision: complete.revision,
    kind: "observed",
    statement: "A dated public event page shows a submission deadline.",
  }, 422);

  const observedWhyNow = await call(owner, origin, `/api/opportunities/${opportunityId}/why-now`, "POST", {
    revision: complete.revision,
    kind: "observed",
    statement: "The buildathon rules page states a submission deadline.",
    support: { kind: "retrieved-source", sourceIds: [rulesReview.sourceId] },
  });
  assert.equal(observedWhyNow.decisionAid.whyNow.kind, "observed");
  assert.equal(observedWhyNow.decisionAid.whyNow.verifiedDate, "2026-12-17T08:00:01.000Z");
  assert.equal(observedWhyNow.decisionAid.whyNow.observedDate.verified, true);
  assert.equal(observedWhyNow.decisionAid.whyNow.observedDate.basis, "retrieved-source-receipt");
  assert.equal(observedWhyNow.decisionAid.whyNow.inferred, false);
  assert.equal(observedWhyNow.decisionAid.whyNow.deadline, null);

  // A correction is a distinct founder-provided note; the raw retrieved observation stays immutable.
  const beforeCorrection = await call(owner, origin, `/api/strategies/${strategyId}`);
  const rawBefore = structuredClone(beforeCorrection.sources.items.find((item) => item.url === quickstart));
  const corrected = await call(owner, origin, `/api/strategies/${strategyId}/evidence/corrections`, "POST", {
    revision: beforeCorrection.revision,
    sourceId: quickstartReview.sourceId,
    statement: correctionStatement,
  });
  assert.notEqual(corrected.revision, observedWhyNow.revision);
  const correctedQuickstart = corrected.evidenceReview.sources.find((source) => source.sourceId === quickstartReview.sourceId);
  assert.equal(correctedQuickstart.corrections.length, 1);
  assert.equal(correctedQuickstart.corrections[0].statement, correctionStatement);
  assert.equal(correctedQuickstart.corrections[0].evidenceClass, "founder-correction");
  assert.equal(correctedQuickstart.corrections[0].provenance, "founder-provided");
  assert.equal(correctedQuickstart.excerpt, rawBefore.excerpt);
  assert.equal(correctedQuickstart.title, rawBefore.title);
  assert.deepEqual(correctedQuickstart.receipt, rawBefore.receipt);
  const rawAfterCorrection = corrected.sources.items.find((item) => item.url === quickstart);
  assert.deepEqual(rawAfterCorrection, rawBefore);
  assert.equal(corrected.opportunity.decisionAid.compositeScore, 4.55);
  await call(owner, origin, `/api/strategies/${strategyId}/evidence/review`, "POST", {
    revision: beforeCorrection.revision,
    sourceId: rulesReview.sourceId,
    decision: "accept",
    reason: "Stale revision should be rejected.",
  }, 409);

  // Accepting a source records an auditable decision and keeps it active.
  const accepted = await call(owner, origin, `/api/strategies/${strategyId}/evidence/review`, "POST", {
    revision: corrected.revision,
    sourceId: rulesReview.sourceId,
    decision: "accept",
    reason: "Owner confirmed the rules page for timing context only.",
  });
  assert.notEqual(accepted.revision, corrected.revision);
  const acceptedRules = accepted.evidenceReview.sources.find((source) => source.sourceId === rulesReview.sourceId);
  assert.equal(acceptedRules.reviewStatus, "accepted");
  assert.equal(acceptedRules.active, true);
  assert.deepEqual(acceptedRules.receipt, rulesReview.receipt);
  assert.ok(accepted.events.some((event) =>
    event.type === "evidence.reviewed" && event.sourceId === rulesReview.sourceId && event.decision === "accept"));
  assert.equal(accepted.opportunity.decisionAid.compositeScore, 4.55);

  // Excluding a source preserves the raw receipt, removes active support and invalidates dependent ratings.
  const beforeExclude = await call(owner, origin, `/api/strategies/${strategyId}`);
  const rawQuickstartBefore = structuredClone(beforeExclude.sources.items.find((item) => item.url === quickstart));
  assert.ok(beforeExclude.artifacts.concepts.every((concept) => concept.sourceRefs.includes(quickstart)));

  const excluded = await call(owner, origin, `/api/strategies/${strategyId}/evidence/review`, "POST", {
    revision: beforeExclude.revision,
    sourceId: quickstartReview.sourceId,
    decision: "exclude",
    reason: "This page describes setup only and does not support the current urgency rating.",
  });
  assert.notEqual(excluded.revision, beforeExclude.revision);
  const rawQuickstartAfter = excluded.sources.items.find((item) => item.url === quickstart);
  assert.deepEqual(rawQuickstartAfter, rawQuickstartBefore);
  const excludedQuickstart = excluded.evidenceReview.sources.find((source) => source.sourceId === quickstartReview.sourceId);
  assert.equal(excludedQuickstart.reviewStatus, "excluded");
  assert.equal(excludedQuickstart.active, false);
  assert.equal(excludedQuickstart.review.decision, "exclude");
  assert.match(excludedQuickstart.review.reason, /setup only/i);
  assert.equal(excludedQuickstart.excerpt, rawQuickstartBefore.excerpt);
  assert.deepEqual(excludedQuickstart.receipt, rawQuickstartBefore.receipt);
  assert.equal(excludedQuickstart.corrections.length, 1);
  assert.equal(excluded.evidenceReview.counts.active, 1);
  assert.equal(excluded.evidenceReview.counts.accepted, 1);
  assert.equal(excluded.evidenceReview.counts.excluded, 1);
  assert.equal(excluded.evidenceReview.counts.unreviewed, 0);
  assert.equal(excluded.evidenceReview.counts.corrections, 1);
  assert.equal(excluded.tentative, true);
  assert.equal(excluded.artifacts.sourceSupport.fetched, 1);
  assert.equal(excluded.artifacts.sourceSupport.excluded, 1);
  assert.equal(excluded.artifacts.sourceSupport.tentative, true);
  assert.equal(excluded.artifacts.sourceSupport.items.some((item) => item.url === quickstart), false);
  assert.equal(excluded.artifacts.sourceSupport.items.some((item) => item.url === rules), true);
  assert.ok(excluded.artifacts.concepts.every((concept) => concept.sourceRefs.includes(rules)));
  assert.ok(excluded.artifacts.concepts.every((concept) => !concept.sourceRefs.includes(quickstart)));
  assert.ok(excluded.artifacts.concepts.every((concept) => !concept.founderNote.includes(quickstart)));
  assert.equal(excluded.opportunity.evidence.some((item) => item.sourceUrl === quickstart), false);
  assert.equal(excluded.opportunity.evidence.length, 1);
  assert.equal(excluded.opportunity.evidence[0].sourceUrl, rules);
  assert.equal(excluded.opportunity.evidenceSummary.fetchedSources, 1);
  assert.equal(excluded.opportunity.evidenceSummary.productContextSources, 0);
  assert.equal(excluded.opportunity.evidenceSummary.timingContextSources, 1);
  assert.ok(excluded.opportunity.fields.every((field) => !(field.sourceRefs ?? []).includes(quickstart)));
  const timingField = excluded.opportunity.fields.find((field) => field.id === "timing");
  assert.ok(timingField.sourceRefs.includes(rules));

  const excludedUrgency = excluded.opportunity.decisionAid.factors.find((factor) => factor.id === "urgency");
  assert.equal(excludedUrgency.status, "stale");
  assert.equal(excludedUrgency.score, null);
  assert.equal(excludedUrgency.stale, true);
  assert.match(excludedUrgency.staleReason, /excluded/i);
  assert.deepEqual(excluded.opportunity.decisionAid.missingFactors, ["urgency"]);
  assert.equal(excluded.opportunity.decisionAid.composite, null);
  assert.equal(excluded.opportunity.decisionAid.compositeScore, null);
  const stillRated = excluded.opportunity.decisionAid.factors.find((factor) => factor.id === "reachableDistribution");
  assert.equal(stillRated.status, "rated");
  assert.equal(stillRated.score, 4);
  const excludeEvent = excluded.events.find((event) =>
    event.type === "evidence.reviewed" && event.sourceId === quickstartReview.sourceId && event.decision === "exclude");
  assert.ok(excludeEvent);
  assert.deepEqual(excludeEvent.invalidatedFactors, ["urgency"]);
  assert.equal(excludeEvent.revision, excluded.revision);
  assert.match(excludeEvent.reason, /setup only/i);

  // Stale revisions are rejected for both strategy review and opportunity assessment writes.
  await call(owner, origin, `/api/strategies/${strategyId}/evidence/review`, "POST", {
    revision: beforeExclude.revision,
    sourceId: rulesReview.sourceId,
    decision: "exclude",
    reason: "Stale revision should be rejected.",
  }, 409);
  await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: beforeExclude.revision,
    factor: "urgency",
    score: 3,
    support: { kind: "founder-provided", observation: privateObservation },
    rationale: privateRationale,
    limitations: privateLimitations,
  }, 409);

  // The stale factor can be re-rated with explicit founder-provided support, restoring a supported composite.
  const rerated = await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: excluded.revision,
    factor: "urgency",
    score: 3,
    support: {
      kind: "founder-provided",
      observation: privateObservation,
      observedAt: "2026-12-17T01:00:00.000Z",
    },
    rationale: privateRationale,
    limitations: privateLimitations,
  });
  const reratedUrgency = rerated.decisionAid.factors.find((factor) => factor.id === "urgency");
  assert.equal(reratedUrgency.status, "rated");
  assert.equal(reratedUrgency.score, 3);
  assert.equal(reratedUrgency.provenance, "founder-provided");
  assert.equal(reratedUrgency.stale, false);
  assert.deepEqual(rerated.decisionAid.missingFactors, []);
  assert.equal(rerated.decisionAid.compositeScore, 5.3);
  const afterRerate = await call(owner, origin, `/api/strategies/${strategyId}`);
  assert.equal(afterRerate.revision, rerated.revision);
  const assessmentEvent = [...afterRerate.events].reverse().find((event) =>
    event.type === "assessment.updated" && event.factor === "urgency" &&
    event.score === 3 && event.factorStatus === "rated");
  assert.ok(assessmentEvent);
  assert.equal(assessmentEvent.compositeStatus, "complete");
  assert.equal(assessmentEvent.revision, excluded.revision);

  // Raw private observation/rationale/correction text is not encoded in review/assessment event payloads.
  const newEventTypes = new Set(["evidence.reviewed", "evidence.corrected", "assessment.updated", "assessment.why-now"]);
  const serializedNewEvents = JSON.stringify(afterRerate.events.filter((event) => newEventTypes.has(event.type)));
  for (const privateText of [privateObservation, privateRationale, privateLimitations, correctionStatement]) {
    assert.equal(serializedNewEvents.includes(privateText), false, "private text must stay out of event payloads");
  }

  // Strategy transfer: existing selection and approval create the linked campaign with the current support.
  const selected = await call(owner, origin, `/api/strategies/${strategyId}/select`, "POST", {
    revision: afterRerate.revision,
    conceptId: afterRerate.artifacts.concepts[1].id,
  });
  assert.equal(selected.selection.selectionSource, "founder");
  const approved = await call(owner, origin, `/api/strategies/${strategyId}/approve`, "POST", {
    revision: selected.revision,
  });
  assert.ok(approved.approval.campaignId);
  assert.equal(approved.opportunity.decisionAid.links.campaignId, approved.approval.campaignId);
  assert.equal(approved.opportunity.decisionAid.links.approval.approved, true);
  assert.equal(approved.opportunity.decisionAid.links.approval.revision, selected.revision);
  assert.equal(approved.opportunity.decisionAid.compositeScore, 5.3);
  assert.equal(approved.opportunity.evidence.some((item) => item.sourceUrl === quickstart), false);
  const campaignId = approved.approval.campaignId;
  const campaign = await call(owner, origin, `/api/campaigns/${campaignId}`);
  assert.equal(campaign.variants.length, 6);
  assert.ok(campaign.variants.every((variant) => variant.status === "pending"));

  // Existing draft approval, export and receipt lineage stay untouched by review writes.
  const [firstDraft] = campaign.variants;
  await call(owner, origin, `/api/variants/${firstDraft.id}/approve`, "POST", { revision: firstDraft.revision });
  const pack = await call(owner, origin, `/api/campaigns/${campaignId}/export`);
  assert.equal(pack.variants.length, 1);
  const receipt = await call(owner, origin, "/api/receipts", "POST", {
    variantId: firstDraft.id,
    revision: firstDraft.revision,
    url: "https://x.com/growthlab/status/1234567890123456789",
    publishedAt: "2026-12-17T09:00:00.000Z",
  }, 201);
  assert.equal(receipt.verification, "owner-reported");

  const approvedBefore = await call(owner, origin, `/api/strategies/${strategyId}`);
  const campaignBefore = await call(owner, origin, `/api/campaigns/${campaignId}`);
  const opportunityBefore = await call(owner, origin, `/api/opportunities/${opportunityId}`);
  assert.equal(approvedBefore.publicationReceipts.length, 1);
  assert.deepEqual(opportunityBefore.decisionAid, approvedBefore.opportunity.decisionAid);
  assert.deepEqual(opportunityBefore.evidenceReview.sources, approvedBefore.evidenceReview.sources);

  // Approved runs reject every review, correction and assessment write.
  await call(owner, origin, `/api/strategies/${strategyId}/evidence/review`, "POST", {
    revision: approvedBefore.revision,
    sourceId: rulesReview.sourceId,
    decision: "exclude",
    reason: "Approved runs require a new run for different support.",
  }, 409);
  await call(owner, origin, `/api/strategies/${strategyId}/evidence/corrections`, "POST", {
    revision: approvedBefore.revision,
    sourceId: rulesReview.sourceId,
    statement: "A correction after approval should be rejected.",
  }, 409);
  await call(owner, origin, `/api/opportunities/${opportunityId}/assessment`, "POST", {
    revision: approvedBefore.revision,
    factor: "urgency",
    score: 9,
    support: { kind: "founder-provided", observation: privateObservation },
    rationale: privateRationale,
    limitations: privateLimitations,
  }, 409);
  await call(owner, origin, `/api/opportunities/${opportunityId}/why-now`, "POST", {
    revision: approvedBefore.revision,
    kind: "inferred",
    statement: "A post-approval why-now change should be rejected.",
  }, 409);

  const approvedAfter = await call(owner, origin, `/api/strategies/${strategyId}`);
  const campaignAfter = await call(owner, origin, `/api/campaigns/${campaignId}`);
  const opportunityAfter = await call(owner, origin, `/api/opportunities/${opportunityId}`);
  assert.deepEqual(campaignAfter, campaignBefore);
  assert.deepEqual(approvedAfter.approval, approvedBefore.approval);
  assert.deepEqual(approvedAfter.publicationReceipts, approvedBefore.publicationReceipts);
  assert.deepEqual(approvedAfter.evidenceReview.sources, approvedBefore.evidenceReview.sources);
  assert.deepEqual(approvedAfter.opportunity.decisionAid, approvedBefore.opportunity.decisionAid);
  assert.deepEqual(opportunityAfter.decisionAid, opportunityBefore.decisionAid);
  assert.equal(approvedAfter.events.length, approvedBefore.events.length);

  // Swarm shows evidence -> opportunity -> campaign, keeps the receipt node, and drops excluded support edges.
  const live = deriveSwarmState(approvedAfter);
  assert.equal(live.sources.find((source) => source.url === quickstart).excluded, true);
  assert.equal(live.sources.find((source) => source.url === quickstart).reviewStatus, "excluded");
  assert.equal(live.sources.find((source) => source.url === rules).reviewStatus, "accepted");
  assert.equal(live.edges.some((edge) =>
    edge.from === `source:${quickstart}` && edge.to === "opportunity"), false);
  assert.equal(live.edges.some((edge) =>
    edge.from === `source:${rules}` && edge.to === "opportunity" && edge.kind === "opportunity-evidence"), true);
  assert.equal(live.edges.some((edge) =>
    edge.from === "opportunity" && edge.to === `concept:${selected.selection.conceptId}`), true);
  assert.equal(live.edges.some((edge) =>
    edge.from === "opportunity" && edge.to === "stage:approval-queue" && edge.kind === "opportunity-campaign"), true);
  const excludeSeq = approvedAfter.events.find((event) =>
    event.type === "evidence.reviewed" && event.decision === "exclude").sequence;
  const beforeExcludeSwarm = deriveSwarmState(approvedAfter, { cursorSequence: excludeSeq - 1 });
  assert.equal(beforeExcludeSwarm.sources.find((source) => source.url === quickstart).excluded, false);
  assert.equal(beforeExcludeSwarm.edges.some((edge) =>
    edge.from === `source:${quickstart}` && edge.to === "opportunity"), true);
  const atExcludeSwarm = deriveSwarmState(approvedAfter, { cursorSequence: excludeSeq });
  assert.equal(atExcludeSwarm.sources.find((source) => source.url === quickstart).excluded, true);
  assert.equal(atExcludeSwarm.edges.some((edge) =>
    edge.from === `source:${quickstart}` && edge.to === "opportunity"), false);
  assert.equal(replayIsReadOnly("replay", { dispatchEnabled: true }), true);

  // Normalized replay remains owner-only, read-only and free of raw private observation text.
  const replay = await call(owner, origin, `/api/strategies/${strategyId}/events?mode=replay&limit=100`);
  assert.equal(replay.readOnly, true);
  assert.ok(replay.events.some((event) => event.type === "evidence.reviewed" && event.readOnly === true));
  assert.ok(replay.events.some((event) => event.type === "assessment.updated" && event.readOnly === true));
  const replayText = JSON.stringify(replay);
  for (const privateText of [privateObservation, privateRationale, privateLimitations, correctionStatement]) {
    assert.equal(replayText.includes(privateText), false, "private text must stay out of replay payloads");
  }

  // Public-only boundary: every new route and owner read stays 404; the demo does not expose private text.
  for (const [method, path] of [
    ["POST", `/api/strategies/${strategyId}/evidence/review`],
    ["POST", `/api/strategies/${strategyId}/evidence/corrections`],
    ["POST", `/api/opportunities/${opportunityId}/assessment`],
    ["POST", `/api/opportunities/${opportunityId}/why-now`],
    ["GET", `/api/opportunities/${opportunityId}`],
    ["GET", `/api/strategies/${strategyId}`],
  ]) {
    const response = await beta.fetch(new Request(publicOrigin + path, {
      method,
      headers: method === "POST" ? { "content-type": "application/json", origin: publicOrigin } : {},
      body: method === "POST" ? JSON.stringify({}) : undefined,
    }));
    assert.equal(response.status, 404, `${method} ${path}`);
  }
  const demo = await text(beta, publicOrigin, "/demo");
  assert.equal(demo.includes(privateObservation), false);
  assert.equal(demo.includes(correctionStatement), false);

  // Flag-off boundary: the new routes stay absent and classic responses omit Dispatch-only review fields.
  const health = await call(flagOff, origin, "/health");
  assert.equal(health.dispatchEnabled, false);
  for (const [method, path] of [
    ["POST", `/api/strategies/${strategyId}/evidence/review`],
    ["POST", `/api/strategies/${strategyId}/evidence/corrections`],
    ["POST", `/api/opportunities/${opportunityId}/assessment`],
    ["POST", `/api/opportunities/${opportunityId}/why-now`],
  ]) {
    const response = await flagOff.fetch(new Request(origin + path, {
      method,
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({}),
    }));
    assert.equal(response.status, 404, `flag-off ${method} ${path}`);
  }
});
