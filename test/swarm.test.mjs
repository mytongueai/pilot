import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { MAX_SOURCE_BYTES, retrievePublicSource } from "../app/sources.mjs";
import { deriveSwarmState } from "../public/swarm.js";

const origin = "http://127.0.0.1:4173";
const publicOrigin = "https://beta.example.org";

const urlA = "https://docs.fireworks.ai/nexus/quickstart";
const urlB = "https://ultra-fast-buildathon.fireworks.ai/rules";
const urlC = "https://unlisted.example.net/research";

const profile = {
  product: "Pilot",
  audience: "technical founders preparing a first launch",
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};

function at(second) {
  return new Date(Date.UTC(2026, 11, 16, 20, 0, second)).toISOString();
}

function makeStrategy({ withEdits = false } = {}) {
  const events = [
    { sequence: 1, at: at(1), type: "strategy.created", message: "Strategy run started for Paying customers." },
    { sequence: 2, at: at(2), type: "stage.started", stage: "product-intelligence", message: "Product intelligence started." },
    { sequence: 3, at: at(3), type: "stage.completed", stage: "product-intelligence", message: "Product intelligence complete." },
    { sequence: 4, at: at(4), type: "stage.started", stage: "customer-pain", message: "Target customer & pain hypotheses started." },
    { sequence: 5, at: at(5), type: "stage.completed", stage: "customer-pain", message: "Target customer & pain hypotheses complete." },
    { sequence: 6, at: at(6), type: "stage.started", stage: "source-support", message: "Retrieved sources & support started." },
    { sequence: 7, at: at(7), type: "source.fetched", stage: "source-support", url: urlA, status: "fetched", message: "Retrieved docs.fireworks.ai (326729 bytes)." },
    { sequence: 8, at: at(8), type: "source.blocked", stage: "source-support", url: urlB, status: "blocked", message: "ultra-fast-buildathon.fireworks.ai: The source request timed out." },
    { sequence: 9, at: at(9), type: "source.skipped", stage: "source-support", url: urlC, status: "skipped", message: "unlisted.example.net: Host is not on the allowed source list; skipped." },
    { sequence: 10, at: at(10), type: "stage.partial", stage: "source-support", message: "1 of 3 sources fetched; 1 skipped, 1 blocked." },
    { sequence: 11, at: at(11), type: "stage.started", stage: "competitive-positioning", message: "Competitive positioning started." },
    { sequence: 12, at: at(12), type: "stage.completed", stage: "competitive-positioning", message: "Competitive positioning complete." },
    { sequence: 13, at: at(13), type: "stage.started", stage: "offer-conversion", message: "Offer & conversion started." },
    { sequence: 14, at: at(14), type: "stage.completed", stage: "offer-conversion", message: "Offer & conversion complete." },
    { sequence: 15, at: at(15), type: "stage.started", stage: "campaign-concepts", message: "3 campaign concepts started." },
    { sequence: 16, at: at(16), type: "stage.completed", stage: "campaign-concepts", message: "Three differentiated concepts are ready for selection." },
    { sequence: 17, at: at(17), type: "stage.started", stage: "founder-voice", message: "Founder-voice variations started." },
    { sequence: 18, at: at(18), type: "stage.completed", stage: "founder-voice", message: "Founder-voice variations complete." },
    { sequence: 19, at: at(19), type: "stage.started", stage: "approval-queue", message: "Approval-ready queue started." },
    { sequence: 20, at: at(20), type: "stage.completed", stage: "approval-queue", message: "Approval-ready queue complete." },
    { sequence: 21, at: at(21), type: "stage.started", stage: "measurement-plan", message: "Experiment measurement plan started." },
    { sequence: 22, at: at(22), type: "stage.completed", stage: "measurement-plan", message: "Experiment measurement plan complete." },
    { sequence: 23, at: at(23), type: "strategy.completed", status: "partial", message: "Strategy artifacts are usable and explicitly tentative (partial source coverage)." },
  ];
  if (withEdits) {
    events.push(
      { sequence: 24, at: at(24), type: "concept.selected", conceptId: "concept-2", message: "Concept selected: Buyer question." },
      { sequence: 25, at: at(25), type: "assumption.revised", assumptionId: "core-pain", message: "Assumption revised: Primary pain hypothesis." },
    );
  }

  const concepts = [
    {
      id: "concept-1",
      title: "Founder problem lesson",
      angle: "Lead with the founder's observed bottleneck before introducing the offer.",
      differentiation: "Starts from the founder's lived problem.",
      hook: "Founder lesson: turning a launch into a clear offer takes hours.",
      founderNote: "I kept seeing this with technical founders.",
      offer: "A private launch workspace for founders.",
      cta: "Request beta access.",
      hypothesis: { evidenceClass: "hypothesis", statement: "A founder problem story may earn qualified attention." },
      evidenceClass: "recommendation",
      sourceRefs: [urlA],
    },
    {
      id: "concept-2",
      title: "Buyer question",
      angle: "Lead with the buyer's decision question and the outcome they want.",
      differentiation: "Leads with the customer's decision question.",
      hook: "How do I turn a launch into paying-customer conversations?",
      founderNote: "If you are a technical founder, the question is direct.",
      offer: "A private launch workspace for founders.",
      cta: "Request beta access.",
      hypothesis: { evidenceClass: "hypothesis", statement: "A buyer-led question may convert better." },
      evidenceClass: "recommendation",
      sourceRefs: [urlA],
    },
    {
      id: "concept-3",
      title: "Proof-led invitation",
      angle: "Lead with the confirmed claim and any retrieved excerpt.",
      differentiation: "Leads with verifiable product evidence.",
      hook: "What I can stand behind: Pilot turns a founder note into a reviewable organic campaign.",
      founderNote: "What I can stand behind: Pilot turns a founder note into a reviewable organic campaign.",
      offer: "A private launch workspace for founders.",
      cta: "Request beta access.",
      hypothesis: { evidenceClass: "hypothesis", statement: "Leading with proof may reduce skepticism." },
      evidenceClass: "recommendation",
      sourceRefs: [urlA],
    },
  ];

  const stages = [
    ["product-intelligence", "Product intelligence", "complete", 2, 3],
    ["customer-pain", "Target customer & pain hypotheses", "complete", 4, 5],
    ["source-support", "Retrieved sources & support", "partial", 6, 10],
    ["competitive-positioning", "Competitive positioning", "complete", 11, 12],
    ["offer-conversion", "Offer & conversion", "complete", 13, 14],
    ["campaign-concepts", "3 campaign concepts", "complete", 15, 16],
    ["founder-voice", "Founder-voice variations", "complete", 17, 18],
    ["approval-queue", "Approval-ready queue", "complete", 19, 20],
    ["measurement-plan", "Experiment measurement plan", "complete", 21, 22],
  ].map(([key, title, state, start, end]) => ({
    key,
    title,
    state,
    startedAt: at(start),
    completedAt: at(end),
    message: "",
  }));

  return {
    id: "11111111-1111-4111-8111-111111111111",
    createdAt: at(1),
    updatedAt: at(withEdits ? 25 : 23),
    status: "partial",
    usable: true,
    tentative: true,
    objective: { key: "paying-customers", label: "Paying customers" },
    founderInputs: {
      note: "I can build a release fast, but turning it into a clear offer takes me hours.",
      offer: "A private launch workspace for founders; pricing is not yet set.",
      cta: "Request beta access.",
      sources: [urlA, urlB, urlC],
    },
    profileSnapshot: {
      product: profile.product,
      audience: profile.audience,
      voice: profile.voice,
      source: { id: "source-1", url: profile.sourceUrl, claim: profile.claim },
    },
    sources: {
      requested: [urlA, urlB, urlC],
      total: 3,
      fetched: 1,
      skipped: 1,
      blocked: 1,
      coverageRatio: 1 / 3,
      tentative: true,
      items: [
        {
          url: urlA,
          host: "docs.fireworks.ai",
          status: "fetched",
          reason: "",
          fetchedAt: at(7),
          title: "Nexus quickstart",
          excerpt: "Install Nexus and connect it to your project.",
          untrusted: true,
          evidenceClass: "source-verified-excerpt",
          receipt: {
            url: urlA,
            fetchedAt: at(7),
            httpStatus: 200,
            contentType: "text/html; charset=utf-8",
            bytes: 326729,
            contentHash: "a".repeat(64),
            validated: true,
          },
        },
        {
          url: urlB,
          host: "ultra-fast-buildathon.fireworks.ai",
          status: "blocked",
          reason: "The source request timed out.",
          fetchedAt: null,
          title: null,
          excerpt: null,
          untrusted: true,
        },
        {
          url: urlC,
          host: "unlisted.example.net",
          status: "skipped",
          reason: "Host unlisted.example.net is not on the allowed source list; skipped.",
          fetchedAt: null,
          title: null,
          excerpt: null,
          untrusted: true,
        },
      ],
    },
    stages,
    artifacts: {
      productIntelligence: {
        evidenceClass: "founder-provided",
        product: profile.product,
        audience: profile.audience,
        voice: profile.voice,
        confirmedClaim: { text: profile.claim, url: profile.sourceUrl },
        founderNote: "Founder note.",
        openQuestions: ["Which part matters most?"],
      },
      customerPain: {
        evidenceClass: "hypothesis",
        targetCustomer: { statement: "Hypothesis: technical founders preparing a first launch are the first buyer group to test." },
        painHypotheses: [
          { id: "pain-primary", statement: "Hypothesis: technical founders may struggle with turning a launch into a clear offer.", evidenceClass: "hypothesis" },
        ],
        limitation: "These are hypotheses to test.",
      },
      sourceSupport: {
        evidenceClass: "source-verified-excerpt",
        status: "partial",
        total: 3,
        fetched: 1,
        skipped: 1,
        blocked: 1,
        tentative: true,
        items: [],
        limitation: "Excerpts are literal text retrieved from the requested public URLs.",
      },
      competitivePositioning: {
        evidenceClass: "recommendation",
        positioning: "For technical founders, Pilot can be positioned as a practical path from first interest to a paying-customer conversation.",
        alternatives: [],
        competitorClaims: [],
        limitation: "No competitor research was performed.",
      },
      offerConversion: {
        evidenceClass: "recommendation",
        offer: { value: "A private launch workspace for founders; pricing is not yet set.", evidenceClass: "founder-provided" },
        cta: { value: "Request beta access.", evidenceClass: "founder-provided" },
        objectiveFocus: "Prioritize conversations that can become a paid pilot or purchase.",
        conversionPath: ["Publish approved organic drafts manually after owner approval."],
        proofNeeded: ["Use the founder-confirmed claim and its source link."],
        revenue: null,
        revenueNote: "No revenue is measured, projected, or invented by Pilot.",
      },
      concepts,
      founderVoice: {
        evidenceClass: "recommendation",
        voice: profile.voice,
        generator: "Existing deterministic draft generation (draftCampaign); no model call or network request.",
        variations: [
          { conceptId: "concept-1", channel: "x", label: "A", hook: "Hook", body: "Body", cta: "Request beta access." },
        ],
      },
      approvalQueue: {
        evidenceClass: "recommendation",
        ready: true,
        approved: false,
        approvedAt: null,
        selectedConceptId: withEdits ? "concept-2" : "concept-1",
        selectedConceptTitle: withEdits ? "Buyer question" : "Founder problem lesson",
        revision: withEdits ? "rev-2" : "rev-1",
        linkedCampaignId: null,
        reviewUrl: null,
        variants: [],
        requirements: ["Review the selected concept, assumptions and retrieved sources."],
        note: "Approving this strategy creates a linked campaign with six reviewable channel drafts.",
      },
      measurementPlan: {
        evidenceClass: "recommendation",
        variable: "hook",
        fixedFactors: ["body", "call to action", "destination", "offer"],
        channels: ["x", "linkedin", "tiktok"],
        primaryMetric: "Consented beta signups",
        windowHours: 24,
        dataClass: "manual organic observations",
        comparisonRule: "Compare A and B within the same channel at matched elapsed time after publication.",
        objectiveFocus: "Consented beta signups followed by manual willingness-to-pay conversations.",
        revenue: null,
        revenueNote: "No revenue is measured, projected, or invented by Pilot.",
        nextTest: "Publish approved drafts manually.",
      },
    },
    assumptions: [
      {
        id: "core-pain",
        label: "Primary pain hypothesis",
        statement: "Hypothesis: technical founders may struggle with turning a launch into a clear offer.",
        original: "Hypothesis: technical founders may struggle with turning a launch into a clear offer.",
        revised: withEdits,
        revisedAt: withEdits ? at(25) : null,
      },
    ],
    selection: withEdits
      ? { conceptId: "concept-2", selectionSource: "founder", selectedAt: at(24) }
      : { conceptId: "concept-1", selectionSource: "recommendation-default", selectedAt: at(16) },
    revision: withEdits ? "rev-2" : "rev-1",
    timestamps: {
      startedAt: at(1),
      usableAt: at(23),
      strategyApprovedAt: null,
      firstDraftApprovedAt: null,
    },
    approval: null,
    events,
  };
}

