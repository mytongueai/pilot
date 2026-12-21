import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

test("an approved X draft opens a composer with an attributed public beta link while the public site keeps the workspace private", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-launch-"));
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
  const profile = await request(owner, ownerOrigin, "/api/profile", "POST", {
    product: "Studio Notes", audience: "founders", voice: "direct", confirmed: true,
    sourceUrl: "https://example.org/studio", claim: "Studio Notes collects launch decisions.",
  });
  assert.equal(profile.status, 201);
  const campaign = await (await request(owner, ownerOrigin, "/api/campaigns", "POST", {
    note: "I kept losing the decisions about launch day.", goal: "Recruit testers", cta: "Request access.",
  })).json();
  const [a] = campaign.variants;
  const approval = await request(owner, ownerOrigin, `/api/variants/${a.id}/approve`, "POST", { revision: a.revision });
  assert.equal(approval.status, 200);
  const { variants: [draft] } = await (await request(owner, ownerOrigin, `/api/campaigns/${campaign.id}/export`)).json();
  const beta = new URL(draft.betaUrl);
  assert.equal(beta.origin, betaOrigin);
  const composer = new URL(draft.composerUrl);
  assert.equal(composer.origin, "https://x.com");
  assert.equal(composer.pathname, "/intent/tweet");
  assert.equal(composer.searchParams.get("text"), [a.hook, a.body, a.cta].join("\n\n"));
  assert.equal(composer.searchParams.get("url"), beta.href);

  assert.equal((await request(publicApp, betaOrigin, "/api/workspace")).status, 404);
  assert.equal((await request(publicApp, betaOrigin, `${beta.pathname}${beta.search}`)).status, 200);
  assert.equal((await request(publicApp, betaOrigin, "/api/beta", "POST", {
    email: "future-founder@example.org", consent: true, attribution: beta.searchParams.get("ref"),
  })).status, 201);

  const summary = await (await request(owner, ownerOrigin, `/api/campaigns/${campaign.id}/summary`)).json();
  assert.equal(summary.rows[0].optIns, 1);
  assert.doesNotMatch(JSON.stringify(summary), /future-founder@example\.org/);
});
