// Self-serve layer in front of the public site: a Stripe payment opens a private workspace.
// Each customer gets their own SQLite file, so one customer can never read another's rows.
// Public address (never sets or reads a cookie):
//   POST /api/stripe/webhook   signed Stripe notices: open, reopen or close a workspace
//   GET  /welcome?session_id=  forwards the page after payment to the app address
//   GET  /t/<id>/r/<code>      the customer's public tracked links
// App address (one sign-in cookie, tied to this address only, unreadable by scripts):
//   GET  /enter?session_id=    says the sign-in email is on its way; signs nobody in
//   GET  /signin               form: email me a sign-in link
//   POST /signin               sends a one-time link if the address has a workspace
//   GET  /signin/<token>       confirmation page; changes nothing (mail scanners open links)
//   POST /signin/<token>       uses the link once and signs the browser in
//   POST /signout              this browser; ?everywhere=1 ends every browser
//   ANY  everything else       the signed-in customer's workspace
// Every request that is not GET or HEAD on the app address must come from the app address itself.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const headers = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
const SIGNATURE_TOLERANCE_SECONDS = 300;
const MAX_NOTICE_BYTES = 256 * 1024;
const MAX_BODY_BYTES = 24 * 1024;
const COOKIE = "__Host-pilot_session";
const HOUR_MS = 3600 * 1000;
const SESSION_MS = 30 * 24 * HOUR_MS;
const LINK_MINUTES = 30;
const LINK_SPACING_MS = 15 * 60 * 1000;
const ASKED_LINKS_PER_HOUR = 30;
const CHECKOUT_ID = /^cs_[A-Za-z0-9_]{3,200}$/;
const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}$/;