function fakeHtmlRequest(html) {
  const calls = [];
  const request = (url, options, callback) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => {
      calls.push({ url, options });
      const res = new EventEmitter();
      res.statusCode = 200;
      res.headers = { "content-type": "text/html; charset=utf-8" };
      res.resume = () => {};
      res.destroy = () => {};
      callback(res);
      res.emit("data", Buffer.from(html));
      res.emit("end");
    };
    return req;
  };
  return { request, calls };
}

function largeOfficialPage() {
  const filler = `<!-- ${"x".repeat(300 * 1024)} -->`;
  const html = `<!doctype html><html><head><title>Nexus quickstart</title></head><body>` +
    `<nav>Docs Home Pricing Login Sign up</nav>` +
    `<main><article><h1>Nexus quickstart</h1>` +
    `<p>Install Nexus and connect it to your project.</p>` +
    `<p>Run the first command to verify the connection before continuing.</p>` +
    `</article></main>` +
    `<footer>Copyright Fireworks. All rights reserved.</footer>` +
    `<script>window.tracker = "ignore this script";</script>${filler}</body></html>`;
  return html;
}

async function call(app, base, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(base + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin: base },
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
    last = await call(app, origin, path);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(`Timed out waiting for ${path}: ${JSON.stringify(last?.status)}`);
}

