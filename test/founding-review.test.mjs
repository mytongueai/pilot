import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createApp } from "../server.mjs";

test("Pilot public offer, migration and tracked checkout", async t => {
  const dir = mkdtempSync(join(tmpdir(), "pilot-review-"));
  const dbPath = join(dir, "test.sqlite");
  const origin = "http://127.0.0.1:4173", betaOrigin = "https://gopilot.online";
  const owner = createApp({ dbPath, origin, betaOrigin });
  const pub = createApp({ dbPath, origin: betaOrigin, betaOrigin, publicOnly:true, betaIntake:true });
  const old = process.env.PAYMENT_LINK;
  delete process.env.PAYMENT_LINK;
  t.after(() => {
    if (old === undefined) delete process.env.PAYMENT_LINK;
    else process.env.PAYMENT_LINK = old;
    pub.close(); owner.close(); rmSync(dir,{recursive:true});
  });
  const get = async (path,status=200) => {
    const res = await pub.fetch(new Request(new URL(path,betaOrigin)));
    assert.equal(res.status,status,path);
    assert.equal(res.headers.has("set-cookie"),false);
    return res;
  };
  async function api(path,data) {
    const res = await owner.fetch(new Request(origin+"/api/"+path,data && {
      method:"POST", headers:{origin,"content-type":"application/json"},body:JSON.stringify(data)
    }));
    assert.ok(res.ok,path);
    return res.json();
  }
  await api("profile",{product:"Eric Chong",audience:"founders and builders",voice:"Plain first person",confirmed:true,
    sourceUrl:"https://example.org/source",claim:"Synthetic profile for a test.",handles:{x:"ericofchong"}});
  const x = [..."abcdefg"].map(c=>"post-"+c).concat("reply-method","reply-router");
  for (const code of x) await api("links",{code,label:"Original "+code,channel:"x"});
  const seed = new URL("../deploy/seed-pilot.mjs",import.meta.url);
  if (existsSync(seed)) for(let i=0;i<2;i++) execFileSync(process.execPath,[seed.pathname,dbPath]);
  const html = await (await get("/p/pilot")).text();
  assert.match(html,/<title>Pilot · early access<\/title>/);
  const db = new DatabaseSync(dbPath);
  assert.equal(JSON.parse(db.prepare("SELECT data FROM profiles WHERE id=1").get().data).product,"Pilot");
  db.close();
  assert.equal((await api("settings")).founderName,"Eric Chong");
  assert.match(html,/Eric Chong/);
  assert.match(html,/Reply to book · \$99 \/ month/);
  assert.doesNotMatch(html,/Same tokens|Fireworks|Opus|n=1/);
  console.log("1 Pilot title, confirmed product and founder OK");
  const codes = [...x,"facebook-vibe-coding","reddit","luma","discord","hackernews"];
  for (const code of codes) {
    const loc = (await get("/r/"+code,302)).headers.get("location");
    assert.equal(loc,betaOrigin+"/p/pilot?ref="+code);
    await get(loc);
  }
  const {links} = await api("links");
  assert.equal(links.length,14);
  for (const code of codes) {
    const row = links.find(l=>l.code===code);
    assert.ok(row.label && row.channel && row.clicks===1 && row.destinationType==="bio",code);
    if(x.includes(code)) assert.equal(row.label,"Original "+code);
  }
  console.log("2 all 14 redirects, refs, labels, channels and clicks OK");
  for (const path of ["/","/beta","/p/pilot","/p/eric-chong","/pricing","/sprint","/privacy","/links","/founders","/f/eric","/demo"]) {
    const body = await (await get(path)).text();
    if (["/beta","/p/pilot","/pricing","/sprint"].includes(path)) {
      assert.match(body,/Founding Builder review/);
      assert.match(body,/\$99/);
    }
    assert.doesNotMatch(body,/Launch Sprint|\$299|First 3|Growth Lab|unlock|πlot|analytics|attribution platform|AI content engine|89% cheaper|—/i);
    assert.doesNotMatch(body,/<(?:script|img|iframe)[^>]+src=["'](?:https?:|\/\/)/i);
  }
  console.log("3 + 4 offer and copy checks OK");
  for(const query of ["","?a=b"]) {
    process.env.PAYMENT_LINK="https://buy.stripe.com/test_fixture"+query;
    for(const path of ["/p/pilot","/p/eric-chong","/"]) {
      const body = await (await get(path+"?ref=post-a")).text();
      assert.ok(body.replaceAll("&amp;","&").includes('href="'+process.env.PAYMENT_LINK+(query?"&":"?")+"client_reference_id=post-a\""),path);
    }
  }
  console.log("5 checkout, alias, existing query and fallback OK");
  for(const path of ["/api/profile","/api/links","/api/beta/requests.csv","/settings","/home"]) await get(path,404);
  console.log("7 no cookies or external scripts/pixels, owner routes 404");
});
