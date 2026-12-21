import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const ownerOrigin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";

async function request(app, origin, path, method = "GET", data, headers = {}) {
  return app.fetch(new Request(origin + path, {
    method,
    headers: { ...(data === undefined ? {} : { "content-type": "application/json", origin }), ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  }));
}

test("one lead record per relationship: a beta signup becomes a lead, timeline events update status and next action, and the queue buckets leads by next action date", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-leads-"));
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

  const signup = await request(pub, betaOrigin, "/api/beta", "POST", { email: "Lead@Example.org", consent: true, attribution: ref }, { "sec-fetch-site": "same-origin" });
  assert.equal(signup.status, 201);
  const repeat = await request(pub, betaOrigin, "/api/beta", "POST", { email: "lead@example.org", consent: true, attribution: ref }, { "sec-fetch-site": "same-origin" });
  assert.equal(repeat.status, 201);

  let leads = await (await request(owner, ownerOrigin, "/api/leads")).json();
  assert.equal(leads.leads.length, 1);
  const signupLead = leads.leads[0];
  assert.equal(signupLead.email, "lead@example.org");
  assert.equal(signupLead.source, "beta form");
  assert.equal(signupLead.ref, ref);
  assert.equal(signupLead.status, "new");
  assert.equal(signupLead.nextAction, "");
  assert.equal(signupLead.nextActionAt, null);
  const signupDetail = await (await request(owner, ownerOrigin, `/api/leads/${signupLead.id}`)).json();
  assert.equal(signupDetail.timeline.length, 1);
  assert.equal(signupDetail.timeline[0].type, "signup");

  const mayaRes = await request(owner, ownerOrigin, "/api/leads", "POST", {
    name: "Maya R.", source: "reply", ref,
    nextAction: "Reply and book the sprint", nextActionAt: "2026-12-18T17:00:00.000Z",
  });
  assert.equal(mayaRes.status, 201);
  const maya = await mayaRes.json();
  assert.equal(maya.status, "new");
  assert.equal(maya.nextAction, "Reply and book the sprint");
  const mayaDetail = await (await request(owner, ownerOrigin, `/api/leads/${maya.id}`)).json();
  assert.equal(mayaDetail.timeline[0].type, "created");

  const reply = await request(owner, ownerOrigin, `/api/leads/${maya.id}/events`, "POST", {
    type: "reply", detail: "Replied to the launch thread: how much?",
  });
  assert.equal(reply.status, 200);
  assert.equal((await reply.json()).status, "replied");

  const next = await request(owner, ownerOrigin, `/api/leads/${maya.id}/events`, "POST", {
    type: "next_action", nextAction: "Send the reply draft and two times", nextActionAt: "2026-12-18T21:00:00.000Z",
  });
  assert.equal(next.status, 200);
  const afterNext = await next.json();
  assert.equal(afterNext.nextAction, "Send the reply draft and two times");
  assert.equal(afterNext.nextActionAt, "2026-12-18T21:00:00.000Z");

  const booked = await request(owner, ownerOrigin, `/api/leads/${maya.id}/events`, "POST", { type: "status", status: "sprint_booked" });
  assert.equal(booked.status, 200);
  assert.equal((await booked.json()).status, "sprint_booked");

  const overdue = await (await request(owner, ownerOrigin, "/api/leads", "POST", {
    name: "Jonas", source: "dm", nextAction: "Follow up", nextActionAt: "2026-12-17T10:00:00.000Z",
  })).json();
  const upcoming = await (await request(owner, ownerOrigin, "/api/leads", "POST", {
    name: "Priya", source: "reply", nextAction: "Prep the sprint", nextActionAt: "2026-12-20T10:00:00.000Z",
  })).json();

  const queue = await (await request(owner, ownerOrigin, "/api/leads/queue?date=2026-12-18")).json();
  assert.deepEqual(queue.overdue.map((l) => l.id), [overdue.id]);
  assert.deepEqual(queue.today.map((l) => l.id), [maya.id]);
  assert.deepEqual(queue.upcoming.map((l) => l.id), [upcoming.id]);
  assert.deepEqual(queue.unscheduled.map((l) => l.id), [signupLead.id]);

  const detail = await (await request(owner, ownerOrigin, `/api/leads/${maya.id}`)).json();
  assert.deepEqual(detail.timeline.map((e) => e.type), ["created", "reply", "next_action", "status"]);

  const badStatus = await request(owner, ownerOrigin, `/api/leads/${maya.id}/events`, "POST", { type: "status", status: "maybe" });
  assert.equal(badStatus.status, 422);
  const badType = await request(owner, ownerOrigin, `/api/leads/${maya.id}/events`, "POST", { type: "telepathy" });
  assert.equal(badType.status, 422);
  const missing = await request(owner, ownerOrigin, "/api/leads/00000000-0000-0000-0000-000000000000");
  assert.equal(missing.status, 404);
  const noName = await request(owner, ownerOrigin, "/api/leads", "POST", { source: "reply" });
  assert.equal(noName.status, 422);

  const publicLeads = await request(pub, betaOrigin, "/api/leads");
  assert.equal(publicLeads.status, 404);
});

test("a signup from an old or unknown attribution link still succeeds and creates an unattributed lead", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-leads-stale-"));
  const dbPath = join(folder, "workspace.sqlite");
  const owner = createApp({ dbPath, origin: ownerOrigin, betaOrigin });
  const pub = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => { pub.close(); owner.close(); await rm(folder, { recursive: true }); });

  const signup = await request(pub, betaOrigin, "/api/beta", "POST", { email: "stale@example.org", consent: true, attribution: "old-deleted-ref" }, { "sec-fetch-site": "same-origin" });
  assert.equal(signup.status, 201);
  const leads = await (await request(owner, ownerOrigin, "/api/leads")).json();
  assert.equal(leads.leads.length, 1);
  assert.equal(leads.leads[0].email, "stale@example.org");
  assert.equal(leads.leads[0].ref, "");
  assert.equal(leads.leads[0].source, "beta form");
});