test("Growth Factory serves the Swarm view to the owner only and keeps it out of public-only beta", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-swarm-static-"));
  const dbPath = join(folder, "workspace.sqlite");
  const retrieveSource = async () => ({ status: "blocked", reason: "Synthetic static fixture." });
  const owner = createApp({ dbPath, origin, retrieveSource });
  const beta = createApp({ dbPath, origin: publicOrigin, publicOnly: true, betaIntake: true, retrieveSource });
  t.after(async () => {
    owner.close();
    beta.close();
    await rm(folder, { recursive: true });
  });

  const factory = await owner.fetch(new Request(`${origin}/factory`));
  assert.equal(factory.status, 200);
  assert.match(factory.headers.get("content-type"), /text\/html/);
  const factoryHtml = await factory.text();
  assert.match(factoryHtml, /id="swarm"/);
  assert.match(factoryHtml, /\/swarm\.css/);
  assert.match(factoryHtml, /\/factory\.js/);

  const script = await owner.fetch(new Request(`${origin}/swarm.js`));
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /javascript/);
  assert.match(await script.text(), /deriveSwarmState/);

  const styles = await owner.fetch(new Request(`${origin}/swarm.css`));
  assert.equal(styles.status, 200);
  assert.match(styles.headers.get("content-type"), /text\/css/);
  assert.match(await styles.text(), /swarm-viewport/);

  for (const path of ["/factory", "/factory.js", "/swarm.js", "/swarm.css", "/api/strategies"]) {
    const response = await beta.fetch(new Request(`${publicOrigin}${path}`));
    assert.equal(response.status, 404, path);
  }
});

