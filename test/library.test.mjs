import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const origin = "http://127.0.0.1:4173";

test("reuses a saved narrative, keeps source lineage and audit history, and records publication separately from metrics", async (t) => {
  const app = createApp({ dbPath: ":memory:", origin });
  t.after(() => app.close());
  async function call(path, method, body, status = 200) {
    const result = await app.fetch(new Request(origin + path, {
      method,
      headers: { origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    assert.equal(result.status, status, `${method} ${path}`);
    return result.json();
  }

  const profile = {
    product: "Test Studio",
    audience: "founders",
    voice: "plain",
    sourceUrl: "https://example.org/original",
    claim: "Test Studio collects founder notes.",
    confirmed: true,
  };
  const note = "I kept losing the launch decisions we had already made.";
  const goal = "Recruit founders for a test.";
  const cta = "Join the beta.";
  await call("/api/profile", "POST", profile, 201);
  const first = await call("/api/campaigns", "POST", { note, goal, cta }, 201);
  assert.ok(first.lineage.narrativeId);
  await call("/api/profile", "POST", { ...profile, sourceUrl: "https://example.org/new", claim: "A different claim." }, 201);

  const derived = await call("/api/campaigns", "POST", {
    parentId: first.id, goal, cta, additionalChannels: ["instagram", "youtube-shorts"],
  }, 201);
  assert.equal(derived.lineage.parentId, first.id);
  assert.equal(derived.lineage.narrativeId, first.lineage.narrativeId);
  assert.equal(derived.lineage.narrativeRevision, first.lineage.narrativeRevision);
  assert.equal(derived.source.url, profile.sourceUrl);
  assert.equal(derived.note, note);
  assert.deepEqual([...new Set(derived.variants.map(({ channel }) => channel))],
    ["x", "linkedin", "tiktok", "instagram", "youtube-shorts"]);
  assert.ok(derived.variants.find(({ channel }) => channel === "youtube-shorts").body.includes(profile.claim));

  const [variant] = derived.variants;
  await call(`/api/variants/${variant.id}/approve`, "POST", { revision: variant.revision });
  await call(`/api/campaigns/${derived.id}/export`, "GET");
  const receipt = {
    variantId: variant.id,
    revision: variant.revision,
    url: "https://x.com/example/status/1234567891",
    publishedAt: "2026-12-16T17:00:00Z",
  };
  await call("/api/receipts", "POST", receipt, 201);
  const summary = await call(`/api/campaigns/${derived.id}/summary`, "GET");
  const row = summary.rows.find(({ id }) => id === variant.id);
  assert.equal(row.receipt.url, receipt.url);
  assert.equal(row.receipt.verification, "owner-reported");
  assert.equal(row.observation, null);
  assert.equal(row.optIns, 0);

  const changed = await call(`/api/variants/${variant.id}`, "PATCH", { revision: variant.revision, hook: "A revised opener" });
  await call(`/api/variants/${variant.id}/approve`, "POST", { revision: changed.revision });
  const saved = await call(`/api/campaigns/${derived.id}`, "GET");
  assert.deepEqual(saved.approvals.map(({ action, revision }) => [action, revision]), [
    ["approve", variant.revision],
    ["edit", changed.revision],
    ["approve", changed.revision],
  ]);
  const updatedSummary = await call(`/api/campaigns/${derived.id}/summary`, "GET");
  const updated = updatedSummary.rows.find(({ id }) => id === variant.id);
  assert.equal(updated.receipt, null);
  assert.equal(updated.history[0].receipt.url, receipt.url);
});
