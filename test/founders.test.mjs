import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

test("the Founding Builders page is served on the owner workspace and the public beta listener, names Eric Chong as 001", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-founders-"));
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

  const page = await owner.fetch(new Request(ownerOrigin + "/founders"));
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
  const body = await page.text();
  assert.match(body, /Founding Builders/);
  assert.match(body, /Eric Chong/);
  assert.match(body, /001/);
  assert.match(body, /Made with Pilot/);
  assert.match(body, /https:\/\/x\.com\/ericofchong\/status\/2133451297625936270/);
  assert.match(body, /href="\/beta"/);
  assert.doesNotMatch(body, /ts\.net|localhost|fly\.dev|\d+\.\d+\.\d+\.\d+/);
  assert.doesNotMatch(body, /<script/i);
  assert.doesNotMatch(body, /\sstyle=/i);
  assert.doesNotMatch(body, /<link[^>]+https?:/i);

  const publicPage = await publicApp.fetch(new Request(betaOrigin + "/founders"));
  assert.equal(publicPage.status, 200);
  assert.match(publicPage.headers.get("content-type") ?? "", /^text\/html/);
  assert.match(await publicPage.text(), /Founding Builders/);
});