test("Swarm reducer replays persisted events progressively without exposing later sources, artifacts or edges", () => {
  const strategy = makeStrategy();

  const start = deriveSwarmState(strategy, { cursorSequence: 0 });
  assert.equal(start.revealedEvents, 0);
  assert.equal(start.empty, true);
  assert.equal(start.focus, null);
  assert.equal(start.sources.length, 0);
  assert.equal(start.edges.length, 0);
  assert.equal(start.concepts.length, 0);

  const firstSource = deriveSwarmState(strategy, { cursorSequence: 7 });
  assert.equal(firstSource.running, true);
  assert.equal(firstSource.activeStage.key, "source-support");
  assert.equal(firstSource.sources.length, 1);
  const sourceA = firstSource.sources[0];
  assert.equal(sourceA.url, urlA);
  assert.equal(sourceA.status, "fetched");
  assert.equal(sourceA.isArrival, true);
  assert.equal(sourceA.host, "docs.fireworks.ai");
  assert.equal(sourceA.title, "Nexus quickstart");
  assert.equal(sourceA.excerpt, "Install Nexus and connect it to your project.");
  assert.equal(sourceA.bytes, 326729);
  assert.equal(sourceA.fetchedAt, at(7));
  assert.equal(sourceA.label, "Server HTTPS retrieval");
  assert.equal(firstSource.sources.some((item) => item.url === urlB || item.url === urlC), false);
  assert.equal(firstSource.artifacts.productIntelligence.available, true);
  assert.equal(firstSource.artifacts.customerPain.available, true);
  assert.equal(firstSource.artifacts.competitivePositioning.available, false);
  assert.equal(firstSource.artifacts.concepts.available, false);
  assert.equal(firstSource.concepts.length, 0);
  assert.equal(firstSource.focus.label, "Pipeline focus");
  assert.equal(firstSource.focus.target, `source:${urlA}`);
  assert.equal(firstSource.focus.sequence, 7);
  assert.ok(firstSource.edges.some((edge) =>
    edge.from === `source:${urlA}` && edge.to === "stage:source-support" && edge.kind === "source-evidence"));
  assert.equal(firstSource.edges.some((edge) =>
    edge.from.startsWith("source:") && edge.to === "stage:competitive-positioning"), false);

  const blocked = deriveSwarmState(strategy, { cursorSequence: 8 });
  const sourceB = blocked.sources.find((item) => item.url === urlB);
  assert.ok(sourceB);
  assert.equal(sourceB.status, "blocked");
  assert.equal(sourceB.isArrival, false);
  assert.equal(sourceB.title, null);
  assert.equal(sourceB.excerpt, null);
  assert.equal(sourceB.receipt, null);
  assert.match(sourceB.reason, /timed out/);
  assert.equal(blocked.sources.filter((item) => item.isArrival).length, 1);
  assert.equal(blocked.focus.target, `source:${urlB}`);

  const skipped = deriveSwarmState(strategy, { cursorSequence: 9 });
  const sourceC = skipped.sources.find((item) => item.url === urlC);
  assert.equal(sourceC.status, "skipped");
  assert.equal(sourceC.isArrival, false);
  assert.match(sourceC.reason, /allowed source list/);

  const sourceDone = deriveSwarmState(strategy, { cursorSequence: 10 });
  assert.equal(sourceDone.stages.find((stage) => stage.key === "source-support").state, "partial");
  assert.equal(sourceDone.activeStage, null);
  assert.equal(sourceDone.lastCompletedStage.key, "source-support");
  assert.equal(sourceDone.running, true);
  assert.match(sourceDone.phaseLabel, /Running/);

  const conceptsStarted = deriveSwarmState(strategy, { cursorSequence: 15 });
  assert.equal(conceptsStarted.stages.find((stage) => stage.key === "campaign-concepts").state, "running");
  assert.equal(conceptsStarted.artifacts.concepts.available, false);
  assert.equal(conceptsStarted.concepts.length, 0);
  assert.equal(conceptsStarted.focus.target, "stage:campaign-concepts");

  const conceptsReady = deriveSwarmState(strategy, { cursorSequence: 16 });
  assert.equal(conceptsReady.artifacts.concepts.available, true);
  assert.equal(conceptsReady.artifacts.concepts.stale, false);
  assert.equal(conceptsReady.concepts.length, 3);
  assert.deepEqual(conceptsReady.concepts.map((concept) => concept.id), ["concept-1", "concept-2", "concept-3"]);
  assert.equal(conceptsReady.concepts.find((concept) => concept.selected).id, "concept-1");
  assert.equal(conceptsReady.concepts.find((concept) => concept.selected).selectionSource, "recommendation-default");
  for (const id of ["concept-1", "concept-2", "concept-3"]) {
    assert.ok(conceptsReady.edges.some((edge) =>
      edge.from === "stage:campaign-concepts" && edge.to === `concept:${id}` && edge.kind === "concept"));
    assert.ok(conceptsReady.edges.some((edge) =>
      edge.from === `source:${urlA}` && edge.to === `concept:${id}` && edge.kind === "source-ref"));
  }
  assert.equal(conceptsReady.edges.some((edge) =>
    edge.from === `source:${urlB}` && edge.kind === "source-ref"), false);
  assert.equal(conceptsReady.edges.some((edge) =>
    edge.from.startsWith("source:") && edge.to === "stage:competitive-positioning"), false);

  const done = deriveSwarmState(strategy, { cursorSequence: 23 });
  assert.equal(done.running, false);
  assert.equal(done.status, "partial");
  assert.equal(done.activeStage, null);
  assert.equal(done.lastCompletedStage.key, "measurement-plan");
  assert.equal(done.focus.target, "stage:measurement-plan");
  assert.equal(done.atLiveEdge, true);

  const live = deriveSwarmState(strategy);
  assert.equal(live.atLiveEdge, true);
  assert.equal(live.artifactsStale, false);
  assert.equal(live.concepts.length, 3);
});

