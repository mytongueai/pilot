import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const ownerOrigin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";
const sourceUrl = "https://docs.fireworks.ai/nexus/quickstart";

async function call(app, origin, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(origin + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }));
  const type = response.headers.get("content-type") ?? "";
  const body = type.includes("application/json") ? await response.json() : await response.text();
  assert.equal(response.status, expected, `${method} ${path}: ${typeof body === "string" ? body.slice(0, 200) : JSON.stringify(body)}`);
  return { body, response };
}

test("per-slot links are created idempotently from the launch plan and the owner links screen shows the goal ladder", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-links-admin-"));
  const dbPath = join(folder, "workspace.sqlite");
  const owner = createApp({ dbPath, origin: ownerOrigin, betaOrigin, dispatchEnabled: true, executionEnabled: true, campaignEnabled: true });
  const publicApp = createApp({ dbPath, origin: betaOrigin, betaOrigin, publicOnly: true, betaIntake: true, dispatchEnabled: true, executionEnabled: true, campaignEnabled: true });
  t.after(async () => {
    publicApp.close();
    owner.close();
    await rm(folder, { recursive: true, force: true });
  });
  await call(owner, ownerOrigin, "/api/profile", "POST", {
    product: "Eric Chong",
    audience: "founders and builders",
    voice: "First-person founder voice.",
    sourceUrl,
    claim: "Eric Chong is building Pilot, the growth system that launched itself.",
    handles: { x: "ericofchong" },
    confirmed: true,
  }, 201);

  const slots = [
    { slot: 1, name: "Post A, the hero" },
    { slot: 2, name: "Method reply" },
    { slot: 6, name: "Post F, carousel lead-in" },
  ];
  const first = (await call(owner, ownerOrigin, "/api/links/from-plan", "POST", { slots }, 201)).body;
  assert.deepEqual(first.links.map((link) => link.code), ["post-a", "reply-method", "post-f"]);
  for (const link of first.links) {
    assert.equal(link.destinationType, "bio");
    assert.equal(link.destination, "/p/eric-chong");
    assert.equal(link.channel, "x");
  }
  // Idempotent: a second call reuses the same codes and adds nothing.
  const second = (await call(owner, ownerOrigin, "/api/links/from-plan", "POST", { slots }, 201)).body;
  assert.deepEqual(second.links.map((link) => link.code), ["post-a", "reply-method", "post-f"]);
  const all = (await call(owner, ownerOrigin, "/api/links")).body.links;
  assert.equal(all.filter((link) => link.code.startsWith("post-") || link.code === "reply-method").length, 3, "no duplicate links");

  // The slot link redirects to the bio page with ref.
  const redirect = await publicApp.fetch(new Request(`${betaOrigin}/r/post-a`));
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), `${betaOrigin}/p/eric-chong?ref=post-a`);
  await call(publicApp, betaOrigin, "/api/beta", "POST", { email: "slot-buyer@example.org", consent: true, attribution: "post-a" }, 201);

  // Owner links screen: table with clicks, signups, leads and the goals ladder.
  const screen = (await call(owner, ownerOrigin, "/links-admin")).body;
  assert.match(screen, /<title>Links · Pilot<\/title>/);
  assert.match(screen, /post-a/);
  assert.match(screen, /Post A, the hero/);
  for (const heading of ["Clicks", "Signups", "Leads", "Purchase", "Loyal", "Testimonial"]) {
    assert.match(screen, new RegExp(heading), `column ${heading}`);
  }
  const row = /<tr[^>]*data-code="post-a"[\s\S]*?<\/tr>/.exec(screen)?.[0] ?? "";
  assert.match(row, /data-goal="click">1</, "post-a shows 1 click");
  assert.match(row, /data-goal="signup">1</, "post-a shows 1 signup");
  assert.match(row, /data-goal="lead">1</, "post-a shows 1 lead");
  assert.doesNotMatch(screen, /<script(?![^>]*src=)/i, "no inline scripts");
  await call(publicApp, betaOrigin, "/links-admin", "GET", undefined, 404);
});
