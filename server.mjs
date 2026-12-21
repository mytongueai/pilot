import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { openWorkspace } from "./app/workspace.mjs";
import { InputError, publicUrl } from "./app/validation.mjs";
import { betaRequestsCsv } from "./app/beta-export.mjs";
import { parseSourceHosts, retrievePublicSource } from "./app/sources.mjs";
import { importFounderCanvas, CANVAS_CONNECTOR_HOSTS } from "./app/canvas-connector.mjs";
import { injectDispatchHtml } from "./app/dispatch.mjs";
import { createMailer } from "./app/mailer.mjs";
import { createPlatform } from "./app/platform.mjs";
import { buildLandingPage, landingSlug, renderLandingPageHtml, LANDING_ALIASES } from "./app/page-blocks.mjs";
import { renderLinksAdmin } from "./app/links-admin.mjs";
import { buildBreakthroughKit, listPinches } from "./app/breakthrough.mjs";
import { founderBySlug, renderFounderPage } from "./app/founder-page.mjs";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/demo", ["demo.html", "text/html; charset=utf-8"]],
  ["/beta", ["beta.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/workspace.js", ["workspace.js", "text/javascript; charset=utf-8"]],
  ["/factory", ["factory.html", "text/html; charset=utf-8"]],
  ["/factory.js", ["factory.js", "text/javascript; charset=utf-8"]],
  ["/swarm.js", ["swarm.js", "text/javascript; charset=utf-8"]],
  ["/swarm.css", ["swarm.css", "text/css; charset=utf-8"]],
  ["/beta.js", ["beta.js", "text/javascript; charset=utf-8"]],
  ["/dispatch.css", ["dispatch.css", "text/css; charset=utf-8"]],
  ["/dispatch.js", ["dispatch.js", "text/javascript; charset=utf-8"]],
  ["/campaign", ["campaign.html", "text/html; charset=utf-8"]],
  ["/campaign.js", ["campaign.js", "text/javascript; charset=utf-8"]],
  ["/campaign.css", ["campaign.css", "text/css; charset=utf-8"]],
  ["/founders", ["founders.html", "text/html; charset=utf-8"]],
  ["/sprint", ["sprint.html", "text/html; charset=utf-8"]],
  ["/links", ["links.html", "text/html; charset=utf-8"]],
  ["/founder.css", ["founder.css", "text/css; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]],
  ["/home", ["home.html", "text/html; charset=utf-8"]],
  ["/home.js", ["home.js", "text/javascript; charset=utf-8"]],
  ["/queues", ["queues.html", "text/html; charset=utf-8"]],
  ["/queues.js", ["queues.js", "text/javascript; charset=utf-8"]],
  ["/learning", ["learning.html", "text/html; charset=utf-8"]],
  ["/learning.js", ["learning.js", "text/javascript; charset=utf-8"]],
  ["/settings", ["settings.html", "text/html; charset=utf-8"]],
  ["/settings.js", ["settings.js", "text/javascript; charset=utf-8"]],
  ["/pricing", ["pricing.html", "text/html; charset=utf-8"]],
  ["/privacy", ["privacy.html", "text/html; charset=utf-8"]],
  ["/marketing.css", ["marketing.css", "text/css; charset=utf-8"]],
  ["/leads", ["leads.html", "text/html; charset=utf-8"]],
  ["/leads.js", ["leads.js", "text/javascript; charset=utf-8"]],
  ["/lead-kit.js", ["lead-kit.js", "text/javascript; charset=utf-8"]],
  ["/leads.css", ["leads.css", "text/css; charset=utf-8"]],
  ["/page.js", ["page.js", "text/javascript; charset=utf-8"]],
  ["/page.css", ["page.css", "text/css; charset=utf-8"]],
]);
const campaignAssets = new Set(["/campaign", "/campaign.js", "/campaign.css"]);
const PREVIEW_FILES = new Set(["blueprint-live.html", "blueprint.html", "dashboard.html", "review-queue.html", "connectors.html", "mockup.html", "content-editor.html", "queues.html", "pricing.html", "learning.html", "privacy.html", "404.html", "booking.html", "founder-card.html", "settings.html"]);
const headers = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

function json(data, status = 200) {
  return Response.json(data, { status, headers });
}

function csvDownload(body, filename) {
  return new Response(body, {
    headers: {
      ...headers,
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
    },
  });
}

async function readParameters(request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw new InputError("This request must use JSON.", 415);
  }
  if (!request.body) throw new InputError("Send a JSON object.", 400);
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 24 * 1024) {
      await reader.cancel();
      throw new InputError("The request is too large.", 413);
    }
    parts.push(value);
  }

  try {
    const data = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new InputError("Send a valid JSON object.", 400);
  }
}