test("Swarm reducer hides current mutable artifacts during replay when later edits exist", () => {
  const strategy = makeStrategy({ withEdits: true });

  const beforeEdits = deriveSwarmState(strategy, { cursorSequence: 16 });
  assert.equal(beforeEdits.artifacts.concepts.available, true);
  assert.equal(beforeEdits.artifacts.concepts.stale, true);
  assert.equal(beforeEdits.artifactsStale, true);
  assert.equal(beforeEdits.concepts.length, 0);
  assert.ok(beforeEdits.notices.some((notice) => /later edits|hidden|replay/i.test(notice)));

  const afterSelect = deriveSwarmState(strategy, { cursorSequence: 24 });
  assert.equal(afterSelect.artifacts.concepts.stale, true);
  assert.equal(afterSelect.concepts.length, 0);

  const afterEdit = deriveSwarmState(strategy, { cursorSequence: 25 });
  assert.equal(afterEdit.artifacts.concepts.stale, false);
  assert.equal(afterEdit.concepts.length, 3);
  assert.equal(afterEdit.concepts.find((concept) => concept.selected).id, "concept-2");
  assert.equal(afterEdit.concepts.find((concept) => concept.selected).selectionSource, "founder");

  const live = deriveSwarmState(strategy);
  assert.equal(live.atLiveEdge, true);
  assert.equal(live.artifactsStale, false);
  assert.equal(live.concepts.find((concept) => concept.selected).id, "concept-2");
});

