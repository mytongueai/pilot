import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const BETA_URL = 'href="/beta"';
const FOUNDERS_URL = 'href="/founders"';
const X_URL = "https://x.com/ericofchong";

test("the links page is served on the owner workspace and the public beta listener, with no scripts, inline styles or external assets", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-links-"));
  const dbPath = join(folder, "workspace.sqlite");
  const ownerOrigin = "http://127.0.0.1:4173";
  const betaOrigin = "https://beta.example.org";
  const owner = createApp({ dbPath, origin: ownerOrigin });
  const publicApp = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => {
    publicApp.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  const page = await owner.fetch(new Request(ownerOrigin + "/links"));
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
  const body = await page.text();
  assert.match(body, /<title>Eric Chong · Links<\/title>/);
  assert.match(body, /Eric Chong/);
  assert.match(body, /Founder\. Building Pilot/);
  assert.match(body, /<!-- Add more links here\. Keep one clear next step at the top\. -->/);
  assert.ok(body.includes(BETA_URL), "links page includes the beta URL");
  assert.ok(body.includes(FOUNDERS_URL), "links page includes the founders URL");
  assert.ok(body.includes(X_URL), "links page includes the X profile URL");
  assert.doesNotMatch(body, /<script/i);
  assert.doesNotMatch(body, /\sstyle=/i);
  assert.doesNotMatch(body, /<link[^>]+https?:/i);
  assert.doesNotMatch(body, /—/);
  assert.doesNotMatch(body, /ts\.net|localhost|fly\.dev|\d+\.\d+\.\d+\.\d+/);

  const publicPage = await publicApp.fetch(new Request(betaOrigin + "/links"));
  assert.equal(publicPage.status, 200);
  assert.match(publicPage.headers.get("content-type") ?? "", /^text\/html/);
  assert.match(await publicPage.text(), /Eric Chong/);
});
