import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const ownerOrigin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";

async function request(app, origin, path, method = "GET", data) {
  return app.fetch(new Request(origin + path, {
    method,
    headers: data === undefined ? {} : { "content-type": "application/json", origin },
    body: data === undefined ? undefined : JSON.stringify(data),
  }));
}

test("the owner pages /home, /queues, /learning and /settings are served owner-only and read the real APIs; /pricing and /privacy are public", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-owner-pages-"));
  const dbPath = join(folder, "workspace.sqlite");
  const owner = createApp({ dbPath, origin: ownerOrigin, betaOrigin });
  const pub = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => { pub.close(); owner.close(); await rm(folder, { recursive: true }); });

  const pages = {
    "/home": ["/home.js", "pinch-strip", "today"],
    "/queues": ["/queues.js", "q-tabs", "queue-list"],
    "/learning": ["/learning.js", "learning-note", "funnel"],
    "/settings": ["/settings.js", "founder-name", "timezone", "blocked-phrases"],
  };
  for (const [path, [script, ...ids]] of Object.entries(pages)) {
    const res = await request(owner, ownerOrigin, path);
    assert.equal(res.status, 200, path + " serves the owner");
    const html = await res.text();
    assert.ok(html.includes(script), path + " loads " + script);
    for (const id of ids) assert.ok(html.includes(`id="${id}"`), path + " has #" + id);
    assert.doesNotMatch(html, /<style/i);
    assert.equal((await request(owner, ownerOrigin, script)).status, 200, script + " served");
    assert.equal((await request(pub, betaOrigin, path)).status, 404, path + " is owner-only");
    assert.equal((await request(pub, betaOrigin, script)).status, 404, script + " is owner-only");
  }
  assert.equal((await request(owner, ownerOrigin, "/app.css")).status, 200);

  for (const path of ["/pricing", "/privacy"]) {
    const res = await request(pub, betaOrigin, path);
    assert.equal(res.status, 200, path + " is public");
    assert.match(res.headers.get("content-type") ?? "", /^text\/html/);
    const html = await res.text();
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /\sstyle=/i);
  }
  const pricing = await (await request(pub, betaOrigin, "/pricing")).text();
  assert.match(pricing, /<b>\$99<\/b>/);
  assert.match(pricing, /Founding Builder review/);
  // Only what is for sale is priced: the plans that are not open yet are off the page.
  assert.doesNotMatch(pricing, /\$49|\$149|\$399|mockup/);
  assert.match(pricing, /\$199/);

  const homeJs = await (await request(owner, ownerOrigin, "/home.js")).text();
  assert.match(homeJs, /\/api\/pinches/);
  assert.match(homeJs, /\/api\/leads\/queue/);
  assert.match(homeJs, /\/api\/founder-page\/funnel/);
  const queuesJs = await (await request(owner, ownerOrigin, "/queues.js")).text();
  assert.match(queuesJs, /\/api\/leads/);
  assert.match(queuesJs, /\/api\/breakthrough-kit/);
  const learningJs = await (await request(owner, ownerOrigin, "/learning.js")).text();
  assert.match(learningJs, /\/api\/founder-page\/funnel/);
  const settingsJs = await (await request(owner, ownerOrigin, "/settings.js")).text();
  assert.match(settingsJs, /\/api\/settings/);

  const defaults = await (await request(owner, ownerOrigin, "/api/settings")).json();
  assert.deepEqual(defaults, { founderName: "", timezone: "America/Los_Angeles", blockedPhrases: [] });
  const saved = await request(owner, ownerOrigin, "/api/settings", "POST", { founderName: "Eric", timezone: "America/New_York" });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { founderName: "Eric", timezone: "America/New_York", blockedPhrases: [] });
  assert.deepEqual(await (await request(owner, ownerOrigin, "/api/settings")).json(), { founderName: "Eric", timezone: "America/New_York", blockedPhrases: [] });
  const bad = await request(owner, ownerOrigin, "/api/settings", "POST", { founderName: 42 });
  assert.equal(bad.status, 422);
  assert.equal((await request(pub, betaOrigin, "/api/settings")).status, 404);
});
