import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

test("a draft with wording the brand never publishes cannot be approved or handed out for posting", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "pilot-blocked-"));
  const dbPath = join(folder, "workspace.sqlite");
  const ownerOrigin = "http://127.0.0.1:4173";
  const betaOrigin = "https://beta.example.org";
  const owner = createApp({ dbPath, origin: ownerOrigin, betaOrigin });
  const publicApp = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => {
    publicApp.close();
    owner.close();
    await rm(folder, { recursive: true });
  });
  async function request(app, origin, path, method = "GET", data) {
    return app.fetch(new Request(origin + path, {
      method,
      headers: { "content-type": "application/json", origin },
      body: data ? JSON.stringify(data) : undefined,
    }));
  }
  const send = (path, method, data) => request(owner, ownerOrigin, path, method, data);

  assert.equal((await send("/api/profile", "POST", {
    product: "Studio Notes", audience: "founders", voice: "direct", confirmed: true,
    sourceUrl: "https://example.org/studio", claim: "Studio Notes collects launch decisions.",
  })).status, 201);

  const saved = await send("/api/settings", "POST", { blockedPhrases: ["Miracle cure", "  cure all ", "miracle cure"] });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).blockedPhrases, ["Miracle cure", "cure all"]);
  assert.deepEqual((await (await send("/api/settings")).json()).blockedPhrases, ["Miracle cure", "cure all"]);
  assert.equal((await send("/api/settings", "POST", { blockedPhrases: ["!!!"] })).status, 422);

  const campaign = await (await send("/api/campaigns", "POST", {
    note: "I kept losing the decisions about launch day.", goal: "Recruit testers", cta: "Request access.",
  })).json();
  const [first] = campaign.variants;

  const risky = await (await send(`/api/variants/${first.id}`, "PATCH", {
    revision: first.revision, hook: "Launch day needs no MIRACLE-cure, just notes.",
  })).json();
  const refused = await send(`/api/variants/${risky.id}/approve`, "POST", { revision: risky.revision });
  assert.equal(refused.status, 422);
  assert.match((await refused.json()).error, /Miracle cure/);
  const still = (await (await send(`/api/campaigns/${campaign.id}`)).json()).variants.find(({ id }) => id === first.id);
  assert.equal(still.status, "pending");

  const clean = await (await send(`/api/variants/${first.id}`, "PATCH", {
    revision: risky.revision, hook: "Keep launch decisions secure all week.",
  })).json();
  const approved = await send(`/api/variants/${clean.id}/approve`, "POST", { revision: clean.revision });
  assert.equal(approved.status, 200);
  assert.equal((await send(`/api/campaigns/${campaign.id}/export`)).status, 200);

  assert.equal((await send("/api/settings", "POST", { blockedPhrases: ["Miracle cure", "launch decisions"] })).status, 200);
  const held = await send(`/api/campaigns/${campaign.id}/export`);
  assert.equal(held.status, 409);
  assert.match((await held.json()).error, /launch decisions/);

  const outside = await request(publicApp, betaOrigin, "/api/settings");
  assert.notEqual(outside.status, 200);
  assert.doesNotMatch(await outside.text(), /Miracle cure/i);
});