export function createApp({
  dbPath = resolve(".data/workspace.sqlite"),
  origin = "http://127.0.0.1:4173",
  publicOnly = false,
  betaIntake = false,
  betaOrigin,
  retrieveSource = retrievePublicSource,
  sourceHosts = process.env.GROWTHLAB_SOURCE_HOSTS,
  dispatchEnabled = false,
  executionEnabled = false,
  campaignEnabled = false,
  previewEmbed = process.env.GROWTHLAB_PREVIEW_EMBED === "1",
} = {}) {
  const pageHeaders = previewEmbed
    ? { ...headers, "content-security-policy": headers["content-security-policy"].replace("frame-ancestors 'none'", "frame-ancestors 'self'") }
    : headers;
  // Self-contained dev mockups (blueprint, dashboard, review queue, connectors, content editor)
  // carry inline styles and scripts. They are served only with the preview flag on, owner-only,
  // under their own CSP; the real app pages above stay strict.
  const previewHeaders = {
    ...headers,
    "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; frame-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'",
  };
  if (executionEnabled && !dispatchEnabled) {
    throw new Error("GROWTHLAB_EXECUTION_ENABLED requires GROWTHLAB_DISPATCH_ENABLED.");
  }
  if (campaignEnabled && !executionEnabled) {
    throw new Error("GROWTHLAB_CAMPAIGN_ENABLED requires GROWTHLAB_EXECUTION_ENABLED.");
  }
  const site = new URL(origin);
  const betaSite = betaOrigin ? publicUrl(betaOrigin, "the published beta origin").origin : site.origin;
  const canvasAllowedHosts = [...new Set([...parseSourceHosts(sourceHosts), ...CANVAS_CONNECTOR_HOSTS])];
  const workspace = publicOnly && !betaIntake
    ? null
    : openWorkspace(dbPath, {
      retrieveSource,
      sourceHosts,
      recoverRuns: !publicOnly,
      dispatchEnabled,
      executionEnabled,
      campaignEnabled,
      betaOrigin: betaSite,
    });
  const publicAssets = new Set(["/demo", "/styles.css"]);
  if (dispatchEnabled) publicAssets.add("/dispatch.css");
  if (betaIntake) for (const path of ["/beta", "/beta.js", "/founders", "/sprint", "/links", "/page.js", "/page.css", "/founder.css"]) publicAssets.add(path);
  if (betaIntake) for (const path of ["/pricing", "/privacy", "/marketing.css"]) publicAssets.add(path);

  function landingResponse(profile, request) {
    const strategies = workspace.listStrategies();
    const latest = strategies.find((entry) => entry.campaignId) ?? strategies[0] ?? null;
    let strategy = null;
    let board = null;
    if (latest) {
      strategy = workspace.getStrategy(latest.id);
      try { board = workspace.getCampaignBoard(latest.id); } catch { board = null; }
    }
    const ref = new URL(request.url).searchParams.get("ref") ?? "";
    const page = buildLandingPage({
      profile, strategy, board, ref,
      paymentLink: process.env.PAYMENT_LINK || null,
      founderName: workspace.getSettings().founderName,
    });
    return new Response(renderLandingPageHtml(page), { headers: { ...pageHeaders, "content-type": "text/html; charset=utf-8" } });
  }

  return {
    close() {
      workspace?.close();
    },
    async fetch(request) {
      try {
        const { pathname } = new URL(request.url);
        const { method } = request;
        const hostHeader = String(request.headers.get("host") ?? "").toLowerCase();
        if (site.host.startsWith("www.") === false && hostHeader === `www.${site.host}`) {
          return Response.redirect(new URL(pathname + new URL(request.url).search, site).href, 301);
        }
        if (request.headers.get("sec-fetch-site") === "cross-site" && pathname.startsWith("/api/")) {
          throw new InputError("Open the Pilot workspace to use this endpoint.", 403);
        }

        if (method === "GET" && assets.has(pathname)) {
          if ((pathname === "/dispatch.css" || pathname === "/dispatch.js") && !dispatchEnabled) {
            return json({ error: "Route not found." }, 404);
          }
          if (campaignAssets.has(pathname) && (!campaignEnabled || publicOnly)) {
            return json({ error: "Route not found." }, 404);
          }
          if (publicOnly && pathname === "/" && betaIntake && workspace) {
            const profile = workspace.profile();
            if (profile) return landingResponse(profile, request);
            const file = await readFile(new URL("./public/sales.html", import.meta.url));
            return new Response(file, { headers: { ...pageHeaders, "content-type": "text/html; charset=utf-8" } });
          }
          if (publicOnly && pathname === "/") return Response.redirect(new URL("/demo", site), 302);
          if (!publicOnly || publicAssets.has(pathname)) {
            const [filename, type] = assets.get(pathname);
            let file;
            try {
              file = await readFile(new URL(`./public/${filename}`, import.meta.url));
            } catch (error) {
              if (error?.code === "ENOENT") return json({ error: "Route not found." }, 404);
              throw error;
            }
            if (dispatchEnabled && filename.endsWith(".html") && !campaignAssets.has(pathname)) {
              return new Response(injectDispatchHtml(file.toString("utf8"), { pathname }), {
                headers: { ...pageHeaders, "content-type": type },
              });
            }
            return new Response(file, { headers: { ...pageHeaders, "content-type": type } });
          }
        }
        if (method === "GET" && pathname.startsWith("/launch/nexus-receipts/")) {
          const name = pathname.slice("/launch/nexus-receipts/".length);
          if (!/^[a-z0-9-]+\.(png|json)$/u.test(name)) return json({ error: "Route not found." }, 404);
          const isImage = name.endsWith(".png");
          const allowed = isImage ? (publicOnly ? betaIntake : campaignEnabled) : (!publicOnly && campaignEnabled);
          if (!allowed) return json({ error: "Route not found." }, 404);
          try {
            const file = await readFile(new URL(`./public/launch/nexus-receipts/${name}`, import.meta.url));
            return new Response(file, {
              headers: { ...headers, "content-type": name.endsWith(".png") ? "image/png" : "application/json; charset=utf-8" },
            });
          } catch (error) {
            if (error?.code === "ENOENT") return json({ error: "Route not found." }, 404);
            throw error;
          }
        }
        const landingRoute = /^\/p\/([a-z0-9-]+)$/.exec(pathname);
        if (method === "GET" && landingRoute && workspace && (!publicOnly || betaIntake)) {
          const profile = workspace.profile();
          if (!profile) return json({ error: "Route not found." }, 404);
          const primary = landingSlug(profile.product);
          // Old slugs keep serving the same page so links already posted keep their ref.
          if (landingRoute[1] !== primary && !LANDING_ALIASES.includes(landingRoute[1])) return json({ error: "Route not found." }, 404);
          return landingResponse(profile, request);
        }
        if (method === "GET" && pathname === "/links-admin") {
          if (publicOnly || !campaignEnabled || !workspace) return json({ error: "Route not found." }, 404);
          return new Response(renderLinksAdmin(workspace.listLinks()), { headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
        }
        if (method === "GET" && pathname.startsWith("/creatives/")) {
          const allowed = publicOnly ? betaIntake : true;
          const name = pathname.slice("/creatives/".length);
          if (!allowed || !/^[a-z0-9-]+\.(png|mp4)$/u.test(name)) return json({ error: "Route not found." }, 404);
          try {
            const file = await readFile(new URL(`./public/creatives/${name}`, import.meta.url));
            return new Response(file, { headers: { ...headers, "content-type": name.endsWith(".png") ? "image/png" : "video/mp4" } });
          } catch (error) {
            if (error?.code === "ENOENT") return json({ error: "Route not found." }, 404);
            throw error;
          }
        }
        if (method === "GET" && pathname === "/favicon.ico") return new Response(null, { status: 204, headers });
        if (method === "GET" && pathname === "/health") return json({ ready: true, publicOnly, dispatchEnabled, executionEnabled, campaignEnabled });
        if (method === "GET" && previewEmbed && !publicOnly && (pathname === "/blueprint" || pathname.startsWith("/preview/"))) {
          const file = pathname === "/blueprint" ? "blueprint-live.html" : pathname.slice("/preview/".length);
          if (!PREVIEW_FILES.has(file)) return json({ error: "Route not found." }, 404);
          const data = await readFile(new URL(`./dev/clipper-promotion/${file}`, import.meta.url));
          return new Response(data, { headers: { ...previewHeaders, "content-type": "text/html; charset=utf-8" } });
        }
        const founderRoute = /^\/f\/([a-z0-9-]{1,40})$/.exec(pathname);
        if (method === "GET" && founderRoute && (!publicOnly || betaIntake)) {
          const founder = founderBySlug(founderRoute[1]);
          if (!founder) return json({ error: "Route not found." }, 404);
          const ref = new URL(request.url).searchParams.get("r") ?? "";
          workspace.recordFounderView(founder.slug, ref, request.headers.get("user-agent") ?? "");
          return new Response(renderFounderPage(founder, { ref }), { headers: { ...pageHeaders, "content-type": "text/html; charset=utf-8" } });
        }
        const clickRoute = /^\/r\/([A-Za-z0-9_-]{1,128})$/.exec(pathname);
        if (method === "GET" && clickRoute && (!publicOnly || betaIntake)) {
          const code = clickRoute[1];
          workspace.recordLinkClick(code, request.headers.get("user-agent") ?? "");
          const link = workspace.linkByCode(code);
          if (link) {
            const target = new URL(link.destination, site);
            target.searchParams.set("ref", code);
            return Response.redirect(target.href, 302);
          }
          return Response.redirect(new URL("/beta?ref=" + code, site), 302);
        }
        if (!pathname.startsWith("/api/") || (publicOnly && !(betaIntake && pathname === "/api/beta" && method === "POST"))) {
          return json({ error: "Route not found." }, 404);
        }

        if (method === "POST" || method === "PATCH") {
          if (request.headers.get("origin") !== site.origin) {
            throw new InputError("Use this workspace to make changes.", 403);
          }
        }

        if (method === "GET" && pathname === "/api/workspace") {
          return json({ profile: workspace.profile(), campaigns: workspace.campaigns() });
        }
        if (method === "POST" && pathname === "/api/canvas/import") {
          return json(await importFounderCanvas(await readParameters(request), { allowedHosts: canvasAllowedHosts }));
        }
        if (method === "GET" && pathname === "/api/canvas") {
          return json(workspace.getFounderCanvas());
        }
        if (method === "POST" && pathname === "/api/canvas") {
          return json(workspace.saveFounderCanvas(await readParameters(request)), 201);
        }
        if (method === "GET" && pathname === "/api/beta/requests.csv") {
          const fetchSite = request.headers.get("sec-fetch-site");
          const requestOrigin = request.headers.get("origin");
          if ((fetchSite && !["same-origin", "none"].includes(fetchSite)) ||
            (requestOrigin && requestOrigin !== site.origin)) {
            throw new InputError("Open the Pilot workspace to download beta requests.", 403);
          }
          return csvDownload(betaRequestsCsv(workspace.betaRequests()), "growth-lab-beta-requests.csv");
        }
        if (method === "POST" && pathname === "/api/profile") {
          return json(workspace.saveProfile(await readParameters(request)), 201);
        }
        if (method === "POST" && pathname === "/api/campaigns") {
          return json(workspace.createCampaign(await readParameters(request)), 201);
        }
        if (method === "GET" && pathname === "/api/strategies") {
          return json(workspace.listStrategies());
        }
        if (method === "POST" && pathname === "/api/strategies") {
          return json(workspace.startStrategy(await readParameters(request)), 201);
        }
        const evidenceRoute = /^\/api\/strategies\/([0-9a-f-]+)\/evidence\/(review|corrections)$/.exec(pathname);
        if (evidenceRoute) {
          if (!dispatchEnabled) return json({ error: "Route not found." }, 404);
          const [, id, operation] = evidenceRoute;
          if (method === "POST" && operation === "review") {
            return json(workspace.reviewEvidence(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "corrections") {
            return json(workspace.recordEvidenceCorrection(id, await readParameters(request)));
          }
        }
        const executionArtifactRoute = /^\/api\/strategies\/([0-9a-f-]+)\/execution\/artifacts\/([0-9a-f-]+)\/download$/.exec(pathname);
        if (executionArtifactRoute) {
          if (!executionEnabled) return json({ error: "Route not found." }, 404);
          const [, id, artifactId] = executionArtifactRoute;
          if (method !== "GET") return json({ error: "Route not found." }, 404);
          const download = workspace.downloadExecutionArtifact(id, artifactId);
          return new Response(download.body, {
            headers: {
              ...headers,
              "content-type": download.mediaType,
              "content-disposition": `attachment; filename="${download.filename}"`,
              "x-growthlab-artifact-id": download.artifact.id,
              "x-growthlab-content-hash": download.contentHash,
              "x-growthlab-rights": download.rightsStatus,
              "x-growthlab-source-refs": JSON.stringify(download.sourceRefs),
              "x-growthlab-lineage": JSON.stringify(download.lineage),
            },
          });
        }
        const executionRoute = /^\/api\/strategies\/([0-9a-f-]+)\/execution(?:\/(challenge|creative-options\/reroll|creative-options|creative-select|produce|article|review|handoff|release))?$/.exec(pathname);
        if (executionRoute) {
          if (!executionEnabled) return json({ error: "Route not found." }, 404);
          const [, id, operation] = executionRoute;
          if (method === "GET" && !operation) return json(workspace.getExecution(id));
          if (method === "POST" && operation) {
            const payload = await readParameters(request);
            if (operation === "challenge") return json(workspace.challengeExecutionStrategy(id, payload));
            if (operation === "creative-options") return json(workspace.generateExecutionCreativeOptions(id, payload), 201);
            if (operation === "creative-options/reroll") return json(workspace.rerollExecutionCreativeOptions(id, payload), 201);
            if (operation === "creative-select") return json(workspace.selectExecutionCreative(id, payload));
            if (operation === "produce") return json(workspace.produceExecutionPackage(id, payload), 201);
            if (operation === "article") return json(workspace.editExecutionArticle(id, payload));
            if (operation === "review") return json(workspace.reviewExecutionPackage(id, payload));
            if (operation === "handoff") return json(workspace.handoffExecutionPackage(id, payload));
            if (operation === "release") return json(workspace.recordExecutionRelease(id, payload), 201);
          }
        }
        const boardSlideRoute = /^\/api\/strategies\/([0-9a-f-]+)\/campaign-board\/artifacts\/([0-9a-f-]+)\/slides\/(\d+)\/download$/.exec(pathname);
        if (boardSlideRoute) {
          if (!campaignEnabled || publicOnly) return json({ error: "Route not found." }, 404);
          const [, id, artifactId, ordinal] = boardSlideRoute;
          if (method !== "GET") return json({ error: "Route not found." }, 404);
          const download = workspace.downloadCampaignBoardSlide(id, artifactId, ordinal);
          return new Response(download.body, {
            headers: {
              ...headers,
              "content-type": download.mediaType,
              "content-disposition": `attachment; filename="${download.filename}"`,
              "x-growthlab-artifact-id": download.artifact.id,
              "x-growthlab-slide-id": download.slide.id,
              "x-growthlab-slide-ordinal": String(download.ordinal),
              "x-growthlab-content-hash": download.contentHash,
              "x-growthlab-revision": download.artifact.revision,
            },
          });
        }
        const boardDownloadRoute = /^\/api\/strategies\/([0-9a-f-]+)\/campaign-board\/artifacts\/([0-9a-f-]+)\/download$/.exec(pathname);
        if (boardDownloadRoute) {
          if (!campaignEnabled || publicOnly) return json({ error: "Route not found." }, 404);
          const [, id, artifactId] = boardDownloadRoute;
          if (method !== "GET") return json({ error: "Route not found." }, 404);
          const download = workspace.downloadCampaignBoardArtifact(id, artifactId);
          return new Response(download.body, {
            headers: {
              ...headers,
              "content-type": download.mediaType,
              "content-disposition": `attachment; filename="${download.filename}"`,
              "x-growthlab-artifact-id": download.artifact.id,
              "x-growthlab-content-hash": download.contentHash,
              "x-growthlab-revision": download.revision,
              "x-growthlab-rights": download.rightsStatus,
              "x-growthlab-source-refs": JSON.stringify(download.sourceRefs),
              "x-growthlab-lineage": JSON.stringify(download.lineage),
            },
          });
        }
        const boardRoute = /^\/api\/strategies\/([0-9a-f-]+)\/campaign-board(?:\/(voice|produce|edit|review|approve|results))?$/.exec(pathname);
        if (boardRoute) {
          if (!campaignEnabled || publicOnly) return json({ error: "Route not found." }, 404);
          const [, id, operation] = boardRoute;
          if (method === "GET" && !operation) return json(workspace.getCampaignBoard(id));
          if (method === "POST" && operation) {
            const payload = await readParameters(request);
            if (operation === "voice") return json(workspace.recordCampaignVoice(id, payload));
            if (operation === "produce") return json(workspace.produceCampaignBoard(id, payload), 201);
            if (operation === "edit") return json(workspace.editCampaignBoardAsset(id, payload));
            if (operation === "review") return json(workspace.reviewCampaignBoardAsset(id, payload));
            if (operation === "approve") return json(workspace.approveCampaignBoardPackage(id, payload));
            if (operation === "results") return json(workspace.recordCampaignResult(id, payload));
          }
        }
        const strategyRoute = /^\/api\/strategies\/([0-9a-f-]+)(?:\/(select|assumptions|approve|events|cancel))?$/.exec(pathname);
        if (strategyRoute) {
          const [, id, operation] = strategyRoute;
          if (method === "GET" && !operation) return json(workspace.getStrategy(id));
          if (method === "GET" && operation === "events") {
            if (!dispatchEnabled) return json({ error: "Route not found." }, 404);
            const { searchParams } = new URL(request.url);
            return json(workspace.getStrategyEvents(id, {
              cursor: searchParams.get("cursor") ?? undefined,
              limit: searchParams.get("limit") ?? undefined,
              mode: searchParams.get("mode") ?? undefined,
            }));
          }
          if (method === "POST" && operation === "cancel") {
            if (!dispatchEnabled) return json({ error: "Route not found." }, 404);
            return json(workspace.cancelStrategy(id));
          }
          if (method === "POST" && operation === "select") {
            return json(workspace.selectConcept(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "assumptions") {
            return json(workspace.reviseAssumption(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "approve") {
            return json(workspace.approveStrategy(id, await readParameters(request)));
          }
        }
        const opportunityRoute = /^\/api\/opportunities\/([0-9a-f-]+)(?:\/(annotations|qualification|leads|payments|assessment|why-now))?$/.exec(pathname);
        if (opportunityRoute) {
          const [, id, operation] = opportunityRoute;
          if (method === "GET" && !operation) return json(workspace.getOpportunity(id));
          if (method === "POST" && operation === "annotations") {
            return json(workspace.recordOpportunityEvidence(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "qualification") {
            return json(workspace.qualifyOpportunity(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "leads") {
            return json(workspace.qualifyLead(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "payments") {
            return json(workspace.recordPayment(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "assessment") {
            if (!dispatchEnabled) return json({ error: "Route not found." }, 404);
            return json(workspace.rateFactor(id, await readParameters(request)));
          }
          if (method === "POST" && operation === "why-now") {
            if (!dispatchEnabled) return json({ error: "Route not found." }, 404);
            return json(workspace.recordWhyNow(id, await readParameters(request)));
          }
        }
        if (method === "GET" && pathname === "/api/links") {
          return json(workspace.listLinks());
        }
        if (method === "POST" && pathname === "/api/links") {
          return json(workspace.createLink(await readParameters(request)), 201);
        }
        if (method === "POST" && pathname === "/api/links/from-plan") {
          const payload = await readParameters(request);
          const slots = Array.isArray(payload?.slots) ? payload.slots : [];
          const codes = { 1: "post-a", 2: "reply-method", 3: "reply-router", 4: "post-b", 5: "post-c", 6: "post-f", 7: "post-e", 8: "post-g" };
          const links = slots.map((slot) => {
            const code = codes[Number(slot?.slot)];
            if (!code) return null;
            const existing = workspace.linkByCode(code);
            if (existing) return existing;
            return workspace.createLink({ code, label: `Slot ${slot.slot} · ${slot.name ?? ""}`.trim(), channel: "x", destinationType: "bio" });
          }).filter(Boolean);
          return json({ links }, 201);
        }
        if (method === "GET" && pathname === "/api/settings") {
          return json(workspace.getSettings());
        }
        if (method === "POST" && pathname === "/api/settings") {
          return json(workspace.saveSettings(await readParameters(request)));
        }
        if (method === "GET" && pathname === "/api/leads") {
          return json({ leads: workspace.listLeads() });
        }
        if (method === "POST" && pathname === "/api/leads") {
          return json(workspace.createLead(await readParameters(request)), 201);
        }
        if (method === "GET" && pathname === "/api/leads/queue") {
          return json(workspace.leadQueue(new URL(request.url).searchParams.get("date") ?? undefined));
        }
        const leadRoute = /^\/api\/leads\/([0-9a-f-]+)(?:\/(events))?$/.exec(pathname);
        if (leadRoute) {
          const [, id, operation] = leadRoute;
          if (method === "GET" && !operation) return json(workspace.getLead(id));
          if (method === "POST" && operation === "events") return json(workspace.addLeadEvent(id, await readParameters(request)));
        }
        if (method === "GET" && pathname === "/api/founder-page/stats") {
          return json(workspace.founderPageStats());
        }
        if (method === "GET" && pathname === "/api/founder-page/funnel") {
          return json(workspace.founderPageFunnel());
        }
        if (method === "GET" && pathname === "/api/pinches") {
          return json({ pinches: listPinches(), selected: workspace.selectedPinch() });
        }
        if (method === "POST" && pathname === "/api/pinches/select") {
          return json(workspace.selectPinch(await readParameters(request)));
        }
        if (method === "POST" && pathname === "/api/breakthrough-kit") {
          return json(buildBreakthroughKit(await readParameters(request)));
        }
        if (method === "POST" && pathname === "/api/observations") {
          return json(workspace.observe(await readParameters(request)), 201);
        }
        if (method === "POST" && pathname === "/api/receipts") {
          return json(workspace.recordReceipt(await readParameters(request)), 201);
        }
        if (method === "POST" && pathname === "/api/beta") {
          const created = workspace.signup(await readParameters(request));
          return json({ received: true }, created || publicOnly ? 201 : 200);
        }

        const campaignRoute = /^\/api\/campaigns\/([0-9a-f-]+)(?:\/(export|summary))?$/.exec(pathname);
        if (method === "GET" && campaignRoute) {
          const [, id, operation] = campaignRoute;
          if (operation === "export") return json(workspace.exportCampaign(id, betaSite));
          if (operation === "summary") return json(workspace.summary(id));
          return json(workspace.campaignById(id));
        }

        const variantRoute = /^\/api\/variants\/([0-9a-f-]+)(?:\/(approve|reject))?$/.exec(pathname);
        if (variantRoute) {
          const [, id, operation] = variantRoute;
          if (method === "PATCH" && !operation) {
            return json(workspace.review(id, await readParameters(request), "edit"));
          }
          if (method === "POST" && operation) {
            return json(workspace.review(id, await readParameters(request), operation));
          }
        }

        return json({ error: "Route not found." }, 404);
      } catch (error) {
        if (error instanceof InputError) return json({ error: error.message }, error.status);
        console.error("Pilot request failed", error.code ?? error.name);
        return json({ error: "The workspace could not complete this request." }, 500);
      }
    },
  };
}

function start() {
  const port = Number(process.env.GROWTHLAB_PORT ?? 4173);
  const publicOnly = process.env.GROWTHLAB_PUBLIC_ONLY === "1";
  const betaIntake = process.env.GROWTHLAB_BETA_INTAKE === "1";
  const host = process.env.GROWTHLAB_HOST ?? "127.0.0.1";
  const origin = new URL(process.env.GROWTHLAB_ORIGIN ?? `http://127.0.0.1:${port}`);
  if (!publicOnly && !(host === "127.0.0.1" && (origin.hostname === "127.0.0.1" || origin.hostname === "localhost"))) {
    throw new Error("The editable workspace must run on loopback. Use public-only mode to share the example.");
  }
  if (betaIntake && (!publicOnly || origin.protocol !== "https:" || !process.env.GROWTHLAB_DB)) {
    throw new Error("Public beta intake requires public-only mode, an HTTPS origin and an explicit database path.");
  }
  const baseApp = createApp({
    dbPath: process.env.GROWTHLAB_DB, origin: origin.origin, publicOnly, betaIntake,
    betaOrigin: process.env.GROWTHLAB_BETA_ORIGIN,
    dispatchEnabled: process.env.GROWTHLAB_DISPATCH_ENABLED === "1",
    executionEnabled: process.env.GROWTHLAB_EXECUTION_ENABLED === "1",
    campaignEnabled: process.env.GROWTHLAB_CAMPAIGN_ENABLED === "1",
  });
  // Self-serve workspaces are off until the Stripe webhook secret, the app address and the sign-in mailer are all set.
  const appOrigin = process.env.PILOT_APP_ORIGIN ? new URL(process.env.PILOT_APP_ORIGIN) : null;
  const mailReady = process.env.RESEND_API_KEY && process.env.PILOT_MAIL_FROM;
  const platform = publicOnly && betaIntake && process.env.STRIPE_WEBHOOK_SECRET && appOrigin && mailReady
    ? createPlatform({
      sendSignInEmail: createMailer({ apiKey: process.env.RESEND_API_KEY, from: process.env.PILOT_MAIL_FROM }),
      app: baseApp,
      createTenantApp: createApp,
      dataDir: join(dirname(resolve(process.env.GROWTHLAB_DB)), "tenants"),
      origin: origin.origin,
      appOrigin: appOrigin.origin,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    })
    : null;
  const app = platform ?? baseApp;

  const server = createServer(async (incoming, outgoing) => {
    if (incoming.headers.host === `www.${origin.host}` && incoming.url?.startsWith("/") && !incoming.url.startsWith("//")) {
      outgoing.writeHead(301, { ...headers, location: `${origin.origin}${incoming.url}` }).end();
      return;
    }
    // The workspace address is served only when the self-serve layer is on.
    const requestOrigin = platform && incoming.headers.host === appOrigin.host ? appOrigin : origin;
    if (incoming.headers.host !== requestOrigin.host || !incoming.url?.startsWith("/") || incoming.url.startsWith("//")) {
      outgoing.writeHead(421, headers).end();
      return;
    }

    const options = { method: incoming.method, headers: incoming.headers };
    if (!["GET", "HEAD"].includes(incoming.method)) {
      options.body = Readable.toWeb(incoming);
      options.duplex = "half";
    }
    try {
      const request = new Request(new URL(incoming.url, requestOrigin), options);
      const response = await app.fetch(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
      else outgoing.end();
    } catch {
      outgoing.writeHead(400, headers).end();
    }
  });
  server.requestTimeout = 15_000;
  server.listen(port, host, () => console.log(`Pilot is running at ${origin.href}`));
  server.on("close", () => { platform?.close(); baseApp.close(); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) start();