const json = (data, status = 200) => Response.json(data, { status, headers });
const page = (title, body, status = 200) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Pilot</title><link rel="stylesheet" href="/marketing.css"></head><body><main>${body}</main></body></html>`,
  // "same-origin": a form on these pages posts with its real Origin (under "no-referrer" a browser sends "null"),
  // and the address, which can hold a sign-in link, is still never sent to another site.
  { status, headers: { ...headers, "referrer-policy": "same-origin", "content-type": "text/html; charset=utf-8" } },
);
const askAgain = '<p><a href="/signin">Email me a new sign-in link</a></p>';

// Stripe signs `${timestamp}.${rawBody}` with the endpoint secret (HMAC-SHA256, header "t=..,v1=..").
export function verifyStripeSignature(rawBody, header, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  const parts = String(header ?? "").split(",").map((part) => part.trim().split("="));
  const at = Number(parts.find(([key]) => key === "t")?.[1]);
  const given = parts.filter(([key]) => key === "v1").map(([, value]) => value ?? "");
  if (!Number.isFinite(at) || !given.length) return false;
  if (Math.abs(nowSeconds - at) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${at}.${rawBody}`).digest("hex"));
  return given.some((value) => {
    const candidate = Buffer.from(value);
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
}

async function readText(request, limit) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

export function createPlatform({ app, createTenantApp, dataDir, origin, appOrigin, webhookSecret, sendSignInEmail, plans = ["startup", "growth", "studio"], now = Date.now }) {
  if (!webhookSecret) throw new Error("The self-serve layer needs the Stripe webhook secret.");
  if (typeof sendSignInEmail !== "function") throw new Error("The self-serve layer needs a way to email sign-in links.");
  const site = new URL(origin);
  const appSite = new URL(appOrigin ?? "");
  if (appSite.protocol !== "https:" || appSite.host === site.host) {
    throw new Error("The self-serve layer needs its own HTTPS app address, separate from the public address.");
  }
  mkdirSync(dataDir, { recursive: true });
  const registry = new DatabaseSync(join(dataDir, "registry.sqlite"));
  registry.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      plan TEXT NOT NULL,
      status TEXT NOT NULL,
      stripe_customer TEXT,
      stripe_subscription TEXT,
      checkout_session TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      created_ms INTEGER NOT NULL,
      ended_at TEXT,
      welcomed_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS tenants_email ON tenants (email);
    CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL);
    -- The newest state Stripe has told us for a subscription, so notices that arrive out of order cannot undo it.
    CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, state TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, expires_ms INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS signin_links (hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL, used_ms INTEGER, asked INTEGER NOT NULL DEFAULT 0);
  `);
  const open = new Map();
  const stamp = () => new Date(now()).toISOString();
  const tenantBy = (column, value) => registry.prepare(`SELECT * FROM tenants WHERE ${column} = ?`).get(String(value ?? "")) ?? null;
  const linkBase = (tenant) => `${site.origin}/t/${tenant.id}/r/`;
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  function together(work) {
    registry.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      registry.exec("COMMIT");
      return result;
    } catch (error) {
      registry.exec("ROLLBACK");
      throw error;
    }
  }

  function tenantApp(tenant) {
    if (!open.has(tenant.id)) {
      open.set(tenant.id, createTenantApp({
        dbPath: join(dataDir, `${tenant.id}.sqlite`),
        origin: appSite.origin,
        betaOrigin: site.origin,
        dispatchEnabled: true,
        executionEnabled: true,
        campaignEnabled: true,
      }));
    }
    return open.get(tenant.id);
  }

  // The session value lives only in the founder's browser; the registry keeps its hash.
  // A sign-in lasts 30 days from the day it was made, in the browser and here alike.
  function newSession(tenant) {
    const value = randomBytes(32).toString("base64url");
    registry.prepare("DELETE FROM sessions WHERE expires_ms < ?").run(now());
    registry.prepare("INSERT INTO sessions (hash, tenant_id, expires_ms) VALUES (?, ?, ?)").run(hash(value), tenant.id, now() + SESSION_MS);
    return value;
  }
  const signedIn = (value) => new Response(null, {
    status: 303,
    headers: {
      ...headers,
      location: `${appSite.origin}/home`,
      "set-cookie": `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_MS / 1000}`,
    },
  });
  function sessionValue(request) {
    for (const part of String(request.headers.get("cookie") ?? "").split(";")) {
      const [name, value = ""] = part.trim().split("=");
      if (name === COOKIE && /^[A-Za-z0-9_-]{40,64}$/.test(value)) return value;
    }
    return null;
  }
  function signedInTenant(request) {
    const value = sessionValue(request);
    if (!value) return null;
    const row = registry.prepare("SELECT tenant_id FROM sessions WHERE hash = ? AND expires_ms >= ?").get(hash(value), now());
    return row ? tenantBy("id", row.tenant_id) : null;
  }

  // One-time sign-in link: only its hash is kept. Returns true when the email went out.
  // A link somebody asked for is not sent while a fresh unused one is already waiting, so an inbox cannot be
  // flooded and a founder who gets no new email still holds a working link. The email after payment always goes.
  async function emailLink(tenant, { asked }) {
    if (!EMAIL.test(tenant.email)) return false;
    registry.prepare("DELETE FROM signin_links WHERE expires_ms < ?").run(now() - HOUR_MS);
    if (asked) {
      const waiting = registry.prepare("SELECT 1 FROM signin_links WHERE tenant_id = ? AND used_ms IS NULL AND created_ms > ?").get(tenant.id, now() - LINK_SPACING_MS);
      const lately = registry.prepare("SELECT COUNT(*) AS n FROM signin_links WHERE asked = 1 AND created_ms > ?").get(now() - HOUR_MS).n;
      if (waiting || lately >= ASKED_LINKS_PER_HOUR) return false;
    }
    const token = randomBytes(32).toString("base64url");
    registry.prepare("INSERT INTO signin_links (hash, tenant_id, created_ms, expires_ms, asked) VALUES (?, ?, ?, ?, ?)").run(hash(token), tenant.id, now(), now() + LINK_MINUTES * 60 * 1000, asked ? 1 : 0);
    try {
      await sendSignInEmail({ to: tenant.email, link: `${appSite.origin}/signin/${token}`, minutes: LINK_MINUTES });
      return true;
    } catch {
      // A link that never left does not count against the founder. Nothing about the address is written to a log.
      registry.prepare("DELETE FROM signin_links WHERE hash = ?").run(hash(token));
      return false;
    }
  }
  const liveLink = (token) => registry.prepare("SELECT tenant_id FROM signin_links WHERE hash = ? AND used_ms IS NULL AND expires_ms >= ?").get(hash(token), now()) ?? null;

  function applyNotice(event) {
    const object = event?.data?.object ?? {};
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const plan = String(object.metadata?.pilot_plan ?? "").toLowerCase();
      // Only a payment that names a Pilot plan opens a workspace. The Founding Builder review does not.
      if (!plans.includes(plan) || object.mode !== "subscription" || object.payment_status !== "paid") return;
      if (!CHECKOUT_ID.test(String(object.id ?? "")) || tenantBy("checkout_session", object.id)) return;
      const email = String(object.customer_details?.email ?? object.customer_email ?? "").trim().toLowerCase();
      const subscription = String(object.subscription ?? "");
      const known = registry.prepare("SELECT state FROM subscriptions WHERE id = ?").get(subscription);
      const closed = known && known.state !== "active";
      const id = randomBytes(6).toString("hex");
      registry.prepare("INSERT INTO tenants (id, email, plan, status, stripe_customer, stripe_subscription, checkout_session, created_at, created_ms, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, EMAIL.test(email) ? email : "", plan, closed ? "closed" : "active", String(object.customer ?? ""), subscription, object.id, stamp(), now(), closed ? stamp() : null);
      return;
    }
    if (event.type === "customer.subscription.deleted" || event.type === "customer.subscription.updated") {
      const state = event.type === "customer.subscription.deleted" ? "deleted"
        : ["canceled", "unpaid", "incomplete_expired"].includes(object.status) ? "closed"
          : ["active", "trialing"].includes(object.status) ? "active" : null;
      const subscription = String(object.id ?? "");
      if (!state || !subscription) return;
      const at = Number.isFinite(event.created) ? event.created : Math.floor(now() / 1000);
      const known = registry.prepare("SELECT state, at FROM subscriptions WHERE id = ?").get(subscription);
      // A deleted subscription never comes back, and an older notice never overrules a newer one.
      // Two notices stamped in the same second are taken in the order they arrive.
      if (known && (known.state === "deleted" || at < known.at)) return;
      registry.prepare("INSERT INTO subscriptions (id, state, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, at = excluded.at").run(subscription, state, at);
      if (state === "active") registry.prepare("UPDATE tenants SET status = 'active', ended_at = NULL WHERE stripe_subscription = ?").run(subscription);
      else {
        // Closing signs every browser out, so an old cookie cannot come back to life if the workspace reopens.
        registry.prepare("DELETE FROM sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE stripe_subscription = ?)").run(subscription);
        registry.prepare("UPDATE tenants SET status = 'closed', ended_at = ? WHERE stripe_subscription = ? AND status != 'closed'").run(stamp(), subscription);
      }
    }
  }

  async function webhook(request) {
    const raw = await readText(request, MAX_NOTICE_BYTES);
    if (raw === null) return json({ error: "The notice is too large." }, 413);
    if (!verifyStripeSignature(raw, request.headers.get("stripe-signature"), webhookSecret, Math.floor(now() / 1000))) {
      return json({ error: "This notice is not signed by Stripe." }, 400);
    }
    let event;
    try { event = JSON.parse(raw); } catch { return json({ error: "The notice is not valid JSON." }, 400); }
    if (typeof event?.id !== "string" || typeof event?.type !== "string") return json({ error: "The notice is incomplete." }, 400);
    // The change and the record that the notice was handled are saved together or not at all.
    together(() => {
      if (registry.prepare("SELECT 1 FROM stripe_events WHERE id = ?").get(event.id)) return;
      applyNotice(event);
      registry.prepare("INSERT INTO stripe_events (id, type, at) VALUES (?, ?, ?)").run(event.id, event.type, stamp());
    });
    // The sign-in email after payment. If it cannot be sent, Stripe is asked to deliver the notice again,
    // and a repeat of a notice already handled still sends it, so a crash or a mail outage cannot lose it.
    if (event.type.startsWith("checkout.session.")) {
      const tenant = tenantBy("checkout_session", event.data?.object?.id);
      if (tenant && tenant.status === "active" && tenant.welcomed_ms === null && tenant.email) {
        if (!(await emailLink(tenant, { asked: false }))) return json({ error: "The sign-in email could not be sent yet." }, 500);
        registry.prepare("UPDATE tenants SET welcomed_ms = ? WHERE id = ?").run(now(), tenant.id);
      }
    }
    return json({ received: true });
  }

  async function signInRoutes(request, url) {
    const { pathname } = url;
    const { method } = request;
    if (method === "GET" && pathname === "/enter") {
      const session = url.searchParams.get("session_id") ?? "";
      const tenant = CHECKOUT_ID.test(session) ? tenantBy("checkout_session", session) : null;
      if (!tenant) return page("Payment not here yet", "<h1>This payment is not here yet.</h1><p>Stripe can take a few seconds. Refresh this page.</p>", 404);
      return tenant.welcomed_ms === null
        ? page("Payment received", `<h1>Payment received.</h1><p>Your workspace is open. The sign-in email has not gone out yet.</p>${askAgain}`)
        : page("Payment received", `<h1>Payment received.</h1><p>I sent a sign-in link to the email you paid with. It works once and stops working after ${LINK_MINUTES} minutes.</p>${askAgain}`);
    }
    if (pathname === "/signin" && method === "GET") {
      return page("Sign in", '<h1>Sign in to your workspace</h1><p>Enter the email you paid with. I will send a link that signs you in.</p><form method="post" action="/signin"><label>Email <input type="email" name="email" required autocomplete="email"></label> <button type="submit">Email me a sign-in link</button></form>');
    }
    if (pathname === "/signin" && method === "POST") {
      const body = await readText(request, 2048);
      let email = "";
      if (body) {
        if (String(request.headers.get("content-type") ?? "").includes("json")) {
          try { email = JSON.parse(body)?.email; } catch { /* treated as no address */ }
        } else email = new URLSearchParams(body).get("email");
      }
      email = String(email ?? "").trim().toLowerCase();
      const tenant = EMAIL.test(email)
        ? registry.prepare("SELECT * FROM tenants WHERE email = ? ORDER BY status = 'active' DESC, created_ms DESC LIMIT 1").get(email)
        : null;
      // Not waited for, so the answer takes the same time whether or not the address has a workspace.
      if (tenant) emailLink(tenant, { asked: true }).catch(() => {});
      // The same answer either way, so this page cannot be used to find out who has a workspace.
      return page("Check your email", `<h1>Check your email.</h1><p>If that address has a workspace, a sign-in link is on its way. It works once and stops working after ${LINK_MINUTES} minutes.</p>`);
    }
    const linkRoute = /^\/signin\/([A-Za-z0-9_-]{40,64})$/.exec(pathname);
    if (linkRoute && (method === "GET" || method === "POST")) {
      const gone = () => page("Link not valid", `<h1>This sign-in link has been used or has expired.</h1>${askAgain}`, 410);
      const row = liveLink(linkRoute[1]);
      if (!row) return gone();
      if (method === "GET") {
        const current = signedInTenant(request);
        const warning = current && current.id !== row.tenant_id ? "<p>This browser is signed in to another workspace. Continuing switches it to this one.</p>" : "";
        return page("Sign in", `<h1>Sign in to Pilot</h1>${warning}<form method="post" action="/signin/${linkRoute[1]}"><button type="submit">Open my workspace</button></form>`);
      }
      // Using the link up and signing the browser in happen together or not at all.
      const value = together(() => {
        const used = registry.prepare("UPDATE signin_links SET used_ms = ? WHERE hash = ? AND used_ms IS NULL AND expires_ms >= ?").run(now(), hash(linkRoute[1]), now());
        const tenant = used.changes === 1 ? tenantBy("id", row.tenant_id) : null;
        return tenant ? newSession(tenant) : null;
      });
      return value ? signedIn(value) : gone();
    }
    if (pathname === "/signout" && method === "POST") {
      const value = sessionValue(request);
      if (value) {
        const tenant = signedInTenant(request);
        if (tenant && url.searchParams.get("everywhere") === "1") {
          // Every browser, and any sign-in link still waiting in an inbox.
          together(() => {
            registry.prepare("DELETE FROM sessions WHERE tenant_id = ?").run(tenant.id);
            registry.prepare("UPDATE signin_links SET used_ms = ? WHERE tenant_id = ? AND used_ms IS NULL").run(now(), tenant.id);
          });
        } else registry.prepare("DELETE FROM sessions WHERE hash = ?").run(hash(value));
      }
      return new Response(null, {
        status: 303,
        headers: { ...headers, location: `${appSite.origin}/signin`, "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` },
      });
    }
    return null;
  }

  async function workspaceRequest(request, url, tenant) {
    const { pathname } = url;
    const isApi = pathname.startsWith("/api/");
    if (tenant.status !== "active") {
      const message = "This workspace is closed because the subscription ended. Your posted links still redirect.";
      return isApi ? json({ error: message }, 402) : page("Workspace closed", `<h1>This workspace is closed.</h1><p>${message}</p>`, 402);
    }
    if (request.method === "GET" && pathname === "/api/account") {
      return json({ id: tenant.id, plan: tenant.plan, status: tenant.status, email: tenant.email, linkBase: linkBase(tenant), createdAt: tenant.created_at });
    }
    const options = { method: request.method, headers: request.headers };
    if (!["GET", "HEAD"].includes(request.method)) {
      const body = await readText(request, MAX_BODY_BYTES);
      if (body === null) return json({ error: "The request is too large." }, 413);
      // The body can take a while to arrive. Check again that this browser is still signed in to an open workspace.
      const still = signedInTenant(request);
      if (!still || still.id !== tenant.id || still.status !== "active") return json({ error: "Sign in to use this workspace." }, 401);
      if (request.method === "POST" && pathname === "/api/links") {
        // The hosted page sells Pilot's own offer, so a customer's link must point at their own site.
        let input = null;
        try { input = JSON.parse(body); } catch { /* the workspace reports the bad JSON */ }
        if (input && input.destinationType !== "homepage") {
          return json({ error: "Enter the address of your own page for this link." }, 400);
        }
      }
      options.body = body;
    }
    return tenantApp(tenant).fetch(new Request(new URL(pathname + url.search, appSite), options));
  }

  async function appAddress(request, url) {
    const { pathname } = url;
    // Only pages served from the app address may change anything. A browser sends this cookie on requests
    // started by sibling addresses too (the public site included), so the exact origin is checked here.
    if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== appSite.origin) {
      return json({ error: "Use this workspace to make changes." }, 403);
    }
    const signInResponse = await signInRoutes(request, url);
    if (signInResponse) return signInResponse;
    if (request.method === "GET" && pathname === "/marketing.css") {
      // Only the stylesheet itself is passed through from the public site, with headers set here.
      const sheet = await app.fetch(new Request(new URL(pathname, site)));
      const isCss = sheet.status === 200 && String(sheet.headers.get("content-type")).startsWith("text/css");
      return isCss
        ? new Response(await sheet.text(), { headers: { ...headers, "cache-control": "public, max-age=300", "content-type": "text/css; charset=utf-8" } })
        : json({ error: "Route not found." }, 404);
    }
    const tenant = signedInTenant(request);
    if (!tenant) {
      const wantsPage = request.method === "GET" && !pathname.startsWith("/api/") && !/\.[a-z0-9]+$/.test(pathname);
      return wantsPage
        ? page("Sign in", '<h1>You are signed out.</h1><p><a href="/signin">Sign in</a></p>', 401)
        : json({ error: "Sign in to use this workspace." }, 401);
    }
    return await workspaceRequest(request, url, tenant);
  }

  return {
    close() {
      for (const tenant of open.values()) tenant.close();
      open.clear();
      registry.close(); // the caller owns and closes the public app
    },
    async fetch(request) {
      try {
        const url = new URL(request.url);
        const { pathname } = url;
        if (url.host === appSite.host) return await appAddress(request, url);
        if (url.host !== site.host) return new Response(null, { status: 421, headers });
        if (pathname === "/api/stripe/webhook") {
          if (request.method !== "POST") return json({ error: "Route not found." }, 404);
          return await webhook(request);
        }
        if (request.method === "GET" && pathname === "/welcome") {
          const session = url.searchParams.get("session_id") ?? "";
          if (!CHECKOUT_ID.test(session)) return json({ error: "Route not found." }, 404);
          return new Response(null, { status: 303, headers: { ...headers, location: `${appSite.origin}/enter?session_id=${session}` } });
        }
        const clickRoute = /^\/t\/([a-f0-9]{12})(\/r\/[A-Za-z0-9_-]{1,128})$/.exec(pathname);
        if (clickRoute && request.method === "GET") {
          const tenant = tenantBy("id", clickRoute[1]);
          if (!tenant) return json({ error: "Route not found." }, 404);
          // Posted links keep redirecting after a workspace closes. No cookie is read or set here.
          return await tenantApp(tenant).fetch(new Request(new URL(clickRoute[2], appSite), { headers: { "user-agent": request.headers.get("user-agent") ?? "" } }));
        }
        return await app.fetch(request);
      } catch {
        return json({ error: "Something went wrong. Try again." }, 500);
      }
    },
  };
}
