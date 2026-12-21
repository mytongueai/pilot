import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { deriveSwarmState } from "../public/swarm.js";

const origin = "http://127.0.0.1:4173";
const publicOrigin = "https://beta.example.org";
const quickstart = "https://docs.fireworks.ai/nexus/quickstart";
const rules = "https://ultra-fast-buildathon.fireworks.ai/rules";
const unlisted = "https://unlisted.example.net/research";
const quickstartExcerpt = "Install Nexus and connect a coding agent to your project.";
const rulesExcerpt = "Build something useful before the deadline and submit your entry with a public link.";
const digest = (value) => createHash("sha256").update(value).digest("hex");

const profile = {
  product: "Pilot",
  audience: "technical founders preparing a first launch",
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};

const fieldIds = [
  "demand",
  "awareness",
  "timing",
  "bestFitBuyer",
  "competitiveStatusQuo",
  "offerEconomics",
  "distributionPartnerFit",
  "conversionObjections",
];

function sourceFixtures() {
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
        bytes: Buffer.byteLength(`<p>${quickstartExcerpt}</p>`),
        contentHash: digest(`<p>${quickstartExcerpt}</p>`),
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
        bytes: Buffer.byteLength(`<p>${rulesExcerpt}</p>`),
        contentHash: digest(`<p>${rulesExcerpt}</p>`),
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

async function waitFor(app, path, predicate, { attempts = 300, delay = 5 } = {}) {
  let last;
  for (let index = 0; index < attempts; index += 1) {
    last = await call(app, origin, path);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(`Timed out waiting for ${path}: ${JSON.stringify(last?.status)}`);
}

async function startCompleteStrategy(app, sources) {
  await call(app, origin, "/api/profile", "POST", profile, 201);
  const created = await call(app, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources,
  }, 201);
  const complete = await waitFor(app, `/api/strategies/${created.id}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.usable, true);
  return complete;
}

test("official product and timing context alone cannot create demand or qualify an opportunity, and public routes stay closed", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-opportunity-context-"));
  const dbPath = join(folder, "workspace.sqlite");
  const fixtures = sourceFixtures();
  const retrieveSource = async (url) => fixtures[url] ?? { status: "blocked", reason: "Synthetic fixture." };
  const owner = createApp({ dbPath, origin, retrieveSource });
  const publicApp = createApp({ dbPath, origin: publicOrigin, publicOnly: true, betaIntake: true, retrieveSource });
  t.after(async () => {
    publicApp.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  const strategy = await startCompleteStrategy(owner, [quickstart, rules, unlisted]);
  assert.equal(strategy.sources.fetched, 2);
  assert.equal(strategy.sources.skipped, 1);
  const opportunity = strategy.opportunity;
  assert.ok(opportunity);
  assert.equal(opportunity.strategyId, strategy.id);
  assert.equal(opportunity.status, "context-only");
  assert.equal(opportunity.qualification.qualified, false);
  assert.equal(opportunity.qualification.status, "unqualified");
  assert.deepEqual(opportunity.fields.map((field) => field.id), fieldIds);

  const byId = new Map(opportunity.fields.map((field) => [field.id, field]));
  const demand = byId.get("demand");
  assert.notEqual(demand.evidenceClass, "source-verified-excerpt");
  assert.equal(demand.status, "gap");
  assert.match(demand.statement, /unverified|not verified/i);
  const awareness = byId.get("awareness");
  assert.equal(awareness.evidenceClass, "hypothesis");
  assert.equal(awareness.status, "gap");
  assert.match(awareness.statement, /unverified/i);
  const timing = byId.get("timing");
  assert.equal(timing.evidenceClass, "source-verified-excerpt");
  assert.equal(timing.scope, "timing-context-only");
  assert.ok(timing.sourceRefs.includes(rules));
  for (const phrase of ["existing demand", "purchase readiness", "target account intent", "revenue", "qualification"]) {
    assert.ok(timing.doesNotProve.includes(phrase), phrase);
  }
  assert.match(timing.statement, /deadline/i);
  const buyer = byId.get("bestFitBuyer");
  assert.notEqual(buyer.evidenceClass, "source-verified-excerpt");
  assert.equal(buyer.namedPublicBusiness, null);

  assert.equal(opportunity.evidenceSummary.fetchedSources, 2);
  assert.equal(opportunity.evidenceSummary.productContextSources, 1);
  assert.equal(opportunity.evidenceSummary.timingContextSources, 1);
  assert.equal(opportunity.evidenceSummary.founderAnnotations, 0);
  assert.equal(opportunity.evidenceSummary.demand, "unverified");
  assert.equal(opportunity.evidenceSummary.purchaseReadiness, "unverified");
  assert.equal(opportunity.evidenceSummary.qualificationBasis, "none");
  assert.equal(opportunity.evidenceSummary.contextOnly, true);

  assert.equal(opportunity.evidence.length, 2);
  for (const item of opportunity.evidence) {
    assert.equal(item.evidenceClass, "source-verified-excerpt");
    assert.equal(item.untrusted, true);
    assert.ok(item.supportedContexts.length >= 1);
    assert.ok(item.doesNotProve.includes("existing demand"));
    assert.ok(item.doesNotProve.includes("qualification"));
  }
  assert.ok(opportunity.evidence.find((item) => item.sourceUrl === quickstart && item.supportedContexts.includes("product")));
  assert.ok(opportunity.evidence.find((item) => item.sourceUrl === rules && item.supportedContexts.includes("timing")));

  const actions = opportunity.nextActions.map((item) => item.action).join(" | ");
  assert.match(actions, /Publish an approved educational piece/i);
  assert.match(actions, /Invite opt-in/i);
  assert.match(actions, /Answer a buyer concern/i);
  assert.match(actions, /Suggest an appropriate direct next step/i);
  assert.doesNotMatch(JSON.stringify(opportunity), /act now|limited time|only \d+ left|guaranteed|testimonial/i);

  assert.equal(opportunity.frameworkRefs.length, 8);
  const frameworkUrls = opportunity.frameworkRefs.map((item) => item.url).join(" ");
  for (const host of [
    "chetholmes.com",
    "oreilly.com",
    "breakthroughadvertisingbook.com",
    "thegaryhalbertletter.com",
    "jay.abraham.com",
    "simonandschuster.com",
    "acquisition.com",
    "aprildunford.com",
  ]) {
    assert.match(frameworkUrls, new RegExp(host.replaceAll(".", "\\.")));
  }
  assert.match(opportunity.referencesNote, /not retrieved market evidence/i);
  for (const ref of opportunity.frameworkRefs) {
    assert.equal(opportunity.evidence.some((item) => item.sourceUrl === ref.url), false);
  }

  const createdEvent = strategy.events.find((event) => event.type === "opportunity.created");
  assert.ok(createdEvent);
  assert.equal(createdEvent.status, "context-only");
  assert.deepEqual(createdEvent.evidenceSourceRefs, [quickstart, rules]);
  assert.doesNotMatch(JSON.stringify(strategy.events), /founder@example\.org|buyer@example\.org/i);

  const oppId = opportunity.id;
  const refused = await call(owner, origin, `/api/opportunities/${oppId}/qualification`, "POST", {
    status: "qualified",
    confirmed: true,
  }, 409);
  assert.match(refused.error, /context alone cannot qualify/i);
  await call(owner, origin, `/api/opportunities/${oppId}/leads`, "POST", {
    requestId: "not-a-real-request",
    confirmed: true,
  }, 409);
  await call(owner, origin, `/api/opportunities/${oppId}/payments`, "POST", {
    leadId: "not-a-real-lead",
    amountMinor: 4900,
    currency: "USD",
    paidAt: "2026-12-17T12:00:00Z",
    receiptReference: "INV-2026-001",
  }, 409);

  for (const [path, method, payload] of [
    [`/api/opportunities/${oppId}`, "GET", undefined],
    [`/api/opportunities/${oppId}/annotations`, "POST", { field: "demand", statement: "No public writes." }],
    [`/api/opportunities/${oppId}/qualification`, "POST", { status: "qualified", confirmed: true }],
    [`/api/opportunities/${oppId}/leads`, "POST", { requestId: "x", confirmed: true }],
    [`/api/opportunities/${oppId}/payments`, "POST", { leadId: "x", amountMinor: 100, currency: "USD", paidAt: "2026-12-17T12:00:00Z", receiptReference: "INV-1" }],
    [`/api/strategies/${strategy.id}`, "GET", undefined],
    ["/api/workspace", "GET", undefined],
  ]) {
    const response = await publicApp.fetch(new Request(publicOrigin + path, {
      method,
      headers: payload === undefined ? {} : { "content-type": "application/json", origin: publicOrigin },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }));
    assert.equal(response.status, 404, `${method} ${path}`);
  }

  const createdSequence = createdEvent.sequence;
  const before = deriveSwarmState(strategy, { cursorSequence: createdSequence - 1 });
  assert.equal(before.opportunity, null);
  assert.equal(before.edges.some((edge) => edge.to === "opportunity"), false);
  const atCreated = deriveSwarmState(strategy, { cursorSequence: createdSequence });
  assert.ok(atCreated.opportunity);
  assert.equal(atCreated.opportunity.status, "context-only");
  assert.notEqual(atCreated.opportunity.qualification?.qualified, true);
  assert.ok(atCreated.edges.some((edge) =>
    edge.from === `source:${quickstart}` && edge.to === "opportunity" && edge.kind === "opportunity-evidence"));
  assert.ok(atCreated.edges.some((edge) =>
    edge.from === `source:${rules}` && edge.to === "opportunity" && edge.kind === "opportunity-evidence"));
  assert.equal(atCreated.edges.some((edge) => edge.from === `source:${unlisted}`), false);
  const live = deriveSwarmState(strategy);
  assert.equal(live.opportunity.stale, false);
  assert.equal(live.opportunity.fields.length, 8);
  assert.ok(live.opportunity.nextActions.length >= 4);
});

test("exact strategy -> campaign revision -> receipt -> consented request -> qualified lead -> owner payment lineage stays attributed and private", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-opportunity-lineage-"));
  const dbPath = join(folder, "workspace.sqlite");
  const fixtures = sourceFixtures();
  const retrieveSource = async (url) => fixtures[url] ?? { status: "blocked", reason: "Synthetic fixture." };
  const owner = createApp({ dbPath, origin, retrieveSource });
  const publicApp = createApp({ dbPath, origin: publicOrigin, publicOnly: true, betaIntake: true, retrieveSource });
  t.after(async () => {
    publicApp.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  const strategy = await startCompleteStrategy(owner, [quickstart, rules]);
  const oppId = strategy.opportunity.id;
  assert.equal(strategy.opportunity.status, "context-only");

  const annotated = await call(owner, origin, `/api/opportunities/${oppId}/annotations`, "POST", {
    field: "demand",
    statement: "Two pilot founders described the same recurring launch-offer problem in direct conversations.",
    sourceUrl: quickstart,
  });
  assert.equal(annotated.status, "founder-evidenced");
  const demand = annotated.fields.find((field) => field.id === "demand");
  assert.equal(demand.evidenceClass, "founder-annotation");
  assert.equal(demand.status, "founder-recorded");
  assert.ok(demand.sourceRefs.includes(quickstart));
  assert.equal(annotated.founderAnnotations.length, 1);
  assert.equal(annotated.evidenceSummary.founderAnnotations, 1);
  assert.equal(annotated.evidenceSummary.demand, "founder-recorded");
  const afterAnnotationStrategy = await call(owner, origin, `/api/strategies/${strategy.id}`);
  const annotationEvent = afterAnnotationStrategy.events.find((event) => event.type === "opportunity.updated");
  assert.ok(annotationEvent);
  assert.doesNotMatch(JSON.stringify(annotationEvent), /pilot founders/i);

  await call(owner, origin, `/api/opportunities/${oppId}/annotations`, "POST", {
    field: "demand",
    statement: "Evidence cannot point at a source that was not retrieved.",
    sourceUrl: unlisted,
  }, 422);

  const qualified = await call(owner, origin, `/api/opportunities/${oppId}/qualification`, "POST", {
    status: "qualified",
    confirmed: true,
    note: "Owner confirmed fit after direct conversations.",
  });
  assert.equal(qualified.status, "qualified");
  assert.equal(qualified.qualification.qualified, true);
  assert.equal(qualified.qualification.confirmedBy, "owner");
  assert.ok(qualified.qualification.confirmedAt);
  const afterQualifyStrategy = await call(owner, origin, `/api/strategies/${strategy.id}`);
  const qualifyEvent = afterQualifyStrategy.events.find((event) => event.type === "opportunity.qualified");
  assert.ok(qualifyEvent);
  assert.doesNotMatch(JSON.stringify(qualifyEvent), /direct conversations/i);

  const chosen = qualified.artifacts.concepts[1];
  const selected = await call(owner, origin, `/api/strategies/${strategy.id}/select`, "POST", {
    revision: qualified.revision,
    conceptId: chosen.id,
  });
  const approved = await call(owner, origin, `/api/strategies/${strategy.id}/approve`, "POST", {
    revision: selected.revision,
  });
  const campaignId = approved.approval.campaignId;
  assert.ok(campaignId);
  assert.equal(approved.opportunity.campaignId, campaignId);
  assert.equal(approved.opportunity.conceptId, chosen.id);
  assert.equal(approved.opportunity.strategyRevision, selected.revision);

  const campaign = await call(owner, origin, `/api/campaigns/${campaignId}`);
  const firstVariant = campaign.variants[0];
  const secondVariant = campaign.variants[1];
  await call(owner, origin, `/api/variants/${firstVariant.id}/approve`, "POST", { revision: firstVariant.revision });
  await call(owner, origin, `/api/variants/${secondVariant.id}/approve`, "POST", { revision: secondVariant.revision });
  const exported = await call(owner, origin, `/api/campaigns/${campaignId}/export`);
  const exportedFirst = exported.variants.find((variant) => variant.id === firstVariant.id);
  const exportedSecond = exported.variants.find((variant) => variant.id === secondVariant.id);
  assert.equal(exportedFirst.revision, firstVariant.revision);
  assert.equal(exportedSecond.revision, secondVariant.revision);
  const firstRef = new URL(exportedFirst.betaUrl).searchParams.get("ref");
  const secondRef = new URL(exportedSecond.betaUrl).searchParams.get("ref");
  assert.ok(firstRef);
  assert.ok(secondRef);

  const receipt = await call(owner, origin, "/api/receipts", "POST", {
    variantId: firstVariant.id,
    revision: firstVariant.revision,
    url: "https://x.com/example/status/1234567890",
    publishedAt: "2026-12-17T10:00:00Z",
  }, 201);
  assert.equal(receipt.verification, "owner-reported");

  await call(publicApp, publicOrigin, "/api/beta", "POST", {
    email: "buyer-lead@example.org",
    consent: true,
    attribution: firstRef,
  }, 201);
  await call(publicApp, publicOrigin, "/api/beta", "POST", {
    email: "no-receipt@example.org",
    consent: true,
    attribution: secondRef,
  }, 201);

  const detail = await call(owner, origin, `/api/opportunities/${oppId}`);
  assert.doesNotMatch(JSON.stringify(detail), /buyer-lead@example\.org|no-receipt@example\.org/);
  const firstRequest = detail.requests.find((request) => request.exportRef === firstRef);
  const secondRequest = detail.requests.find((request) => request.exportRef === secondRef);
  assert.ok(firstRequest);
  assert.ok(secondRequest);
  assert.equal(firstRequest.publicationRecorded, true);
  assert.equal(secondRequest.publicationRecorded, false);
  assert.equal(firstRequest.campaignId, campaignId);
  assert.equal(firstRequest.variantId, firstVariant.id);
  assert.equal(firstRequest.revision, firstVariant.revision);
  assert.equal(firstRequest.channel, firstVariant.channel);

  await call(owner, origin, `/api/opportunities/${oppId}/payments`, "POST", {
    leadId: "no-lead-yet",
    amountMinor: 4900,
    currency: "USD",
    paidAt: "2026-12-17T12:00:00Z",
    receiptReference: "INV-2026-001",
  }, 409);
  await call(owner, origin, `/api/opportunities/${oppId}/leads`, "POST", {
    requestId: secondRequest.requestId,
    confirmed: true,
  }, 409);
  await call(owner, origin, `/api/opportunities/${oppId}/leads`, "POST", {
    requestId: firstRequest.requestId,
  }, 422);

  const withLead = await call(owner, origin, `/api/opportunities/${oppId}/leads`, "POST", {
    requestId: firstRequest.requestId,
    confirmed: true,
    note: "Owner confirmed this is a qualified buyer.",
  });
  const lead = withLead.leads.find((entry) => entry.requestId === firstRequest.requestId);
  assert.ok(lead);
  assert.equal(lead.status, "qualified");
  assert.equal(lead.source, "owner-confirmed");
  assert.equal(lead.campaignId, campaignId);
  assert.equal(lead.variantId, firstVariant.id);
  assert.equal(lead.revision, firstVariant.revision);
  assert.equal(lead.exportRef, firstRef);
  assert.ok(lead.qualifiedAt);
  assert.doesNotMatch(JSON.stringify(withLead), /buyer-lead@example\.org|no-receipt@example\.org/);

  for (const invalid of [
    { amountMinor: 0, currency: "USD", paidAt: "2026-12-17T12:00:00Z", receiptReference: "INV-1" },
    { amountMinor: -100, currency: "USD", paidAt: "2026-12-17T12:00:00Z", receiptReference: "INV-1" },
    { amountMinor: 12.5, currency: "USD", paidAt: "2026-12-17T12:00:00Z", receiptReference: "INV-1" },
    { amountMinor: 4900, currency: "US", paidAt: "2026-12-17T12:00:00Z", receiptReference: "INV-1" },
    { amountMinor: 4900, currency: "USD", paidAt: "not-a-date", receiptReference: "INV-1" },
    { amountMinor: 4900, currency: "USD", paidAt: "2026-12-17T12:00:00Z", receiptReference: "buyer-lead@example.org" },
  ]) {
    await call(owner, origin, `/api/opportunities/${oppId}/payments`, "POST", { leadId: lead.id, ...invalid }, 422);
  }

  const withPayment = await call(owner, origin, `/api/opportunities/${oppId}/payments`, "POST", {
    leadId: lead.id,
    amountMinor: 4900,
    currency: "USD",
    paidAt: "2026-12-17T12:00:00Z",
    receiptReference: "INV-2026-001",
  });
  assert.equal(withPayment.payments.length, 1);
  const payment = withPayment.payments[0];
  assert.equal(payment.amountMinor, 4900);
  assert.equal(payment.currency, "USD");
  assert.equal(payment.paidAt, "2026-12-17T12:00:00.000Z");
  assert.equal(payment.receiptReference, "INV-2026-001");
  assert.equal(payment.source, "owner-recorded");
  assert.equal(payment.verification, "owner-recorded");
  assert.equal(payment.leadId, lead.id);
  assert.equal(payment.campaignId, campaignId);
  assert.equal(payment.variantId, firstVariant.id);
  assert.equal(payment.revision, firstVariant.revision);
  assert.deepEqual(withPayment.commercial.totalsByCurrency.USD, { amountMinor: 4900, count: 1 });
  assert.equal("totalRevenue" in withPayment.commercial, false);

  const withSecondPayment = await call(owner, origin, `/api/opportunities/${oppId}/payments`, "POST", {
    leadId: lead.id,
    amountMinor: 2500,
    currency: "EUR",
    paidAt: "2026-12-18T09:00:00Z",
    receiptReference: "INV-2026-002",
  });
  assert.equal(withSecondPayment.payments.length, 2);
  assert.deepEqual(withSecondPayment.commercial.totalsByCurrency.USD, { amountMinor: 4900, count: 1 });
  assert.deepEqual(withSecondPayment.commercial.totalsByCurrency.EUR, { amountMinor: 2500, count: 1 });
  assert.equal(withSecondPayment.commercial.qualifiedLeads, 1);
  assert.equal(withSecondPayment.commercial.payments, 2);

  const finalStrategy = await call(owner, origin, `/api/strategies/${strategy.id}`);
  const eventText = JSON.stringify(finalStrategy.events);
  assert.doesNotMatch(eventText, /buyer-lead@example\.org|no-receipt@example\.org/i);
  assert.doesNotMatch(eventText, /INV-2026-001|INV-2026-002/);
  assert.doesNotMatch(eventText, /Owner confirmed this is a qualified buyer/);
  assert.ok(finalStrategy.events.some((event) => event.type === "lead.qualified"));
  assert.equal(finalStrategy.events.filter((event) => event.type === "payment.recorded").length, 2);
  const paymentEvent = finalStrategy.events.find((event) => event.type === "payment.recorded");
  assert.equal(paymentEvent.source, "owner-recorded");
  assert.equal(paymentEvent.currency, "USD");
  assert.equal(paymentEvent.amountMinor, 4900);
  assert.doesNotMatch(JSON.stringify(finalStrategy.opportunity), /buyer-lead@example\.org|no-receipt@example\.org|INV-2026-001|INV-2026-002/);
  assert.equal(finalStrategy.opportunity.commercial.qualifiedLeads, 1);
  assert.equal(finalStrategy.opportunity.commercial.payments, 2);
  assert.deepEqual(finalStrategy.opportunity.commercial.totalsByCurrency.USD, { amountMinor: 4900, count: 1 });

  const summary = await call(owner, origin, `/api/campaigns/${campaignId}/summary`);
  const summaryText = JSON.stringify(summary);
  assert.doesNotMatch(summaryText, /buyer-lead@example\.org|no-receipt@example\.org|INV-2026-001|INV-2026-002|receiptReference/i);
  assert.equal(summary.rows.some((row) => "payment" in row || "receiptReference" in row), false);

  const demo = await call(owner, origin, "/demo");
  assert.doesNotMatch(demo, /buyer-lead@example\.org|no-receipt@example\.org|INV-2026-001|INV-2026-002/);

  const events = finalStrategy.events;
  const createdSeq = events.find((event) => event.type === "opportunity.created").sequence;
  const qualifySeq = events.find((event) => event.type === "opportunity.qualified").sequence;
  const approvedSeq = events.find((event) => event.type === "strategy.approved").sequence;
  const leadSeq = events.find((event) => event.type === "lead.qualified").sequence;
  const paymentSeq = events.filter((event) => event.type === "payment.recorded").at(-1).sequence;

  const beforeCreated = deriveSwarmState(finalStrategy, { cursorSequence: createdSeq - 1 });
  assert.equal(beforeCreated.opportunity, null);
  assert.equal(beforeCreated.edges.some((edge) => edge.to === "opportunity"), false);

  const atCreated = deriveSwarmState(finalStrategy, { cursorSequence: createdSeq });
  assert.ok(atCreated.opportunity);
  assert.equal(atCreated.opportunity.status, "context-only");
  assert.equal(atCreated.opportunity.stale, true);
  assert.notEqual(atCreated.opportunity.qualification?.qualified, true);
  assert.equal(atCreated.opportunity.fields.length, 0);
  assert.ok(atCreated.edges.some((edge) =>
    edge.from === `source:${quickstart}` && edge.to === "opportunity" && edge.kind === "opportunity-evidence"));
  assert.equal(atCreated.edges.some((edge) =>
    edge.from === "opportunity" && edge.to.startsWith("concept:")), false);

  const atQualified = deriveSwarmState(finalStrategy, { cursorSequence: qualifySeq });
  assert.equal(atQualified.opportunity.status, "qualified");
  assert.equal(atQualified.opportunity.qualification.qualified, true);
  assert.equal(atQualified.opportunity.commercial, null);

  const atApproved = deriveSwarmState(finalStrategy, { cursorSequence: approvedSeq });
  assert.ok(atApproved.edges.some((edge) =>
    edge.from === "opportunity" && edge.to === `concept:${chosen.id}` && edge.kind === "opportunity-strategy"));
  assert.ok(atApproved.edges.some((edge) =>
    edge.from === "opportunity" && edge.to === "stage:approval-queue" && edge.kind === "opportunity-campaign"));

  const atLead = deriveSwarmState(finalStrategy, { cursorSequence: leadSeq });
  assert.equal(atLead.opportunity.commercial, null);
  const atPayment = deriveSwarmState(finalStrategy, { cursorSequence: paymentSeq });
  assert.equal(atPayment.opportunity.stale, false);
  assert.equal(atPayment.opportunity.fields.length, 8);
  assert.equal(atPayment.opportunity.commercial.qualifiedLeads, 1);
  assert.equal(atPayment.opportunity.commercial.payments, 2);
  assert.ok(atPayment.edges.some((edge) =>
    edge.from === `source:${quickstart}` && edge.to === "opportunity" && edge.kind === "opportunity-evidence"));
  assert.ok(atPayment.edges.some((edge) =>
    edge.from === "opportunity" && edge.to === `concept:${chosen.id}` && edge.kind === "opportunity-strategy"));
  assert.ok(atPayment.edges.some((edge) =>
    edge.from === "opportunity" && edge.to === "stage:approval-queue" && edge.kind === "opportunity-campaign"));
});