test("server retrieval accepts the bounded 512 KiB default and extracts main/article paragraph evidence", async () => {
  assert.equal(MAX_SOURCE_BYTES, 512 * 1024);
  const html = largeOfficialPage();
  const htmlBytes = Buffer.byteLength(html);
  assert.ok(htmlBytes > 256 * 1024, `fixture must exceed the old 256 KiB cap (got ${htmlBytes})`);
  assert.ok(htmlBytes < 512 * 1024, `fixture must fit the new 512 KiB cap (got ${htmlBytes})`);

  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const fake = fakeHtmlRequest(html);
  const fetched = await retrievePublicSource(urlA, { lookup, request: fake.request, timeoutMs: 1000 });
  assert.equal(fetched.status, "fetched");
  assert.equal(fetched.title, "Nexus quickstart");
  assert.equal(fetched.receipt.bytes, htmlBytes);
  assert.equal(fetched.receipt.httpStatus, 200);
  assert.match(fetched.excerpt, /Install Nexus and connect it to your project/);
  assert.match(fetched.excerpt, /Run the first command to verify the connection/);
  assert.doesNotMatch(fetched.excerpt, /Docs Home|Pricing Login|Copyright Fireworks|tracker/i);
  assert.equal(fetched.receipt.validated, undefined);
  assert.equal(fake.calls.length, 1);

  const fallbackHtml = `<html><head><title>Rules</title></head><body>` +
    `<nav>Home Rules Submit</nav>` +
    `<div><p>Build something useful before the deadline.</p><p>Submit your entry with a public link.</p></div>` +
    `<footer>Footer furniture</footer></body></html>`;
  const fallback = await retrievePublicSource(urlB, {
    lookup,
    request: fakeHtmlRequest(fallbackHtml).request,
    timeoutMs: 1000,
  });
  assert.equal(fallback.status, "fetched");
  assert.match(fallback.excerpt, /Build something useful before the deadline/);
  assert.match(fallback.excerpt, /Submit your entry with a public link/);
  assert.doesNotMatch(fallback.excerpt, /Home Rules Submit|Footer furniture/);

  const oversized = await retrievePublicSource(urlA, {
    lookup,
    request: fakeHtmlRequest("a".repeat(512 * 1024 + 1)).request,
    timeoutMs: 1000,
  });
  assert.equal(oversized.status, "blocked");
  assert.match(oversized.reason, /download limit/);
});

