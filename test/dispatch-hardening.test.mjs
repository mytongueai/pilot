import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4173";
const quickstart = "https://docs.fireworks.ai/nexus/quickstart";
const quickstartExcerpt = "Install Nexus and connect a coding agent to your project.";
const founderObservedAt = "2026-12-15T17:00:00.000Z";
const founderObservation = "Synthetic founder observation: a pilot customer asked about a launch timeline.";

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

test("founder-provided observed why-now keeps its founder date separately as unverified", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-dispatch-hardening-"));
  const dbPath = join(folder, "workspace.sqlite");
  const quickstartBody = `<p>${quickstartExcerpt}</p>`;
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
        bytes: Buffer.byteLength(quickstartBody),
        contentHash: createHash("sha256").update(quickstartBody).digest("hex"),
      },
    },
  };
  const app = createApp({
    dbPath,
    origin,
    dispatchEnabled: true,
    retrieveSource: async (url) => fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." },
  });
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
    sources: [quickstart],
  }, 201);
  const complete = await waitFor(app, `/api/strategies/${created.id}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
  assert.equal(complete.usable, true);
  const strategyId = complete.id;
  const opportunityId = complete.opportunity.id;

  const saved = await call(app, origin, `/api/opportunities/${opportunityId}/why-now`, "POST", {
    revision: complete.revision,
    kind: "observed",
    statement: "A pilot customer mentioned a launch timeline.",
    support: {
      kind: "founder-provided",
      observation: founderObservation,
      observedAt: founderObservedAt,
    },
  });
  const whyNow = saved.decisionAid.whyNow;
  assert.equal(whyNow.kind, "observed");
  assert.equal(whyNow.inferred, false);
  assert.equal(whyNow.deadline, null);
  assert.equal(whyNow.verifiedDate, null);
  assert.ok(whyNow.observedDate, "founder-provided observed why-now should keep its founder-recorded date");
  assert.equal(whyNow.observedDate.date, founderObservedAt);
  assert.equal(whyNow.observedDate.verified, false);
  assert.equal(whyNow.observedDate.basis, "founder-recorded-observation");
  assert.match(whyNow.observedDate.label, /founder-recorded/i);
  assert.equal(whyNow.support.kind, "founder-provided");
  assert.equal(whyNow.support.observation, founderObservation);
  assert.equal(whyNow.support.observedAt, founderObservedAt);

  const opportunity = await call(app, origin, `/api/opportunities/${opportunityId}`);
  assert.equal(opportunity.decisionAid.whyNow.verifiedDate, null);
  assert.equal(opportunity.decisionAid.whyNow.observedDate.date, founderObservedAt);
  assert.equal(opportunity.decisionAid.whyNow.observedDate.verified, false);
  assert.equal(opportunity.decisionAid.whyNow.observedDate.basis, "founder-recorded-observation");

  const strategy = await call(app, origin, `/api/strategies/${strategyId}`);
  assert.equal(strategy.opportunity.decisionAid.whyNow.verifiedDate, null);
  assert.equal(strategy.opportunity.decisionAid.whyNow.observedDate.date, founderObservedAt);
  assert.equal(strategy.opportunity.decisionAid.whyNow.observedDate.verified, false);
  assert.equal(strategy.opportunity.decisionAid.whyNow.observedDate.basis, "founder-recorded-observation");

  const whyEvent = [...strategy.events].reverse().find((event) => event.type === "assessment.why-now");
  assert.ok(whyEvent);
  assert.equal(whyEvent.kind, "observed");
  assert.equal(whyEvent.verifiedDate, null);
  assert.equal(JSON.stringify(whyEvent).includes(founderObservation), false);
});
