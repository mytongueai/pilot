import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4173";
const profile = {
  product: "Proofboard",
  audience: "technical founders preparing a first public launch",
  voice: "plain and practical",
  sourceUrl: "https://example.org/proofboard",
  claim: "Proofboard turns a founder note into a reviewable campaign.",
  confirmed: true,
};
const input = {
  note: "I can build a release fast, but translating it into a useful story still takes me hours.",
  goal: "Find three founders willing to test the first release.",
  cta: "Request beta access.",
};

async function openWorkspace(t) {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-test-"));
  const options = { dbPath: join(folder, "workspace.sqlite"), origin };
  let app = createApp(options);
  t.after(async () => {
    app.close();
    await rm(folder, { recursive: true });
  });
  return {
    restart() {
      app.close();
      app = createApp(options);
    },
    async request(path, method = "GET", payload, expected = 200, headers = {}) {
      const response = await app.fetch(new Request(origin + path, {
        method,
        headers: payload === undefined ? headers : {
          "content-type": "application/json",
          origin,
          ...headers,
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      }));
      assert.equal(response.status, expected, `${method} ${path}`);
      return response.headers.get("content-type")?.includes("application/json")
        ? response.json()
        : response.text();
    },
  };
}

async function makeCampaign(request) {
  await request("/api/profile", "POST", profile, 201);
  return request("/api/campaigns", "POST", input, 201);
}

function approve(request, variant, expected = 200) {
  return request(`/api/variants/${variant.id}/approve`, "POST", { revision: variant.revision }, expected);
}

test("founder creates a sourced three-channel experiment and exports only current approved drafts after restart", async (t) => {
  const workspace = await openWorkspace(t);
  const { request } = workspace;
  await request("/api/profile", "POST", { ...profile, confirmed: false }, 422);
  const campaign = await makeCampaign(request);

  assert.equal(campaign.generation, "offline");
  assert.equal(campaign.variable, "hook");
  assert.equal(campaign.source.url, profile.sourceUrl);
  assert.equal(campaign.source.claim, profile.claim);
  assert.deepEqual([...new Set(campaign.variants.map((variant) => variant.channel))], ["x", "linkedin", "tiktok"]);
  for (const channel of ["x", "linkedin", "tiktok"]) {
    const [a, b] = campaign.variants.filter((variant) => variant.channel === channel);
    assert.notEqual(a.hook, b.hook);
    assert.equal(a.body, b.body);
    assert.equal(a.cta, b.cta);
    assert.equal(a.sourceId, campaign.source.id);
    assert.equal(b.sourceId, campaign.source.id);
    assert.equal(b.status, "pending");
  }

  const [a] = campaign.variants;
  const exportPath = `/api/campaigns/${campaign.id}/export`;
  await request(exportPath, "GET", undefined, 409);
  await approve(request, a);
  const exported = await request(exportPath);
  assert.deepEqual(exported.variants.map(({ id, revision }) => ({ id, revision })), [{ id: a.id, revision: a.revision }]);
  assert.equal(exported.delivery, "manual");
  workspace.restart();
  assert.deepEqual(await request(exportPath), exported);

  const updated = await request(`/api/variants/${a.id}`, "PATCH", { revision: a.revision, hook: "What happens after launch day?" });
  assert.equal(updated.status, "pending");
  assert.notEqual(updated.revision, a.revision);
  await approve(request, a, 409);
  await request(exportPath, "GET", undefined, 409);
  await approve(request, updated);
  assert.equal((await request(exportPath)).variants[0].hook, updated.hook);
});

test("measured zero stays distinct from missing and beta consent attributes a signup once to an exported revision", async (t) => {
  const { request } = await openWorkspace(t);
  const campaign = await makeCampaign(request);
  const [a, b] = campaign.variants;
  const summaryPath = `/api/campaigns/${campaign.id}/summary`;
  const exportPath = `/api/campaigns/${campaign.id}/export`;

  await approve(request, a);
  const { variants: [exported] } = await request(exportPath);
  const link = new URL(exported.betaUrl);
  const signup = {
    email: "founder@example.org",
    consent: true,
    attribution: link.searchParams.get("ref"),
  };
  assert.equal(link.searchParams.get("utm_source"), "x");
  await request("/api/beta", "POST", { ...signup, consent: false }, 422);
  await request("/api/beta", "POST", signup, 201);
  await request("/api/beta", "POST", { ...signup, email: "Founder@Example.org" }, 200);

  const observation = {
    variantId: a.id,
    revision: a.revision,
    url: "https://x.com/example/status/1234567890",
    impressions: 20,
    clicks: 0,
    asOf: "2026-12-16T18:00:00Z",
  };
  await request("/api/observations", "POST", { ...observation, impressions: 0, clicks: 1 }, 422);
  await request("/api/observations", "POST", { ...observation, variantId: b.id, revision: b.revision }, 409);
  await request("/api/observations", "POST", observation, 201);
  await request("/api/observations", "POST", observation, 409);

  const summary = await request(summaryPath);
  const measured = summary.rows.find(({ id }) => id === a.id);
  const missing = summary.rows.find(({ id }) => id === b.id);
  assert.equal(measured.observation.clicks, 0);
  assert.equal(measured.clickRate, 0);
  assert.equal(measured.optIns, 1);
  assert.equal(missing.observation, null);
  assert.equal(missing.clickRate, null);
  assert.match(summary.nextTest, /observational/i);
  assert.doesNotMatch(JSON.stringify(summary), /founder@example\.org/);
});

test("the public read-only example never exposes real workspace data or accepts cross-site mutations", async (t) => {
  const { request } = await openWorkspace(t);
  const demo = await request("/demo");
  assert.match(demo, /Sample campaign/);
  assert.match(demo, /Synthetic/);
  const home = await request("/");
  assert.match(home, /Pilot/);
  assert.match(home, /Founder note/);
  await makeCampaign(request);
  assert.doesNotMatch(await request("/demo"), /Proofboard/);
  await request("/api/profile", "POST", profile, 403, { origin: "https://example.net" });
});
