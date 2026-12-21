import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

test("the public listener serves a sales page at / and an offer page at /sprint, and the beta page carries the offer", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-sales-"));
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

  const home = await publicApp.fetch(new Request(betaOrigin + "/", { redirect: "manual" }));
  assert.equal(home.status, 200, "public / must serve the sales page, not redirect to /demo");
  assert.match(home.headers.get("content-type") ?? "", /^text\/html/);
  const homeBody = await home.text();
  assert.match(homeBody, /You shipped the product/);
  assert.match(homeBody, /Founding Builder review/);
  assert.match(homeBody, /\$99 \/ month/);
  assert.match(homeBody, /href="\/sprint"/);
  assert.match(homeBody, /href="\/beta"/);
  assert.match(homeBody, /href="\/demo"/);
  assert.match(homeBody, /href="\/founders"/);
  assert.doesNotMatch(homeBody, /<script/i);
  assert.doesNotMatch(homeBody, /\sstyle=/i);
  assert.doesNotMatch(homeBody, /<link[^>]+https?:/i);

  const sprint = await publicApp.fetch(new Request(betaOrigin + "/sprint"));
  assert.equal(sprint.status, 200);
  assert.match(sprint.headers.get("content-type") ?? "", /^text\/html/);
  const sprintBody = await sprint.text();
  assert.match(sprintBody, /Founding Builder review/);
  assert.match(sprintBody, /5 founding seats/);
  assert.match(sprintBody, /14-day refund/);
  assert.match(sprintBody, /href="\/beta"/);
  assert.doesNotMatch(sprintBody, /<script/i);
  assert.doesNotMatch(sprintBody, /\sstyle=/i);

  const beta = await publicApp.fetch(new Request(betaOrigin + "/beta"));
  assert.equal(beta.status, 200);
  const betaBody = await beta.text();
  assert.match(betaBody, /<title>Pilot · early access<\/title>/);
  assert.match(betaBody, /Founding Builder review/);
  assert.match(betaBody, /href="\/p\/pilot"/);
  assert.match(betaBody, /id="beta-form"/);

  const demo = await publicApp.fetch(new Request(betaOrigin + "/demo"));
  assert.equal(demo.status, 200);

  const ownerHome = await owner.fetch(new Request(ownerOrigin + "/"));
  assert.equal(ownerHome.status, 200);
  const ownerBody = await ownerHome.text();
  assert.match(ownerBody, /workspace\.js/, "owner / must keep serving the private workspace shell");
  assert.doesNotMatch(ownerBody, /Founding Builder review/);

  const signup = await publicApp.fetch(new Request(betaOrigin + "/api/beta", {
    method: "POST",
    headers: { "content-type": "application/json", origin: betaOrigin, "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ email: "founder@example.com", consent: true }),
  }));
  assert.equal(signup.status, 201);
});
