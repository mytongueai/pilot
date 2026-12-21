import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4175";
const betaOrigin = "https://beta.example.org";

const canvasText = `Synthetic example.
## 1. The belief
The biggest leak is unscheduled treatment.
## 2. The buyer
An adult holding a big dental estimate.
## 3. The alternative
Another vague quote.
## 4. The proof
Published fees and a line-item review.
## 5. The wedge
A written second look before you book.
## 6. The offer
Send your estimate. Next step: Request a written second look.
## 7. Voice & boundaries
Plain, warm, specific.
## 8. Channels & cadence
Google Business Profile, 3 posts a week.
## 9. The experiment
8 requests in 7 days.`;

async function call(app, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(origin + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }));
  const body = await response.json();
  assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(body)}`);
  return body;
}

async function waitFor(app, path, predicate) {
  for (let index = 0; index < 300; index += 1) {
    const value = await call(app, path);
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out");
}

test("the founder canvas saves, parses and stays owner-only", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-canvas-"));
  const dbPath = join(folder, "workspace.sqlite");
  const owner = createApp({ dbPath, origin });
  const publicApp = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => { publicApp.close(); owner.close(); await rm(folder, { recursive: true, force: true }); });

  const empty = await call(owner, "/api/canvas");
  assert.equal(empty.text, "");
  assert.equal(empty.canvas, null);

  const saved = await call(owner, "/api/canvas", "POST", { text: canvasText }, 201);
  assert.equal(saved.canvas.ready, true);
  assert.equal(saved.canvas.blocks.length, 9);
  assert.equal(saved.canvas.missing.length, 0);

  const again = await call(owner, "/api/canvas");
  assert.equal(again.text, canvasText);
  assert.equal(again.canvas.ready, true);

  assert.equal((await publicApp.fetch(new Request(betaOrigin + "/api/canvas"))).status, 404);
});

test("campaign results record a target, require approval for a receipt and a receipt for an observation", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-results-"));
  const dbPath = join(folder, "workspace.sqlite");
  const app = createApp({ dbPath, origin, dispatchEnabled: true, executionEnabled: true, campaignEnabled: true });
  t.after(async () => { app.close(); await rm(folder, { recursive: true, force: true }); });

  await call(app, "/api/profile", "POST", {
    product: "Harbor Line Dental",
    audience: "adults holding a big dental estimate",
    voice: "Plain, warm, specific",
    sourceUrl: "https://lrnrai.com/growth-lab",
    claim: "Harbor Line Dental reviews a treatment estimate line by line before you book.",
    confirmed: true,
  }, 201);

  const created = await call(app, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "The biggest leak is unscheduled treatment.",
    offer: "Send your estimate for a written second look.",
    cta: "Request a written second look.",
    sources: [],
  }, 201);
  const strategyId = created.id;
  const complete = await waitFor(app, `/api/strategies/${strategyId}`, (s) => s.status !== "running");
  const selected = await call(app, `/api/strategies/${strategyId}/select`, "POST", {
    revision: complete.revision, conceptId: complete.artifacts.concepts[0].id,
  });
  await call(app, `/api/strategies/${strategyId}/approve`, "POST", { revision: selected.revision });

  const board = `/api/strategies/${strategyId}/campaign-board`;
  const initial = await call(app, board);
  assert.equal(initial.results.receipt, null);
  assert.deepEqual(initial.results.observations, []);

  const target = await call(app, board + "/results", "POST", { type: "target", requests: 8, booked: 2, days: 7 });
  assert.deepEqual(target.results.target, { requests: 8, booked: 2, days: 7 });

  await call(app, board + "/results", "POST", {
    type: "receipt", channel: "x", url: "https://x.com/ericofchong/status/2133451297625936270", publishedAt: "2026-12-17T20:00:00.000Z",
  }, 409);
  await call(app, board + "/results", "POST", {
    type: "observation", asOf: "2026-12-17T20:06:00.000Z", impressions: 10, clicks: 1, requests: 0, booked: 0,
  }, 409);
  await call(app, board + "/results", "POST", { type: "bogus" }, 422);
});
