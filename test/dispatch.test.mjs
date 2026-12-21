import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import * as swarmModule from "../public/swarm.js";

const origin = "http://127.0.0.1:4173";
const publicOrigin = "https://beta.example.org";
const quickstart = "https://docs.fireworks.ai/nexus/quickstart";
const rules = "https://ultra-fast-buildathon.fireworks.ai/rules";
const blockedUrl = "https://lrnrai.com/growth-lab";
const unlisted = "https://unlisted.example.net/research";
const digest = (value) => createHash("sha256").update(value).digest("hex");

const profile = {
  product: "Pilot",
  audience: "technical founders preparing a first launch",
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};

function sourceFixtures() {
  const quickstartBody = "<p>Install Nexus and connect a coding agent to your project.</p>";
  const rulesBody = "<p>Build something useful before the deadline and submit your entry with a public link.</p>";
  return {
    [quickstart]: {
      status: "fetched",
      title: "Nexus quickstart",
      excerpt: "Install Nexus and connect a coding agent to your project.",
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
      excerpt: "Build something useful before the deadline and submit your entry with a public link.",
      receipt: {
        url: rules,
        fetchedAt: "2026-12-17T08:00:01.000Z",
        httpStatus: 200,
        contentType: "text/html; charset=utf-8",
        bytes: Buffer.byteLength(rulesBody),
        contentHash: digest(rulesBody),
      },
    },
    [blockedUrl]: {
      status: "blocked",
      reason: "Synthetic fixture: the source request timed out.",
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

test("flag off keeps classic campaign, strategy and public boundaries unchanged and adds no dispatch boundary", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-dispatch-off-"));
  const dbPath = join(folder, "workspace.sqlite");
  const fixtures = sourceFixtures();
  const calls = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const retrieveSource = async (url) => {
    calls.push(url);
    if (url === quickstart) await gate;
    return fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." };
  };
  const owner = createApp({ dbPath, origin, retrieveSource });
  const beta = createApp({ dbPath, origin: publicOrigin, publicOnly: true, betaIntake: true, retrieveSource });
  t.after(async () => {
    release?.();
    beta.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  for (const path of ["/", "/factory", "/demo"]) {
    const html = await text(owner, origin, path);
    assert.doesNotMatch(html, /dispatch\.css|dispatch\.js|data-dispatch="on"/);
  }
  await call(owner, origin, "/dispatch.css", "GET", undefined, 404);
  await call(owner, origin, "/dispatch.js", "GET", undefined, 404);

  await call(owner, origin, "/api/profile", "POST", profile, 201);
  const campaign = await call(owner, origin, "/api/campaigns", "POST", {
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    goal: "Find three founders to test the release.",
    cta: "Request beta access.",
  }, 201);
  const [draft] = campaign.variants;
  await call(owner, origin, `/api/variants/${draft.id}/approve`, "POST", { revision: draft.revision });
  const pack = await call(owner, origin, `/api/campaigns/${campaign.id}/export`);
  assert.equal(pack.delivery, "manual");
  assert.equal(pack.variants.length, 1);

  const first = await call(owner, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources: [quickstart, rules],
  }, 201);
  const second = await call(owner, origin, "/api/strategies", "POST", {
    objective: "validate-demand",
    note: "A second legacy run should not be blocked while the first is active.",
    cta: "Join the test.",
    sources: [unlisted],
  }, 201);
  assert.ok(second.id);
  release();
  const firstDone = await waitFor(owner, `/api/strategies/${first.id}`, (strategy) => strategy.status !== "running");
  const secondDone = await waitFor(owner, `/api/strategies/${second.id}`, (strategy) => strategy.status !== "running");
  assert.equal(firstDone.status, "complete");
  assert.equal(secondDone.status, "blocked");

  for (const strategy of [firstDone, secondDone]) {
    assert.equal(strategy.events.some((event) => ["source.requested", "evidence.added", "strategy.ready"].includes(event.type)), false);
    await call(owner, origin, `/api/strategies/${strategy.id}/events`, "GET", undefined, 404);
    await call(owner, origin, `/api/strategies/${strategy.id}/cancel`, "POST", {}, 404);
  }
  await call(beta, publicOrigin, `/api/strategies/${first.id}/events`, "GET", undefined, 404);
  assert.doesNotMatch(await text(beta, publicOrigin, "/demo"), /dispatch\.css|data-dispatch="on"/);
});

test("flag on applies Dispatch styling, home/Factory URL-first cue and keeps public beta boundary closed", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-dispatch-shell-"));
  const dbPath = join(folder, "workspace.sqlite");
  const fixtures = sourceFixtures();
  const retrieveSource = async (url) => fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." };
  const owner = createApp({ dbPath, origin, dispatchEnabled: true, retrieveSource });
  const beta = createApp({ dbPath, origin: publicOrigin, publicOnly: true, betaIntake: true, dispatchEnabled: true, retrieveSource });
  t.after(async () => {
    beta.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  const home = await text(owner, origin, "/");
  assert.match(home, /data-dispatch="on"/);
  assert.match(home, /href="\/dispatch\.css"/);
  assert.match(home, /src="\/dispatch\.js"/);
  assert.match(home, /id="dispatch-cue"/);
  assert.match(home, /id="dispatch-product-url"/);
  assert.match(home, /name="productUrl"/);
  assert.match(home, /id="dispatch-cue-link"/);
  assert.match(home, /id="profile-form"/);
  assert.match(home, /id="campaign-form"/);

  const factory = await text(owner, origin, "/factory");
  assert.match(factory, /data-dispatch="on"/);
  assert.match(factory, /href="\/dispatch\.css"/);
  assert.match(factory, /src="\/dispatch\.js"/);
  assert.match(factory, /id="dispatch-product-url-field"/);
  assert.match(factory, /name="productUrlConsent"/);
  assert.match(factory, /id="swarm"/);
  assert.match(factory, /id="cancel-strategy"/);

  const cssResponse = await owner.fetch(new Request(`${origin}/dispatch.css`));
  assert.equal(cssResponse.status, 200);
  assert.match(cssResponse.headers.get("content-type"), /text\/css/);
  const css = await cssResponse.text();
  for (const token of ["#F6F3EA", "#141716", "#FF521B", "#B83309", "#111716", "#1B2421"]) {
    assert.ok(css.includes(token), `dispatch.css should include ${token}`);
  }
  assert.match(css, /html\[data-dispatch="on"\]/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /\.swarm-panel/);

  const jsResponse = await owner.fetch(new Request(`${origin}/dispatch.js`));
  assert.equal(jsResponse.status, 200);
  assert.match(jsResponse.headers.get("content-type"), /javascript/);
  const js = await jsResponse.text();
  assert.match(js, /dispatch-product-url/);
  assert.match(js, /dispatch-cue/);

  const demo = await text(beta, publicOrigin, "/demo");
  assert.match(demo, /data-dispatch="on"/);
  assert.match(demo, /href="\/dispatch\.css"/);
  assert.doesNotMatch(demo, /dispatch\.js/);
  const betaPage = await text(beta, publicOrigin, "/beta");
  assert.match(betaPage, /data-dispatch="on"/);
  assert.match(betaPage, /href="\/dispatch\.css"/);
  assert.doesNotMatch(betaPage, /dispatch\.js/);
  assert.equal((await beta.fetch(new Request(`${publicOrigin}/dispatch.css`))).status, 200);

  for (const path of [
    "/factory",
    "/factory.js",
    "/swarm.js",
    "/swarm.css",
    "/api/strategies",
    "/api/strategies/11111111-1111-4111-8111-111111111111/events",
    "/api/strategies/11111111-1111-4111-8111-111111111111/cancel",
  ]) {
    const response = await beta.fetch(new Request(`${publicOrigin}${path}`));
    assert.equal(response.status, 404, path);
  }
  assert.equal((await beta.fetch(new Request(`${publicOrigin}/dispatch.js`))).status, 404);

  await call(owner, origin, "/api/profile", "POST", profile, 201);
  const campaign = await call(owner, origin, "/api/campaigns", "POST", {
    note: "Flag-on classic campaign still works.",
    goal: "Recruit testers",
    cta: "Request beta access.",
  }, 201);
  const [draft] = campaign.variants;
  await call(owner, origin, `/api/variants/${draft.id}/approve`, "POST", { revision: draft.revision });
  const pack = await call(owner, origin, `/api/campaigns/${campaign.id}/export`);
  assert.equal(pack.delivery, "manual");
});

test("flag on emits real source requests, evidence/opportunity/strategy links, one active run with explicit cancel, validated paging and read-only replay", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-dispatch-boundary-"));
  const dbPath = join(folder, "workspace.sqlite");
  const fixtures = sourceFixtures();
  const calls = [];
  let gate = null;
  let releaseGate = null;
  const retrieveSource = async (url, options) => {
    calls.push({ url, hasSignal: Boolean(options?.signal) });
    if (gate && url === quickstart) await gate;
    return fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." };
  };
  const owner = createApp({ dbPath, origin, dispatchEnabled: true, retrieveSource });
  t.after(async () => {
    releaseGate?.();
    owner.close();
    await rm(folder, { recursive: true });
  });

  await call(owner, origin, "/api/profile", "POST", profile, 201);

  await call(owner, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    cta: "Request beta access.",
    productUrl: quickstart,
  }, 422);
  assert.equal(calls.length, 0);

  gate = new Promise((resolve) => { releaseGate = resolve; });
  const runA = await call(owner, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "A run that will be explicitly cancelled while its first retrieval is in flight.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    productUrl: quickstart,
    productUrlConsent: true,
    sources: [rules, unlisted],
  }, 201);
  assert.equal(runA.status, "running");
  assert.equal(runA.productUrl.url, quickstart);
  assert.equal(runA.productUrl.consent, true);

  const activeA = await waitFor(owner, `/api/strategies/${runA.id}`, (strategy) => strategy.events.some((event) => event.type === "source.requested"));
  const requestedEvent = activeA.events.find((event) => event.type === "source.requested");
  assert.equal(requestedEvent.url, quickstart);
  assert.equal(requestedEvent.taskId, "source-support");
  assert.match(requestedEvent.sourceId, /^src_/);
  assert.equal(activeA.events.some((event) => event.type === "source.fetched"), false);

  await call(owner, origin, "/api/strategies", "POST", {
    objective: "validate-demand",
    note: "A second run must be blocked while one Dispatch research run is active.",
    cta: "Join the test.",
    sources: [rules],
  }, 409);

  const callsBeforeCancel = calls.length;
  const cancelled = await call(owner, origin, `/api/strategies/${runA.id}/cancel`, "POST", {});
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.usable, false);
  assert.ok(cancelled.cancelledAt);
  assert.ok(cancelled.events.some((event) => event.type === "source.requested" && event.url === quickstart));
  assert.ok(cancelled.events.some((event) => event.type === "strategy.cancelled"));
  assert.equal(cancelled.events.some((event) => event.type === "strategy.completed"), false);
  releaseGate();
  gate = null;
  await new Promise((resolve) => setTimeout(resolve, 40));
  const stillCancelled = await call(owner, origin, `/api/strategies/${runA.id}`);
  assert.equal(stillCancelled.status, "cancelled");
  assert.equal(calls.length, callsBeforeCancel, "cancel must not trigger an automatic retry");

  const callsBeforeB = calls.length;
  const runB = await call(owner, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    productUrl: quickstart,
    productUrlConsent: true,
    sources: [quickstart, rules, blockedUrl, unlisted],
  }, 201);
  assert.equal(runB.status, "running");
  const complete = await waitFor(owner, `/api/strategies/${runB.id}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "partial");
  assert.equal(complete.usable, true);
  assert.equal(complete.productUrl.url, quickstart);
  assert.equal(complete.productUrl.host, "docs.fireworks.ai");
  assert.equal(complete.productUrl.allowed, true);
  assert.equal(complete.productUrl.consent, true);
  assert.equal(complete.sources.total, 4);
  assert.equal(complete.sources.fetched, 2);
  assert.equal(complete.sources.blocked, 1);
  assert.equal(complete.sources.skipped, 1);
  const itemUrls = complete.sources.items.map((item) => item.url);
  assert.deepEqual([...new Set(itemUrls)], [quickstart, rules, blockedUrl, unlisted]);
  assert.equal(complete.sources.items.find((item) => item.url === quickstart).requestedAs, "product-url");
  const runBCalls = calls.slice(callsBeforeB).map((entry) => entry.url);
  assert.equal(runBCalls.filter((url) => url === quickstart).length, 1);
  assert.equal(runBCalls.filter((url) => url === rules).length, 1);
  assert.equal(runBCalls.filter((url) => url === blockedUrl).length, 1);
  assert.equal(runBCalls.filter((url) => url === unlisted).length, 0);

  const events = complete.events;
  const requested = events.filter((event) => event.type === "source.requested");
  assert.deepEqual(requested.map((event) => event.url).sort(), [quickstart, rules, blockedUrl].sort());
  assert.equal(requested.some((event) => event.url === unlisted), false);
  const fetchedEvents = events.filter((event) => event.type === "source.fetched");
  assert.equal(fetchedEvents.length, 2);
  const quickstartFetched = fetchedEvents.find((event) => event.url === quickstart);
  assert.equal(quickstartFetched.title, "Nexus quickstart");
  assert.match(quickstartFetched.excerpt, /Install Nexus/);
  assert.ok(quickstartFetched.retrievedAt);
  assert.equal(quickstartFetched.provenance.untrusted, true);
  assert.equal(quickstartFetched.provenance.url, quickstart);
  assert.match(quickstartFetched.provenance.receipt.contentHash, /^[a-f0-9]{64}$/);
  const blockedEvent = events.find((event) => event.type === "source.blocked" && event.url === blockedUrl);
  assert.match(blockedEvent.reason, /timed out/i);
  assert.equal(blockedEvent.excerpt, undefined);
  assert.equal(blockedEvent.provenance.untrusted, true);
  const skippedEvent = events.find((event) => event.type === "source.skipped" && event.url === unlisted);
  assert.match(skippedEvent.reason, /allowed source list/i);
  assert.equal(skippedEvent.excerpt, undefined);
  assert.equal(skippedEvent.provenance.untrusted, true);

  const evidenceEvents = events.filter((event) => event.type === "evidence.added");
  assert.equal(evidenceEvents.length, 2);
  for (const event of evidenceEvents) {
    assert.match(event.evidenceId, /^ev_/);
    assert.equal(event.taskId, "source-support");
    assert.equal(event.classification, "claim");
    assert.equal(event.provenance.untrusted, true);
    assert.equal(event.sourceIds.length, 1);
    assert.match(event.sourceIds[0], /^src_/);
    assert.ok(event.summary.length > 0);
  }
  assert.equal(evidenceEvents.some((event) => event.sourceUrls.includes(blockedUrl) || event.sourceUrls.includes(unlisted)), false);
  const evidenceIds = evidenceEvents.map((event) => event.evidenceId).sort();

  const opportunityEvent = events.find((event) => event.type === "opportunity.created");
  assert.deepEqual([...opportunityEvent.evidenceIds].sort(), evidenceIds);
  assert.ok(opportunityEvent.summary);
  assert.ok(opportunityEvent.whyNow);
  assert.match(opportunityEvent.limitations, /context only|not proven|hypothesis/i);

  const readyEvent = events.find((event) => event.type === "strategy.ready");
  assert.equal(readyEvent.strategyId, complete.id);
  assert.equal(readyEvent.opportunityId, complete.opportunity.id);
  assert.deepEqual([...readyEvent.evidenceIds].sort(), evidenceIds);
  assert.equal(readyEvent.revision, complete.revision);
  assert.equal(readyEvent.conceptIds.length, 3);
  assert.ok(readyEvent.artifactRefs.every((ref) => ref.startsWith(`artifact:${complete.id}:`)));
  assert.doesNotMatch(JSON.stringify(events), /"worker"|"percent"|"progress"/i);

  const firstPage = await call(owner, origin, `/api/strategies/${complete.id}/events?limit=2`);
  assert.equal(firstPage.schemaVersion, 1);
  assert.equal(firstPage.runId, complete.id);
  assert.equal(firstPage.mode, "live");
  assert.equal(firstPage.replay, false);
  assert.equal(firstPage.readOnly, false);
  assert.equal(firstPage.total, events.length);
  assert.equal(firstPage.events.length, 2);
  assert.deepEqual(firstPage.events.map((event) => event.seq), [1, 2]);
  assert.equal(firstPage.hasMore, true);
  assert.equal(typeof firstPage.nextCursor, "string");
  for (const event of firstPage.events) {
    assert.equal(event.schemaVersion, 1);
    assert.equal(event.runId, complete.id);
    assert.match(event.eventId, /^evt_/);
    assert.ok(Number.isInteger(event.seq));
    assert.ok(Number.isFinite(Date.parse(event.timestamp)));
    assert.equal(event.mode, "live");
    assert.equal(event.replay, false);
    assert.equal(typeof event.type, "string");
    assert.equal(typeof event.contractType, "string");
    assert.equal(typeof event.payload, "object");
  }
  const repeatedPage = await call(owner, origin, `/api/strategies/${complete.id}/events?limit=2`);
  assert.deepEqual(repeatedPage, firstPage);

  const paged = [];
  let cursor = null;
  let lastPage = null;
  do {
    const query = new URLSearchParams({ limit: "3" });
    if (cursor) query.set("cursor", cursor);
    lastPage = await call(owner, origin, `/api/strategies/${complete.id}/events?${query}`);
    paged.push(...lastPage.events);
    cursor = lastPage.nextCursor;
  } while (lastPage.hasMore);
  assert.equal(paged.length, events.length);
  assert.deepEqual(paged.map((event) => event.seq), Array.from({ length: events.length }, (_, index) => index + 1));
  assert.equal(new Set(paged.map((event) => event.eventId)).size, events.length);
  const stableTail = await call(
    owner,
    origin,
    `/api/strategies/${complete.id}/events?cursor=${encodeURIComponent(lastPage.nextCursor)}&limit=3`,
  );
  assert.equal(stableTail.events.length, 0);
  assert.equal(stableTail.hasMore, false);
  assert.equal(stableTail.nextCursor, lastPage.nextCursor);

  await call(owner, origin, `/api/strategies/${complete.id}/events?cursor=not-a-cursor`, "GET", undefined, 422);
  const runAPage = await call(owner, origin, `/api/strategies/${runA.id}/events?limit=1`);
  await call(
    owner,
    origin,
    `/api/strategies/${complete.id}/events?cursor=${encodeURIComponent(runAPage.nextCursor)}`,
    "GET",
    undefined,
    422,
  );
  const decoded = JSON.parse(Buffer.from(firstPage.nextCursor, "base64url").toString("utf8"));
  decoded.seq = events.length + 5;
  const futureCursor = Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url");
  await call(
    owner,
    origin,
    `/api/strategies/${complete.id}/events?cursor=${encodeURIComponent(futureCursor)}`,
    "GET",
    undefined,
    422,
  );

  const callsBeforeReplay = calls.length;
  const replay = await call(owner, origin, `/api/strategies/${complete.id}/events?mode=replay&limit=100`);
  assert.equal(replay.mode, "replay");
  assert.equal(replay.replay, true);
  assert.equal(replay.readOnly, true);
  assert.match(replay.label, /replay/i);
  assert.match(replay.label, /read-only/i);
  assert.equal(replay.events.length, events.length);
  assert.ok(replay.events.every((event) => event.replay === true && event.readOnly === true && event.mode === "live"));
  assert.deepEqual(replay.events.map((event) => event.seq), paged.map((event) => event.seq));
  assert.deepEqual(replay.events.map((event) => event.eventId), paged.map((event) => event.eventId));
  await call(owner, origin, `/api/strategies/${complete.id}/events`, "POST", {}, 404);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.length, callsBeforeReplay);
  const afterReplay = await call(owner, origin, `/api/strategies/${complete.id}`);
  assert.equal(afterReplay.status, "partial");
  assert.equal(afterReplay.events.length, events.length);

  const requestedSeq = events.find((event) => event.type === "source.requested" && event.url === quickstart).sequence;
  const atRequested = swarmModule.deriveSwarmState(complete, { cursorSequence: requestedSeq });
  const pendingSource = atRequested.sources.find((source) => source.url === quickstart);
  assert.ok(pendingSource);
  assert.equal(pendingSource.status, "requested");
  assert.equal(pendingSource.isArrival, false);
  assert.equal(pendingSource.title, null);
  assert.equal(pendingSource.excerpt, null);
  assert.equal(atRequested.requestedSourceCount >= 1, true);
  assert.equal(
    atRequested.edges.some((edge) => edge.from === `source:${quickstart}` && edge.kind === "source-evidence"),
    false,
  );

  const fetchedSeq = events.find((event) => event.type === "source.fetched" && event.url === quickstart).sequence;
  const atFetched = swarmModule.deriveSwarmState(complete, { cursorSequence: fetchedSeq });
  const arrivedSource = atFetched.sources.find((source) => source.url === quickstart);
  assert.equal(arrivedSource.status, "fetched");
  assert.equal(arrivedSource.isArrival, true);
  assert.equal(arrivedSource.title, "Nexus quickstart");
  assert.match(arrivedSource.excerpt, /Install Nexus/);
  assert.ok(atFetched.edges.some((edge) =>
    edge.from === `source:${quickstart}` && edge.to === "stage:source-support" && edge.kind === "source-evidence"));

  const skippedSeq = events.find((event) => event.type === "source.skipped" && event.url === unlisted).sequence;
  const atSkipped = swarmModule.deriveSwarmState(complete, { cursorSequence: skippedSeq });
  const skippedSource = atSkipped.sources.find((source) => source.url === unlisted);
  assert.equal(skippedSource.status, "skipped");
  assert.equal(skippedSource.isArrival, false);
  assert.equal(skippedSource.excerpt, null);

  const live = swarmModule.deriveSwarmState(complete);
  assert.equal(live.atLiveEdge, true);
  assert.equal(live.sources.length, 4);
  assert.equal(live.concepts.length, 3);

  assert.equal(swarmModule.replayIsReadOnly("replay", { dispatchEnabled: true }), true);
  assert.equal(swarmModule.replayIsReadOnly("live", { dispatchEnabled: true }), false);
  assert.equal(swarmModule.replayIsReadOnly("replay", { dispatchEnabled: false }), false);

  const selected = await call(owner, origin, `/api/strategies/${complete.id}/select`, "POST", {
    revision: complete.revision,
    conceptId: complete.artifacts.concepts[1].id,
  });
  assert.equal(selected.selection.selectionSource, "founder");
  const approved = await call(owner, origin, `/api/strategies/${complete.id}/approve`, "POST", {
    revision: selected.revision,
  });
  assert.ok(approved.approval.campaignId);
  assert.match(approved.approval.reviewUrl, /#review$/);
  const campaign = await call(owner, origin, `/api/campaigns/${approved.approval.campaignId}`);
  assert.equal(campaign.variants.length, 6);
  const [firstDraft] = campaign.variants;
  const approvedDraft = await call(owner, origin, `/api/variants/${firstDraft.id}/approve`, "POST", {
    revision: firstDraft.revision,
  });
  assert.equal(approvedDraft.status, "approved");
  const afterDraft = await call(owner, origin, `/api/strategies/${complete.id}`);
  assert.ok(afterDraft.timestamps.firstDraftApprovedAt);
});

test("enabling Dispatch later normalizes prior persisted events without fabricating source.requested markers", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-dispatch-prior-"));
  const dbPath = join(folder, "workspace.sqlite");
  const fixtures = sourceFixtures();
  const retrieveSource = async (url) => fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." };
  let app = createApp({ dbPath, origin, retrieveSource });
  t.after(async () => {
    app.close();
    await rm(folder, { recursive: true });
  });
  await call(app, origin, "/api/profile", "POST", profile, 201);
  const created = await call(app, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "A legacy run recorded before Dispatch was enabled.",
    cta: "Request beta access.",
    sources: [quickstart],
  }, 201);
  const legacy = await waitFor(app, `/api/strategies/${created.id}`, (strategy) => strategy.status !== "running");
  assert.equal(legacy.status, "complete");
  assert.equal(legacy.events.some((event) => event.type === "source.requested"), false);
  app.close();
  app = createApp({ dbPath, origin, dispatchEnabled: true, retrieveSource });
  const reread = await call(app, origin, `/api/strategies/${created.id}`);
  assert.equal(reread.events.some((event) => event.type === "source.requested"), false);
  const page = await call(app, origin, `/api/strategies/${created.id}/events?limit=100`);
  assert.equal(page.events.some((event) => event.type === "source.requested" || event.contractType === "source.requested"), false);
  assert.equal(page.events.some((event) => event.type === "source.fetched" && event.contractType === "source.retrieved"), true);
  assert.equal(page.total, legacy.events.length);
});
