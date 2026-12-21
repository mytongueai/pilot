import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4173";

async function campaignPair(request) {
  const profile = {
    product: "Window Proof",
    audience: "technical founders",
    voice: "direct",
    sourceUrl: "https://example.org/window-proof",
    claim: "Window Proof records founder launch lessons.",
    confirmed: true,
  };
  await request("/api/profile", "POST", profile, 201);
  const campaign = await request("/api/campaigns", "POST", {
    note: "I can build a launch fast, but I do not know which opening earns attention.",
    goal: "Recruit three founders for a test.",
    cta: "Request beta access.",
  }, 201);
  const x = campaign.variants.filter(({ channel }) => channel === "x");
  for (const variant of x) {
    await request(`/api/variants/${variant.id}/approve`, "POST", { revision: variant.revision });
  }
  return { campaign, x };
}

async function recordPair(request, campaign, x, publication, observation, sequence) {
  const { variants } = await request(`/api/campaigns/${campaign.id}/export`);
  assert.deepEqual(variants.map(({ id }) => id), x.map(({ id }) => id));
  for (const [index, variant] of x.entries()) {
    await request("/api/receipts", "POST", {
      variantId: variant.id,
      revision: variant.revision,
      url: `https://x.com/example/status/100000000${sequence}${index}`,
      publishedAt: publication[index],
    }, 201);
    await request("/api/observations", "POST", {
      variantId: variant.id,
      revision: variant.revision,
      url: `https://x.com/example/status/100000000${sequence}${index}`,
      impressions: 100,
      clicks: index,
      asOf: observation[index],
    }, 201);
  }
  return request(`/api/campaigns/${campaign.id}/summary`);
}

test("matched learning compares elapsed time after publication, not wall-clock times", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-learning-"));
  const app = createApp({ dbPath: join(folder, "workspace.sqlite"), origin });
  t.after(async () => {
    app.close();
    await rm(folder, { recursive: true });
  });
  async function request(path, method = "GET", payload, expected = 200) {
    const response = await app.fetch(new Request(origin + path, {
      method,
      headers: payload === undefined ? {} : {
        "content-type": "application/json",
        origin,
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }));
    assert.equal(response.status, expected, `${method} ${path}`);
    return response.json();
  }

  const { campaign, x } = await campaignPair(request);
  const matched = await recordPair(
    request,
    campaign,
    x,
    ["2026-12-16T17:00:00Z", "2026-12-16T19:00:00Z"],
    ["2026-12-16T23:00:00Z", "2026-12-17T01:00:00Z"],
    10,
  );
  assert.match(matched.nextTest, /matched organic observations/i);
  assert.match(matched.nextTest, /same elapsed time after publication/i);
  assert.doesNotMatch(matched.nextTest, /observation times differ/i);

  const { campaign: second, x: secondX } = await campaignPair(request);
  const unmatched = await recordPair(
    request,
    second,
    secondX,
    ["2026-12-16T17:00:00Z", "2026-12-16T17:00:00Z"],
    ["2026-12-16T18:00:00Z", "2026-12-16T23:00:00Z"],
    20,
  );
  assert.match(unmatched.nextTest, /elapsed observation windows differ/i);
  assert.match(unmatched.nextTest, /not comparable/i);
});
