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

test("tracking links: short code redirects to bio default or own homepage, counts clicks, and joins signups, leads and paying goals", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-links-"));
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

  // 1. Own-homepage link: redirects to the founder's site with ref appended.
  const home = (await call(owner, ownerOrigin, "/api/links", "POST", {
    label: "X hero post",
    channel: "x",
    destinationType: "homepage",
    destinationUrl: "https://example.com/launch",
  }, 201)).body;
  assert.match(home.code, /^[a-z0-9-]{3,40}$/);
  assert.equal(home.destinationType, "homepage");
  assert.equal(home.destination, "https://example.com/launch");

  const first = await publicApp.fetch(new Request(`${betaOrigin}/r/${home.code}`, { headers: { "user-agent": "Twitter/1.0 iPhone" } }));
  assert.equal(first.status, 302);
  assert.equal(first.headers.get("location"), `https://example.com/launch?ref=${home.code}`);

  // 2. Bio-default link: redirects to the hosted landing page with ref appended.
  const bio = (await call(owner, ownerOrigin, "/api/links", "POST", {
    label: "Bio link",
    channel: "bio",
    destinationType: "bio",
  }, 201)).body;
  assert.equal(bio.destinationType, "bio");
  assert.equal(bio.destination, "/p/eric-chong");
  const bioRedirect = await publicApp.fetch(new Request(`${betaOrigin}/r/${bio.code}`, { headers: { "user-agent": "Mozilla/5.0" } }));
  assert.equal(bioRedirect.status, 302);
  assert.equal(bioRedirect.headers.get("location"), `${betaOrigin}/p/eric-chong?ref=${bio.code}`);

  // 3. Unknown code keeps the old behaviour: count the click and send to /beta?ref=.
  const legacy = await publicApp.fetch(new Request(`${betaOrigin}/r/legacy-ref-123`));
  assert.equal(legacy.status, 302);
  assert.equal(legacy.headers.get("location"), `${betaOrigin}/beta?ref=legacy-ref-123`);

  // 4. Goals: a signup through the link's ref, then a lead moving to paying / loyal / testimonial.
  await call(publicApp, betaOrigin, "/api/beta", "POST", { email: "buyer@example.org", consent: true, attribution: bio.code }, 201);
  const lead = (await call(owner, ownerOrigin, "/api/leads")).body.leads.find((entry) => entry.email === "buyer@example.org");
  assert.ok(lead, "signup created the lead");
  assert.equal(lead.ref, bio.code, "lead carries the link ref");
  for (const status of ["paying", "loyal", "testimonial"]) {
    await call(owner, ownerOrigin, `/api/leads/${lead.id}/events`, "POST", { type: "status", status });
  }
  // Link codes are accepted as beta attribution refs even though they are not export refs.
  const secondBioClick = await publicApp.fetch(new Request(`${betaOrigin}/r/${bio.code}`, { headers: { "user-agent": "LinkedInApp" } }));
  assert.equal(secondBioClick.status, 302);

  // 5. Owner view: per-link clicks, signups, leads and goal counts.
  const { body: links } = await call(owner, ownerOrigin, "/api/links");
  const bioRow = links.links.find((entry) => entry.code === bio.code);
  assert.ok(bioRow, "bio link listed");
  assert.equal(bioRow.clicks, 2, "two clicks recorded for the bio link");
  assert.equal(bioRow.signups, 1, "one signup attributed to the bio link");
  assert.equal(bioRow.leads, 1, "one lead attributed to the bio link");
  assert.equal(bioRow.goals.signup, 1);
  assert.equal(bioRow.goals.lead, 1);
  assert.equal(bioRow.goals.purchase, 1);
  assert.equal(bioRow.goals.loyal, 1);
  assert.equal(bioRow.goals.testimonial, 1);
  const homeRow = links.links.find((entry) => entry.code === home.code);
  assert.equal(homeRow.clicks, 1);
  assert.equal(homeRow.signups, 0);
  // Unknown refs keep appearing as unattributed rows so nothing is hidden.
  assert.ok(links.links.some((entry) => entry.code === "legacy-ref-123" && entry.clicks === 1));
});