test("a request-backed strategy run through createApp stores the 326729-byte-class source and its paragraph excerpt", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-swarm-source-"));
  const dbPath = join(folder, "workspace.sqlite");
  const html = largeOfficialPage();
  const htmlBytes = Buffer.byteLength(html);
  const fake = fakeHtmlRequest(html);
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const retrieveSource = (url, options) => retrievePublicSource(url, {
    ...options,
    lookup,
    request: fake.request,
  });
  const app = createApp({ dbPath, origin, retrieveSource });
  t.after(async () => {
    app.close();
    await rm(folder, { recursive: true });
  });

  await call(app, origin, "/api/profile", "POST", profile, 201);
  const created = await call(app, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources: [urlA],
  }, 201);

  const complete = await waitFor(app, `/api/strategies/${created.id}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
  assert.equal(complete.sources.fetched, 1);
  const item = complete.sources.items[0];
  assert.equal(item.status, "fetched");
  assert.equal(item.receipt.bytes, htmlBytes);
  assert.ok(item.receipt.bytes > 256 * 1024);
  assert.match(item.excerpt, /Install Nexus and connect it to your project/);
  assert.match(item.excerpt, /Run the first command to verify the connection/);
  assert.doesNotMatch(item.excerpt, /Docs Home|Pricing Login|Copyright Fireworks|tracker|tracker/i);
  assert.ok(complete.events.some((event) => event.type === "source.fetched" && event.url === urlA));
});
