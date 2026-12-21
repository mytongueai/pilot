import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../server.mjs";

const ownerOrigin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";
const IG = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0";
const TIKTOK = "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Mobile Safari/537.36 musical_ly_2025.1";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";

async function request(app, origin, path, method = "GET", data, headers = {}) {
  return app.fetch(new Request(origin + path, {
    method,
    headers: {
      ...(data === undefined ? {} : { "content-type": "application/json", origin }),
      ...headers,
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  }));
}

test("events record views and clicks with app and device, and the owner funnel counts views, clicks and leads per ref", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-funnel-"));
  const dbPath = join(folder, "workspace.sqlite");
  const owner = createApp({ dbPath, origin: ownerOrigin, betaOrigin });
  const pub = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => { pub.close(); owner.close(); await rm(folder, { recursive: true }); });

  await request(owner, ownerOrigin, "/api/profile", "POST", {
    product: "Studio Ledger", audience: "technical founders", voice: "direct",
    sourceUrl: "https://example.org/studio-ledger", claim: "Studio Ledger records launch decisions.", confirmed: true,
  });
  const campaign = await (await request(owner, ownerOrigin, "/api/campaigns", "POST", {
    note: "I can build the release faster than I can explain it.", goal: "Recruit beta founders.", cta: "Request beta access.",
  })).json();
  const xA = campaign.variants.find(({ channel, label }) => channel === "x" && label === "A");
  await request(owner, ownerOrigin, `/api/variants/${xA.id}/approve`, "POST", { revision: xA.revision });
  const pack = await (await request(owner, ownerOrigin, `/api/campaigns/${campaign.id}/export`)).json();
  const ref = new URL(pack.variants[0].betaUrl).searchParams.get("ref");

  const get = (path, ua) => pub.fetch(new Request(betaOrigin + path, { headers: { "user-agent": ua }, redirect: "manual" }));
  assert.equal((await get(`/f/eric?r=${ref}`, IG)).status, 200);
  assert.equal((await get(`/f/eric?r=${ref}`, IG)).status, 200);
  assert.equal((await get(`/f/eric?r=otherpost`, TIKTOK)).status, 200);
  assert.equal((await get(`/f/eric`, CHROME)).status, 200);
  assert.equal((await get(`/r/${ref}`, IG)).status, 302);
  assert.equal((await get(`/r/${ref}`, IG)).status, 302);
  assert.equal((await get(`/r/otherpost`, TIKTOK)).status, 302);
  const signup = await request(pub, betaOrigin, "/api/beta", "POST", { email: "lead@example.org", consent: true, attribution: ref }, { "sec-fetch-site": "same-origin" });
  assert.equal(signup.status, 201);

  const funnelRes = await request(owner, ownerOrigin, "/api/founder-page/funnel");
  assert.equal(funnelRes.status, 200);
  const funnel = await funnelRes.json();
  assert.deepEqual(funnel.total, { views: 4, clicks: 3, leads: 1 });
  const byRef = new Map(funnel.byRef.map((r) => [r.ref, r]));
  assert.equal(byRef.get(ref).views, 2);
  assert.equal(byRef.get(ref).clicks, 2);
  assert.equal(byRef.get(ref).leads, 1);
  assert.equal(byRef.get(ref).channel, "x");
  assert.equal(byRef.get(ref).clickRate, 1);
  assert.equal(byRef.get(ref).leadRate, 0.5);
  assert.equal(byRef.get("otherpost").views, 1);
  assert.equal(byRef.get("otherpost").clicks, 1);
  assert.equal(byRef.get("otherpost").leads, 0);
  assert.equal(byRef.get("direct").views, 1);
  assert.equal(byRef.get("direct").clicks, 0);
  assert.equal(byRef.get("direct").clickRate, 0);
  assert.equal(byRef.get("direct").leadRate, null);
  assert.equal(funnel.apps.Instagram, 4);
  assert.equal(funnel.apps.TikTok, 2);
  assert.equal(funnel.apps.Browser, 1);
  assert.equal(funnel.devices.mobile, 6);
  assert.equal(funnel.devices.desktop, 1);

  const stats = await (await request(owner, ownerOrigin, "/api/founder-page/stats")).json();
  assert.deepEqual(stats, { views: 4, clicks: 3 });

  const db = new DatabaseSync(dbPath, { readOnly: true });
  const cols = db.prepare("PRAGMA table_info(events)").all().map((c) => c.name);
  assert.deepEqual(cols, ["id", "type", "slug", "ref", "app", "device", "at"]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events").get().n, 7);
  db.close();

  const publicFunnel = await request(pub, betaOrigin, "/api/founder-page/funnel");
  assert.equal(publicFunnel.status, 404);
});
