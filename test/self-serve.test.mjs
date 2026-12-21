import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { createPlatform } from "../app/platform.mjs";

const origin = "https://pilot.example.org";
const appOrigin = "https://app.pilot.example.org";
const secret = "whsec_test_only";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

test("self-serve: paying emails a one-time sign-in link; one cookie on the app address; customers never see each other; cancelling closes it", async (t) => {
  const clock = { at: Date.now() };
  const now = () => clock.at;
  const mail = [];
  let mailDown = false;
  function signed(event, { key = secret, at = Math.floor(clock.at / 1000) } = {}) {
    const body = JSON.stringify({ created: Math.floor(clock.at / 1000), ...event });
    const v1 = createHmac("sha256", key).update(`${at}.${body}`).digest("hex");
    return new Request(`${origin}/api/stripe/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": `t=${at},v1=${v1}` },
      body,
    });
  }
  const paid = (id, { session, customer, subscription, plan, email, type = "checkout.session.completed" }) => ({
    id,
    type,
    data: { object: { id: session, mode: "subscription", payment_status: "paid", customer, subscription, customer_details: { email }, metadata: plan ? { pilot_plan: plan } : {} } },
  });
  const notice = async (event, options) => (await site.fetch(signed(event, options))).status;

  const folder = await mkdtemp(join(tmpdir(), "pilot-self-serve-"));
  const publicApp = createApp({ dbPath: join(folder, "workspace.sqlite"), origin, betaOrigin: origin, publicOnly: true, betaIntake: true });
  const site = createPlatform({
    app: publicApp,
    createTenantApp: createApp,
    dataDir: join(folder, "tenants"),
    origin,
    appOrigin,
    webhookSecret: secret,
    now,
    sendSignInEmail: async (message) => {
      if (mailDown) throw new Error("the mail service is down");
      mail.push(message);
    },
  });
  t.after(async () => {
    site.close();
    publicApp.close();
    await rm(folder, { recursive: true, force: true });
  });
  const get = (url, cookie) => site.fetch(new Request(url, { headers: cookie ? { cookie } : {} }));
  const send = (url, { method = "POST", cookie, from = appOrigin, type = "application/json", body } = {}) => site.fetch(new Request(url, {
    method,
    headers: { "content-type": type, ...(from ? { origin: from } : {}), ...(cookie ? { cookie } : {}) },
    body,
  }));
  const post = (url, payload, cookie, from = appOrigin) => send(url, { cookie, from, body: JSON.stringify(payload) });
  const form = (url, fields, options = {}) => send(url, { ...options, type: "application/x-www-form-urlencoded", body: new URLSearchParams(fields).toString() });
  function cookieFrom(response, what) {
    const header = response.headers.get("set-cookie") ?? "";
    assert.match(header, /^__Host-pilot_session=[A-Za-z0-9_-]{40,};/, `${what} sets the sign-in cookie`);
    assert.match(header, /; Path=\/(;|$)/);
    assert.match(header, /; HttpOnly(;|$)/);
    assert.match(header, /; Secure(;|$)/);
    assert.match(header, /; SameSite=Lax(;|$)/);
    assert.match(header, /; Max-Age=2592000(;|$)/, "the browser drops the cookie after 30 days");
    assert.doesNotMatch(header, /Domain=/i, "the cookie is tied to the app address only");
    return header.split(";")[0];
  }
  async function signInWith(link, cookie) {
    assert.match(link, new RegExp(`^${appOrigin}/signin/[A-Za-z0-9_-]{40,}$`), "the emailed link opens the app address");
    const response = await form(link, {}, { cookie });
    assert.equal(response.status, 303, "pressing the button on the emailed link signs the founder in");
    assert.equal(response.headers.get("location"), `${appOrigin}/home`);
    return cookieFrom(response, "the emailed sign-in link");
  }
  async function askForLink(email) {
    const before = mail.length;
    const response = await form(`${appOrigin}/signin`, { email });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null);
    return { text: await response.text(), sent: mail.slice(before) };
  }

  // 1. A notice not signed by Stripe opens nothing and emails nobody.
  assert.equal(await notice(paid("evt_forged", { session: "cs_test_forged", customer: "cus_x", subscription: "sub_x", plan: "startup", email: "x@x.example" }), { key: "whsec_wrong" }), 400, "a payment notice with a wrong signature is refused");
  assert.equal(await notice(paid("evt_stale", { session: "cs_test_stale", customer: "cus_x", subscription: "sub_x", plan: "startup", email: "x@x.example" }), { at: Math.floor(clock.at / 1000) - 3600 }), 400, "an old replayed payment notice is refused");
  assert.equal((await get(`${appOrigin}/enter?session_id=cs_test_forged`)).status, 404);
  assert.equal(mail.length, 0);

  // 2. A signed payment opens exactly one workspace and emails one sign-in link, even when Stripe repeats itself.
  const noticeA = paid("evt_a", { session: "cs_test_a", customer: "cus_a", subscription: "sub_a", plan: "startup", email: "Ada@A.example" });
  assert.equal(await notice(noticeA), 200, "a signed payment for a Pilot plan is accepted");
  assert.equal(mail.length, 1, "paying emails one sign-in link");
  assert.equal(mail[0].to, "ada@a.example");
  assert.equal(await notice(noticeA), 200);
  assert.equal(await notice({ ...noticeA, id: "evt_a_again" }), 200);
  assert.equal(mail.length, 1, "the same payment sent again opens nothing more");
  assert.equal(await notice(paid("evt_b", { session: "cs_test_b", customer: "cus_b", subscription: "sub_b", plan: "growth", email: "bo@b.example" })), 200);
  assert.equal(mail.length, 2);
  assert.equal(mail[1].to, "bo@b.example");

  // 3. The page after payment only reports. The payment reference in its address signs nobody in.
  const after = await get(`${appOrigin}/enter?session_id=cs_test_a`);
  assert.equal(after.status, 200);
  assert.equal(after.headers.get("set-cookie"), null, "the payment reference is not a way in");
  assert.equal(after.headers.get("location"), null);
  assert.doesNotMatch(await after.text(), /ada@a\.example|signin\/[A-Za-z0-9_-]{20}/i, "the page shows no address and no link");

  // 4. Opening the emailed link changes nothing (mail scanners open links). Only the button signs in, once.
  const opened = await get(mail[0].link);
  assert.equal(opened.status, 200);
  assert.equal(opened.headers.get("set-cookie"), null, "opening the link does not sign anyone in");
  // Checked in Chrome: under "no-referrer" a form on the page posts with Origin "null" and the button would be refused.
  assert.equal(opened.headers.get("referrer-policy"), "same-origin", "the page lets its own button say where it came from");
  assert.equal((await get(`${appOrigin}/signin`)).headers.get("referrer-policy"), "same-origin");
  assert.match(await opened.text(), /<form method="post"/);
  const planted = await form(mail[0].link, {}, { from: "https://evil.example.com" });
  assert.equal(planted.status, 403, "another site cannot press the button");
  assert.equal(planted.headers.get("set-cookie"), null);
  const a = await signInWith(mail[0].link);
  const reused = await form(mail[0].link, {});
  assert.equal(reused.status, 410, "a sign-in link works once");
  assert.equal(reused.headers.get("set-cookie"), null);
  const b = await signInWith(mail[1].link);
  assert.notEqual(a, b);

  // 5. The Founding Builder review payment (no plan named) opens no workspace and emails nobody.
  assert.equal(await notice(paid("evt_review", { session: "cs_test_review", customer: "cus_r", subscription: "sub_r", email: "rae@r.example" })), 200);
  assert.equal((await get(`${appOrigin}/enter?session_id=cs_test_review`)).status, 404);
  assert.equal(mail.length, 2);

  // 6. The public site never sets a cookie and never serves a workspace, even if a cookie is sent to it.
  const welcome = await get(`${origin}/welcome?session_id=cs_test_a`);
  assert.equal(welcome.status, 303);
  assert.equal(welcome.headers.get("location"), `${appOrigin}/enter?session_id=cs_test_a`);
  assert.equal(welcome.headers.get("set-cookie"), null, "the public site sets no cookie");
  assert.equal((await get(`${origin}/api/links`, a)).status, 404, "the public site serves no workspace");
  assert.equal((await get(`${origin}/api/account`, a)).status, 404);
  assert.equal((await get(`${origin}/health`)).status, 200);
  assert.equal((await get("https://other.example.org/health")).status, 421, "an address that is neither ours is refused");

  // 7. The workspace screens load on the app address, scripts included.
  const home = await get(`${appOrigin}/home`, a);
  assert.equal(home.status, 200);
  const script = /<script[^>]+src="(\/[a-z-]+\.js)"/.exec(await home.text());
  assert.ok(script, "the workspace home page names a script");
  const loaded = await get(appOrigin + script[1], a);
  assert.equal(loaded.status, 200, "the script the home page asks for loads");
  assert.match(loaded.headers.get("content-type"), /javascript/);

  // 8. Without the cookie, or with a made-up one, nothing opens. The signed-out page still gets its stylesheet.
  assert.equal((await get(`${appOrigin}/api/links`)).status, 401);
  assert.equal((await get(`${appOrigin}/home`)).status, 401);
  assert.equal((await get(`${appOrigin}/api/links`, "__Host-pilot_session=" + "x".repeat(43))).status, 401);
  const sheet = await get(`${appOrigin}/marketing.css`);
  assert.equal(sheet.status, 200);
  assert.match(sheet.headers.get("content-type"), /^text\/css/);
  assert.equal(sheet.headers.get("set-cookie"), null);
  assert.equal((await get(`${appOrigin}/signin`)).status, 200);

  // 9. Each customer's links and clicks are theirs alone, even with the same link code.
  const accountA = await (await get(`${appOrigin}/api/account`, a)).json();
  const accountB = await (await get(`${appOrigin}/api/account`, b)).json();
  assert.equal(accountA.plan, "startup");
  assert.equal(accountB.plan, "growth");
  assert.equal(accountA.email, "ada@a.example");
  assert.deepEqual(Object.keys(accountA).filter((key) => /token|link$/i.test(key)), [], "the account carries no standing sign-in link");
  assert.notEqual(accountA.linkBase, accountB.linkBase);
  assert.ok(accountA.linkBase.startsWith(`${origin}/`), "tracked links live on the public address");
  const linkA = await post(`${appOrigin}/api/links`, { code: "launch", label: "X launch post", channel: "x", destinationType: "homepage", destinationUrl: "https://a.example.com/" }, a);
  assert.equal(linkA.status, 201);
  const linkB = await post(`${appOrigin}/api/links`, { code: "launch", label: "LinkedIn launch post", channel: "linkedin", destinationType: "homepage", destinationUrl: "https://b.example.com/" }, b);
  assert.equal(linkB.status, 201);
  assert.equal((await linkB.json()).code, "launch", "a second customer can use the same link code");

  const clickA = await get(`${accountA.linkBase}launch`);
  assert.equal(clickA.status, 302);
  assert.equal(clickA.headers.get("location"), "https://a.example.com/?ref=launch");
  assert.equal(clickA.headers.get("set-cookie"), null, "a visitor who clicks a tracked link gets no cookie");
  assert.equal((await get(`${accountB.linkBase}launch`)).headers.get("location"), "https://b.example.com/?ref=launch");
  await get(`${accountA.linkBase}launch`);
  const links = async (cookie) => (await (await get(`${appOrigin}/api/links`, cookie)).json()).links.map((link) => [link.code, link.label, link.clicks]);
  assert.deepEqual(await links(a), [["launch", "X launch post", 2]]);
  assert.deepEqual(await links(b), [["launch", "LinkedIn launch post", 1]]);

  // A link that would send the customer's visitors to Pilot's own page is refused.
  assert.equal((await post(`${appOrigin}/api/links`, { label: "Bio link", destinationType: "bio" }, a)).status, 400);

  // 10. Nobody else can act with the founder's cookie: not another site, not our own public site, not a request that hides where it came from.
  const plant = { label: "Planted", destinationType: "homepage", destinationUrl: "https://evil.example.com/" };
  assert.equal((await post(`${appOrigin}/api/links`, plant, a, "https://evil.example.com")).status, 403);
  assert.equal((await post(`${appOrigin}/api/links`, plant, a, origin)).status, 403, "the public site is a different address and cannot act either");
  assert.equal((await post(`${appOrigin}/api/links`, plant, a, null)).status, 403);
  assert.equal((await post(`${appOrigin}/api/links`, plant, a, "null")).status, 403);
  assert.equal((await send(`${appOrigin}/api/links/launch`, { method: "DELETE", cookie: a, from: "https://evil.example.com" })).status, 403);
  assert.deepEqual(await links(a), [["launch", "X launch post", 2]]);

  // 11. Asking for a new link: same answer whether or not the address has a workspace.
  // A second request while a fresh unused link is waiting sends nothing, so nobody can flood an inbox,
  // and a founder who is told nothing new was sent always has a working link already.
  const known = await askForLink("  ADA@a.example ");
  const unknown = await askForLink("nobody@nowhere.example");
  assert.equal(known.sent.length, 1);
  assert.equal(known.sent[0].to, "ada@a.example");
  assert.equal(unknown.sent.length, 0);
  assert.equal(known.text, unknown.text, "the answer does not reveal who has a workspace");
  assert.equal((await askForLink("ada@a.example")).sent.length, 0, "a second link is not sent while a fresh one is waiting");
  assert.equal((await form(`${appOrigin}/signin`, { email: "ada@a.example" }, { from: "https://evil.example.com" })).status, 403);
  clock.at += 16 * MINUTE;
  assert.equal((await askForLink("ada@a.example")).sent.length, 1, "after 15 minutes a new link can be sent");

  // 12. An emailed link stops working after 30 minutes.
  clock.at += 15 * MINUTE;
  const expired = await form(known.sent[0].link, {});
  assert.equal(expired.status, 410, "an old sign-in link is refused");
  assert.equal(expired.headers.get("set-cookie"), null);

  // 13. Signing in again from another browser; signing out ends that browser only; "everywhere" ends them all.
  clock.at += 30 * MINUTE;
  const a2 = await signInWith((await askForLink("ada@a.example")).sent[0].link);
  assert.notEqual(a2, a);
  assert.deepEqual(await links(a2), [["launch", "X launch post", 2]]);
  const next = (await askForLink("ada@a.example")).sent[0].link;
  assert.match(await (await get(next, b)).text(), /another workspace/, "the page warns before it switches a browser to a different workspace");
  const out = await form(`${appOrigin}/signout`, {}, { cookie: a2 });
  assert.equal(out.status, 303);
  assert.match(out.headers.get("set-cookie") ?? "", /^__Host-pilot_session=;.*Max-Age=0/);
  assert.equal((await get(`${appOrigin}/api/links`, a2)).status, 401);
  assert.equal((await get(`${appOrigin}/api/links`, a)).status, 200);
  const a3 = await signInWith(next);
  const waiting = (await askForLink("ada@a.example")).sent[0].link;
  assert.equal((await form(`${appOrigin}/signout?everywhere=1`, {}, { cookie: a3 })).status, 303);
  assert.equal((await get(`${appOrigin}/api/links`, a)).status, 401, "signing out everywhere ends every browser");
  assert.equal((await get(`${appOrigin}/api/links`, a3)).status, 401);
  assert.equal((await form(waiting, {})).status, 410, "and cancels any sign-in link still waiting in an inbox");
  assert.equal((await get(`${appOrigin}/api/links`, b)).status, 200, "the other customer stays signed in");

  // 14. A sign-in lasts 30 days from the day it was made, however much it is used.
  clock.at += 20 * DAY;
  assert.equal((await get(`${appOrigin}/api/links`, b)).status, 200);
  clock.at += 11 * DAY;
  assert.equal((await get(`${appOrigin}/api/links`, b)).status, 401);
  const a4 = await signInWith((await askForLink("ada@a.example")).sent[0].link);
  const b2 = await signInWith((await askForLink("bo@b.example")).sent[0].link);

  // 15. Cancelling closes the workspace; posted links keep redirecting; the other customer is untouched.
  assert.equal(await notice({ id: "evt_end_a", type: "customer.subscription.deleted", data: { object: { id: "sub_a", customer: "cus_a", status: "canceled" } } }), 200);
  assert.equal((await get(`${appOrigin}/api/links`, a4)).status, 401, "cancelling signs every browser out");
  const a5 = await signInWith((await askForLink("ada@a.example")).sent[0].link);
  assert.equal((await get(`${appOrigin}/api/links`, a5)).status, 402, "signing in again shows the workspace is closed");
  assert.equal((await get(`${appOrigin}/home`, a5)).status, 402);
  assert.equal((await get(`${accountA.linkBase}launch`)).status, 302, "links already posted keep redirecting");
  assert.equal((await get(`${appOrigin}/api/links`, b2)).status, 200);
  // A late copy of an older "active" notice does not reopen it.
  assert.equal(await notice({ id: "evt_old_a", created: Math.floor(clock.at / 1000) - 600, type: "customer.subscription.updated", data: { object: { id: "sub_a", customer: "cus_a", status: "active" } } }), 200);
  assert.equal((await get(`${appOrigin}/api/links`, a5)).status, 402);

  // 16. Stripe can deliver out of order: a cancellation that arrives before its payment notice still wins.
  const sentBefore = mail.length;
  assert.equal(await notice({ id: "evt_end_c", type: "customer.subscription.deleted", data: { object: { id: "sub_c", customer: "cus_c", status: "canceled" } } }), 200);
  assert.equal(await notice(paid("evt_c", { session: "cs_test_c", customer: "cus_c", subscription: "sub_c", plan: "startup", email: "cy@c.example" })), 200);
  assert.equal(mail.length, sentBefore, "a workspace that is already cancelled is not opened");
  const c = await signInWith((await askForLink("cy@c.example")).sent[0].link);
  assert.equal((await get(`${appOrigin}/api/links`, c)).status, 402);

  // 17. A payment that settles later (bank debit) opens the workspace when it settles.
  assert.equal(await notice(paid("evt_e", { session: "cs_test_e", customer: "cus_e", subscription: "sub_e", plan: "studio", email: "eli@e.example", type: "checkout.session.async_payment_succeeded" })), 200);
  assert.equal(mail.at(-1).to, "eli@e.example");
  const e = await signInWith(mail.at(-1).link);
  assert.equal((await (await get(`${appOrigin}/api/account`, e)).json()).plan, "studio");
  assert.deepEqual(await links(e), []);

  // 18. If the sign-in email cannot be sent, Stripe is told to try again, the page says so honestly, and the retry sends it.
  const noticeF = paid("evt_f", { session: "cs_test_f", customer: "cus_f", subscription: "sub_f", plan: "startup", email: "fay@f.example" });
  mailDown = true;
  assert.equal(await notice(noticeF), 500, "a failed email makes Stripe retry the notice");
  assert.match(await (await get(`${appOrigin}/enter?session_id=cs_test_f`)).text(), /has not gone out yet/);
  mailDown = false;
  const beforeRetry = mail.length;
  assert.equal(await notice(noticeF), 200);
  assert.equal(mail.length, beforeRetry + 1, "the retry sends the email once");
  assert.equal(mail.at(-1).to, "fay@f.example");
  assert.equal(await notice(noticeF), 200);
  assert.equal(mail.length, beforeRetry + 1);
  assert.match(await (await get(`${appOrigin}/enter?session_id=cs_test_f`)).text(), /I sent a sign-in link/);
  await signInWith(mail.at(-1).link);
});

test("self-serve mail: the sign-in email goes to one address with the link, and a refused send is reported", async () => {
  const { createMailer } = await import("../app/mailer.mjs");
  const calls = [];
  const sendSignInEmail = createMailer({
    apiKey: "re_test_only",
    from: "Pilot <signin@pilot.example.org>",
    fetch: async (url, options) => { calls.push({ url, options }); return new Response(JSON.stringify({ id: "1" }), { status: 200 }); },
  });
  await sendSignInEmail({ to: "ada@a.example", link: "https://app.pilot.example.org/signin/abc", minutes: 30 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.headers.authorization, "Bearer re_test_only");
  const sent = JSON.parse(calls[0].options.body);
  assert.deepEqual(sent.to, ["ada@a.example"]);
  assert.equal(sent.from, "Pilot <signin@pilot.example.org>");
  assert.match(sent.text, /https:\/\/app\.pilot\.example\.org\/signin\/abc/);
  assert.match(sent.text, /30 minutes/);
  assert.equal(sent.html, undefined, "plain text only: no tracking pixel, no rewritten links");
  const refusing = createMailer({ apiKey: "re_test_only", from: "Pilot <signin@pilot.example.org>", fetch: async () => new Response("{}", { status: 422 }) });
  await assert.rejects(() => refusing({ to: "ada@a.example", link: "https://app.pilot.example.org/signin/abc", minutes: 30 }));
});
