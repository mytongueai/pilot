import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const ownerOrigin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";

function parseCsv(input) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === "\"" && input[index + 1] === "\"") {
        field += "\"";
        index += 1;
      } else if (character === "\"") {
        quoted = false;
      } else {
        field += character;
      }
      continue;
    }
    if (character === "\"") {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" && field.endsWith("\r")) {
      field = field.slice(0, -1);
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((entry) => entry.length !== 1 || entry[0] !== "");
}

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

test("the owner can download consented beta requests as safely escaped CSV, but no public listener can", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-beta-export-"));
  const dbPath = join(folder, "workspace.sqlite");
  const options = { dbPath, origin: ownerOrigin, betaOrigin };
  const owner = createApp(options);
  const betaIntake = createApp({ ...options, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => {
    betaIntake.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  const profile = await request(owner, ownerOrigin, "/api/profile", "POST", {
    product: "Studio Ledger",
    audience: "technical founders",
    voice: "direct",
    sourceUrl: "https://example.org/studio-ledger",
    claim: "Studio Ledger records launch decisions.",
    confirmed: true,
  });
  assert.equal(profile.status, 201);
  const campaignResponse = await request(owner, ownerOrigin, "/api/campaigns", "POST", {
    note: "I can build the release faster than I can explain it.",
    goal: "Recruit beta founders.",
    cta: "Request beta access.",
  });
  assert.equal(campaignResponse.status, 201);
  const campaign = await campaignResponse.json();
  const xA = campaign.variants.find(({ channel, label }) => channel === "x" && label === "A");
  const approval = await request(owner, ownerOrigin, `/api/variants/${xA.id}/approve`, "POST", {
    revision: xA.revision,
  });
  assert.equal(approval.status, 200);
  const exportResponse = await request(owner, ownerOrigin, `/api/campaigns/${campaign.id}/export`);
  assert.equal(exportResponse.status, 200);
  const pack = await exportResponse.json();
  const ref = new URL(pack.variants[0].betaUrl).searchParams.get("ref");

  const attributed = await request(betaIntake, betaOrigin, "/api/beta", "POST", {
    email: "=2+2@example.org",
    consent: true,
    attribution: ref,
  }, { "sec-fetch-site": "same-origin" });
  assert.equal(attributed.status, 201);
  const direct = await request(betaIntake, betaOrigin, "/api/beta", "POST", {
    email: "comma,name@example.org",
    consent: true,
  }, { "sec-fetch-site": "same-origin" });
  assert.equal(direct.status, 201);

  const summaryResponse = await request(owner, ownerOrigin, `/api/campaigns/${campaign.id}/summary`);
  const summaryText = await summaryResponse.text();
  assert.doesNotMatch(summaryText, /=2\+2@example\.org/);
  assert.doesNotMatch(summaryText, /comma,name@example\.org/);

  const csvResponse = await request(owner, ownerOrigin, "/api/beta/requests.csv", "GET", undefined, {
    "sec-fetch-site": "same-origin",
  });
  assert.equal(csvResponse.status, 200);
  assert.match(csvResponse.headers.get("content-type") ?? "", /text\/csv; charset=utf-8/);
  assert.match(
    csvResponse.headers.get("content-disposition") ?? "",
    /^attachment; filename="growth-lab-beta-requests\.csv"$/,
  );
  const csv = await csvResponse.text();
  const records = parseCsv(csv);
  assert.deepEqual(records[0], [
    "email", "consent_at", "campaign_id", "variant_id", "revision", "channel",
  ]);
  const byEmail = new Map(records.slice(1).map((record) => [record[0], record]));
  assert.deepEqual(byEmail.get("'=2+2@example.org"), [
    "'=2+2@example.org",
    byEmail.get("'=2+2@example.org")?.[1],
    campaign.id,
    xA.id,
    xA.revision,
    "x",
  ]);
  assert.ok(byEmail.get("'=2+2@example.org")?.[1]);
  assert.deepEqual(byEmail.get("comma,name@example.org"), [
    "comma,name@example.org",
    byEmail.get("comma,name@example.org")?.[1],
    "", "", "", "",
  ]);
  assert.ok(byEmail.get("comma,name@example.org")?.[1]);
  assert.match(csv, /"comma,name@example\.org"/);

  const publicAttempt = await request(betaIntake, betaOrigin, "/api/beta/requests.csv", "GET", undefined, {
    "sec-fetch-site": "same-origin",
  });
  assert.equal(publicAttempt.status, 404);
  const crossSite = await request(owner, ownerOrigin, "/api/beta/requests.csv", "GET", undefined, {
    "sec-fetch-site": "cross-site",
  });
  assert.equal(crossSite.status, 403);

  const home = await request(owner, ownerOrigin, "/");
  const homeHtml = await home.text();
  assert.match(homeHtml, /href="\/api\/beta\/requests\.csv"/);
  assert.match(homeHtml, /Download consented beta requests/);
  const betaPage = await request(betaIntake, betaOrigin, "/beta", "GET", undefined, {
    "sec-fetch-site": "same-origin",
  });
  const betaHtml = await betaPage.text();
  assert.doesNotMatch(betaHtml, /\/api\/beta\/requests\.csv/);
});
