import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const ownerOrigin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";

test("the founder bio page is served publicly, counts a view per ref, the CTA redirect counts a click, and the owner sees both counts", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-founder-page-"));
  const dbPath = join(folder, "workspace.sqlite");
  const owner = createApp({ dbPath, origin: ownerOrigin, betaOrigin });
  const publicApp = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => { publicApp.close(); owner.close(); await rm(folder, { recursive: true }); });

  const before = await (await owner.fetch(new Request(ownerOrigin + "/api/founder-page/stats"))).json();
  assert.deepEqual(before, { views: 0, clicks: 0 });

  const page = await publicApp.fetch(new Request(betaOrigin + "/f/eric?r=ref123"));
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
  const body = await page.text();
  assert.match(body, /Eric Chong/);
  assert.match(body, /Founding Builder/);
  assert.match(body, /001/);
  assert.match(body, /Made with Pilot/);
  assert.match(body, /href="\/r\/ref123"/);
  assert.match(body, /href="\/founder\.css"/);
  assert.match(body, /https:\/\/x\.com\/ericofchong\/status\/2133451297625936270/);
  assert.doesNotMatch(body, /<script/i);
  assert.doesNotMatch(body, /\sstyle=/i);

  const second = await publicApp.fetch(new Request(betaOrigin + "/f/eric?r=ref123"));
  assert.equal(second.status, 200);
  await publicApp.fetch(new Request(betaOrigin + "/f/eric"));

  const mid = await (await owner.fetch(new Request(ownerOrigin + "/api/founder-page/stats"))).json();
  assert.equal(mid.views, 3);
  assert.equal(mid.clicks, 0);

  const click = await publicApp.fetch(new Request(betaOrigin + "/r/ref123", { redirect: "manual" }));
  assert.equal(click.status, 302);
  assert.equal(click.headers.get("location"), betaOrigin + "/beta?ref=ref123");

  const badClick = await publicApp.fetch(new Request(betaOrigin + "/r/%3Cscript%3E", { redirect: "manual" }));
  assert.equal(badClick.status, 404);

  const after = await (await owner.fetch(new Request(ownerOrigin + "/api/founder-page/stats"))).json();
  assert.equal(after.views, 3);
  assert.equal(after.clicks, 1);

  const unknown = await publicApp.fetch(new Request(betaOrigin + "/f/nobody"));
  assert.equal(unknown.status, 404);

  const css = await publicApp.fetch(new Request(betaOrigin + "/founder.css"));
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type") ?? "", /^text\/css/);

  const ownerPage = await owner.fetch(new Request(ownerOrigin + "/f/eric"));
  assert.equal(ownerPage.status, 200);

  const publicStats = await publicApp.fetch(new Request(betaOrigin + "/api/founder-page/stats"));
  assert.equal(publicStats.status, 404);
});
