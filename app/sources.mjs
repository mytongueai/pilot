// Narrowly scoped, founder-directed public source retrieval for Growth Factory.
// Only explicit URLs on an allowlist are requested. The browser never fetches
// these URLs; the server resolves IPv4 once, validates it is public and pins it
// through the HTTPS lookup hook while TLS still verifies the original hostname.

import { createHash } from "node:crypto";
import dns from "node:dns";
import https from "node:https";

export const DEFAULT_SOURCE_HOSTS = Object.freeze([
  "docs.fireworks.ai",
  "ultra-fast-buildathon.fireworks.ai",
  "lrnrai.com",
]);
export const MAX_SOURCE_URLS = 5;
export const MAX_SOURCE_URL_LENGTH = 800;
export const SOURCE_TIMEOUT_MS = 8000;
export const MAX_SOURCE_BYTES = 512 * 1024;
export const MAX_SOURCE_TITLE = 160;
export const MAX_SOURCE_SNIPPET = 320;

const HOSTNAME_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
const PRIVATE_HOST_SUFFIX = /\.(local|internal|localhost|onion|test|invalid|example)$/i;
const ALLOWED_MEDIA_TYPES = new Set(["text/plain", "text/html"]);

export function parseSourceHosts(value) {
  const hosts = new Set(DEFAULT_SOURCE_HOSTS);
  const entries = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  for (const raw of entries) {
    if (typeof raw !== "string") continue;
    const host = raw.trim().toLowerCase().replace(/\.$/, "");
    if (HOSTNAME_PATTERN.test(host) && !PRIVATE_HOST_SUFFIX.test(host)) hosts.add(host);
  }
  return [...hosts];
}

function looksLikeIpLiteral(hostname) {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":") || hostname.startsWith("[");
}

export function validateSourceUrl(value, allowedHosts = DEFAULT_SOURCE_HOSTS) {
  if (typeof value !== "string") {
    return { ok: false, code: "invalid", reason: "Enter a public HTTPS source URL." };
  }
  const raw = value.trim();
  if (!raw || raw.length > MAX_SOURCE_URL_LENGTH) {
    return { ok: false, code: "invalid", reason: `Source URLs must have 1 to ${MAX_SOURCE_URL_LENGTH} characters.` };
  }
  if (/[\s\\\u0000-\u001f\u007f]/.test(raw)) {
    return { ok: false, code: "invalid", reason: "Source URLs cannot contain spaces, control characters or backslashes." };
  }
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(raw)?.[1] ?? "";
  if (authority.includes("@")) {
    return { ok: false, code: "invalid", reason: "Source URLs cannot include credentials." };
  }
  if (authority.includes(":")) {
    return { ok: false, code: "invalid", reason: "Source URLs cannot specify a port." };
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, code: "invalid", reason: "Enter a valid public HTTPS source URL." };
  }
  if (url.protocol !== "https:") {
    return { ok: false, code: "invalid", reason: "Only public HTTPS source URLs are allowed." };
  }
  if (url.username || url.password) {
    return { ok: false, code: "invalid", reason: "Source URLs cannot include credentials." };
  }
  if (url.port) {
    return { ok: false, code: "invalid", reason: "Source URLs cannot specify a port." };
  }
  if (url.search) {
    return {
      ok: false,
      code: "invalid",
      reason: "Source URLs cannot include query strings; they can carry private parameters. Use the public page URL without parameters.",
    };
  }
  const host = url.hostname.toLowerCase();
  if (looksLikeIpLiteral(host) || host === "localhost" || host.endsWith(".localhost") ||
    !HOSTNAME_PATTERN.test(host) || PRIVATE_HOST_SUFFIX.test(host)) {
    return { ok: false, code: "invalid", reason: "Source URLs cannot use IP literals, localhost or private hostnames." };
  }
  url.hash = "";
  const allowedList = Array.isArray(allowedHosts) ? allowedHosts : DEFAULT_SOURCE_HOSTS;
  const allowed = new Set(allowedList.map((entry) => String(entry).toLowerCase()));
  if (!allowed.has(host)) {
    return {
      ok: false,
      code: "unlisted",
      host,
      url: url.href,
      reason: `Host ${host} is not on the allowed source list; skipped.`,
    };
  }
  return { ok: true, host, url: url.href };
}

function ipv4ToInt(address) {
  if (typeof address !== "string" || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return null;
  const parts = address.split(".").map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

const BLOCKED_IPV4_RANGES = Object.freeze([
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
].map(([base, bits]) => {
  const baseInt = ipv4ToInt(base);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { baseInt: baseInt & mask, mask };
}));

export function isPublicIpv4(address) {
  const value = ipv4ToInt(address);
  if (value === null) return false;
  return !BLOCKED_IPV4_RANGES.some(({ baseInt, mask }) => (value & mask) === baseInt);
}

function abortError() {
  const error = new Error("The source request was interrupted.");
  error.name = "AbortError";
  return error;
}

function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function defaultLookup(hostname) {
  return dns.promises.lookup(hostname, { family: 4, all: true, verbatim: true });
}

async function resolvePublicIpv4(hostname, { lookup = defaultLookup, signal } = {}) {
  const addresses = await raceAbort(Promise.resolve().then(() => lookup(hostname)), signal);
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error("The host did not resolve to a public IPv4 address.");
  }
  const resolved = addresses.map((entry) => ({
    address: typeof entry === "string" ? entry : entry?.address,
    family: typeof entry === "string" ? 4 : entry?.family,
  }));
  if (resolved.some((entry) => entry.family !== 4 || !isPublicIpv4(entry.address))) {
    throw new Error("The host resolved to a non-public IPv4 address.");
  }
  return resolved[0].address;
}

function cleanLiteral(value, max) {
  const cleaned = String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return [...cleaned].slice(0, max).join("");
}

function decodeEntities(value) {
  return String(value ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    })
    .replace(/&#(\d+);/g, (match, decimal) => {
      const code = Number.parseInt(decimal, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    });
}

const FURNITURE_TAGS = Object.freeze([
  "script", "style", "noscript", "template", "svg", "nav",
  "footer", "aside", "form", "button", "select", "iframe", "canvas", "dialog",
]);
const SITE_FURNITURE_TAGS = Object.freeze([...FURNITURE_TAGS, "header"]);

const EXCERPT_LABELS = Object.freeze({
  "visible-primary-content": "Visible primary page text (untrusted text)",
  "visible-page-text": "Visible page text (untrusted text)",
  "visible-plain-text": "Visible plain text (untrusted text)",
  "publisher-meta-description": "Publisher-provided meta description (untrusted text)",
});

const PAGE_CHROME_PATTERNS = Object.freeze([
  /\bfetch the complete documentation index at:\s*\/llms\.txt\b/iu,
  /\buse this file to discover all available pages before exploring further\b/iu,
  /\bwas this page helpful\??\b/iu,
]);

function isGenericPageChrome(text) {
  return PAGE_CHROME_PATTERNS.some((pattern) => pattern.test(text));
}

function stripHtmlFurniture(html, { preserveHeaders = false } = {}) {
  const tags = preserveHeaders ? FURNITURE_TAGS : SITE_FURNITURE_TAGS;
  let cleaned = String(html ?? "").replace(/<!--[\s\S]*?-->/gu, " ");
  for (const tag of tags) {
    cleaned = cleaned.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), " ");
  }
  cleaned = cleaned.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*$/gi, " ");
  for (const tag of tags) {
    cleaned = cleaned.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi"), " ");
  }
  return cleaned;
}

function htmlFragmentToText(fragment, max = 4000) {
  return cleanLiteral(decodeEntities(String(fragment ?? "").replace(/<[^>]*>/gu, " ")), max);
}

function isMeaningfulParagraph(text) {
  if (!text) return false;
  const words = text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word));
  return text.length >= 12 && words.length >= 3;
}

function extractParagraphs(fragment) {
  const paragraphs = [];
  const pattern = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi;
  let match;
  while ((match = pattern.exec(fragment)) !== null) {
    const inner = match[1];
    const text = htmlFragmentToText(inner);
    if (!isMeaningfulParagraph(text) || isGenericPageChrome(text)) continue;
    const linkText = [...inner.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi)]
      .map((entry) => htmlFragmentToText(entry[1]))
      .join(" ")
      .trim();
    if (linkText && linkText.length / Math.max(text.length, 1) > 0.8) continue;
    paragraphs.push(text);
  }
  return paragraphs;
}

function joinExcerpt(parts, max) {
  let output = "";
  for (const part of parts) {
    if (!part) continue;
    const next = output ? `${output} ${part}` : part;
    if ([...next].length >= max) return cleanLiteral(next, max);
    output = next;
  }
  return cleanLiteral(output, max);
}

function extractHtmlExcerpt(raw) {
  const cleaned = stripHtmlFurniture(raw, { preserveHeaders: true });
  const mainMatches = [...cleaned.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/gi)].map((match) => match[1]);
  const articleMatches = [...cleaned.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/gi)].map((match) => match[1]);
  const primaryContainers = [...mainMatches, ...articleMatches];

  const excerptFromContainers = (containers, excerptSource) => {
    for (const container of containers) {
      const paragraphs = extractParagraphs(container);
      const excerpt = joinExcerpt(paragraphs, MAX_SOURCE_SNIPPET);
      if (excerpt) return { excerpt, excerptSource };
    }
    for (const container of containers) {
      if (/<p\b/i.test(container)) continue;
      const text = cleanLiteral(htmlFragmentToText(container, MAX_SOURCE_SNIPPET * 2), MAX_SOURCE_SNIPPET);
      if (isMeaningfulParagraph(text) && !isGenericPageChrome(text)) return { excerpt: text, excerptSource };
    }
    return null;
  };

  // Header is furniture at the site level, but a header scoped inside main/article
  // can carry the visible document introduction. Keep it for primary containers.
  if (primaryContainers.length > 0) {
    const primary = excerptFromContainers(primaryContainers, "visible-primary-content");
    if (primary) return primary;
    return { excerpt: "", excerptSource: null };
  }

  const fallback = stripHtmlFurniture(cleaned, { preserveHeaders: false });
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(fallback);
  const containers = [...(bodyMatch ? [bodyMatch[1]] : []), fallback];
  return excerptFromContainers(containers, "visible-page-text") ?? { excerpt: "", excerptSource: null };
}

function getMetaAttribute(tag, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
  const match = pattern.exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : null;
}

function extractPublisherMetaDescription(raw) {
  for (const match of raw.matchAll(/<meta\b[^>]*>/gi)) {
    if (String(getMetaAttribute(match[0], "name") ?? "").trim().toLowerCase() !== "description") continue;
    const description = cleanLiteral(decodeEntities(getMetaAttribute(match[0], "content")), MAX_SOURCE_SNIPPET);
    if (isMeaningfulParagraph(description)) return description;
  }
  return null;
}

export function extractDocument(body, contentType) {
  const raw = String(body ?? "");
  const mediaType = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  if (mediaType === "text/plain") {
    const lines = raw.split(/\r?\n/u).map((line) => cleanLiteral(line, MAX_SOURCE_TITLE)).filter(Boolean);
    return {
      title: lines[0] ?? null,
      excerpt: cleanLiteral(raw, MAX_SOURCE_SNIPPET),
      excerptSource: "visible-plain-text",
      excerptLabel: EXCERPT_LABELS["visible-plain-text"],
    };
  }
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const title = titleMatch
    ? cleanLiteral(decodeEntities(titleMatch[1].replace(/<[^>]*>/gu, " ")), MAX_SOURCE_TITLE) || null
    : null;
  const visible = extractHtmlExcerpt(raw);
  if (visible.excerpt) {
    return {
      title,
      excerpt: visible.excerpt,
      excerptSource: visible.excerptSource,
      excerptLabel: EXCERPT_LABELS[visible.excerptSource],
    };
  }
  const description = extractPublisherMetaDescription(raw);
  return {
    title,
    excerpt: description ?? "",
    excerptSource: description ? "publisher-meta-description" : null,
    excerptLabel: description ? EXCERPT_LABELS["publisher-meta-description"] : null,
  };
}

function requestSource({ url, host, ip, signal, maxBytes, request = https.request }) {
  return new Promise((resolve) => {
    let settled = false;
    let req;
    let onAbort = null;
    const finish = (item) => {
      if (settled) return;
      settled = true;
      if (onAbort) signal?.removeEventListener("abort", onAbort);
      resolve(item);
    };
    const fail = (reason) => finish({ status: "blocked", reason });
    onAbort = () => {
      fail("The source request was interrupted.");
      req?.destroy();
    };
    try {
      req = request(url, {
        method: "GET",
        agent: false,
        headers: {
          "user-agent": "GrowthLab-SourceCheck/0.1",
          "accept": "text/html, text/plain;q=0.9",
          "connection": "close",
        },
        lookup: (lookupHost, lookupOptions, callback) => {
          if (String(lookupHost).toLowerCase() !== host) {
            callback(new Error("Unexpected host during pinned lookup."));
            return;
          }
          if (lookupOptions?.all) callback(null, [{ address: ip, family: 4 }]);
          else callback(null, ip, 4);
        },
      }, (res) => {
        const statusCode = res.statusCode;
        const contentType = String(res.headers["content-type"] ?? "");
        if (statusCode >= 300 && statusCode < 400) {
          res.resume();
          fail("Redirects are not followed.");
          req.destroy();
          return;
        }
        if (statusCode < 200 || statusCode >= 300) {
          res.resume();
          fail(`The source returned HTTP ${statusCode}.`);
          req.destroy();
          return;
        }
        const mediaType = contentType.split(";")[0].trim().toLowerCase();
        if (!ALLOWED_MEDIA_TYPES.has(mediaType)) {
          res.resume();
          fail("Only plain-text or HTML sources are retrieved.");
          req.destroy();
          return;
        }
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.resume();
          fail("The source is larger than the download limit.");
          req.destroy();
          return;
        }
        const chunks = [];
        let bytes = 0;
        res.on("data", (chunk) => {
          if (settled) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buffer.length;
          if (bytes > maxBytes) {
            fail("The source is larger than the download limit.");
            res.destroy();
            req.destroy();
            return;
          }
          chunks.push(buffer);
        });
        res.on("error", () => fail("The source could not be retrieved."));
        res.on("end", () => {
          if (settled) return;
          const body = Buffer.concat(chunks);
          const decoded = new TextDecoder("utf-8", { fatal: false }).decode(body);
          const { title, excerpt, excerptSource, excerptLabel } = extractDocument(decoded, mediaType);
          if (!excerpt) {
            fail("The source returned no usable text excerpt.");
            return;
          }
          const fetchedAt = new Date().toISOString();
          finish({
            status: "fetched",
            title,
            excerpt,
            excerptSource,
            excerptLabel,
            receipt: {
              url,
              fetchedAt,
              httpStatus: statusCode,
              contentType,
              bytes: body.length,
              contentHash: createHash("sha256").update(body).digest("hex"),
            },
          });
        });
      });
    } catch {
      fail("The source could not be retrieved.");
      return;
    }
    req.on("error", () => fail("The source could not be retrieved."));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    req.end();
  });
}

export async function retrievePublicSource(rawUrl, options = {}) {
  const allowedHosts = options.allowedHosts ?? DEFAULT_SOURCE_HOSTS;
  const timeoutMs = options.timeoutMs ?? SOURCE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_SOURCE_BYTES;
  const externalSignal = options.signal;
  const validation = validateSourceUrl(rawUrl, allowedHosts);
  if (!validation.ok) {
    return validation.code === "unlisted"
      ? { status: "skipped", reason: validation.reason }
      : { status: "blocked", reason: validation.reason };
  }
  if (externalSignal?.aborted) {
    return { status: "blocked", reason: "The source request was interrupted." };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  try {
    const ip = await resolvePublicIpv4(validation.host, { lookup: options.lookup, signal: controller.signal });
    const result = await requestSource({
      url: validation.url,
      host: validation.host,
      ip,
      signal: controller.signal,
      maxBytes,
      request: options.request,
    });
    if (result.status === "blocked" && timedOut) {
      return { status: "blocked", reason: "The source request timed out." };
    }
    if (result.status === "blocked" && controller.signal.aborted) {
      return { status: "blocked", reason: "The source request was interrupted." };
    }
    return result;
  } catch (error) {
    if (timedOut) return { status: "blocked", reason: "The source request timed out." };
    if (controller.signal.aborted || error?.name === "AbortError") {
      return { status: "blocked", reason: "The source request was interrupted." };
    }
    return {
      status: "blocked",
      reason: error?.message === "The host resolved to a non-public IPv4 address."
        ? "The host resolved to a non-public IPv4 address."
        : "The source could not be retrieved.",
    };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

function cleanReason(value) {
  const text = String(value ?? "").replace(/\s+/gu, " ").trim();
  return [...text].slice(0, 240).join("");
}

function isoTime(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function normalizeSourceItem(source, result) {
  const base = {
    url: source.url,
    host: source.host,
    status: "blocked",
    reason: "",
    fetchedAt: null,
    title: null,
    excerpt: null,
    untrusted: true,
  };
  if (!result || typeof result !== "object") {
    return { ...base, reason: "The source retriever returned no result." };
  }
  if (result.status === "skipped") {
    return { ...base, status: "skipped", reason: cleanReason(result.reason) || "Source skipped." };
  }
  if (result.status !== "fetched") {
    return { ...base, status: "blocked", reason: cleanReason(result.reason) || "The source could not be retrieved." };
  }
  const receipt = result.receipt && typeof result.receipt === "object" ? result.receipt : {};
  const fetchedAt = isoTime(receipt.fetchedAt ?? result.fetchedAt);
  const contentType = typeof receipt.contentType === "string" ? receipt.contentType.trim() : "";
  const mediaType = contentType.split(";")[0].trim().toLowerCase();
  const httpStatus = receipt.httpStatus;
  const bytes = receipt.bytes;
  const contentHash = typeof receipt.contentHash === "string" ? receipt.contentHash.toLowerCase() : "";
  const validReceipt = Boolean(
    receipt.url === source.url &&
    fetchedAt &&
    ALLOWED_MEDIA_TYPES.has(mediaType) &&
    Number.isInteger(httpStatus) && httpStatus >= 200 && httpStatus < 300 &&
    Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= MAX_SOURCE_BYTES &&
    /^[a-f0-9]{64}$/.test(contentHash),
  );
  if (!validReceipt) {
    return { ...base, status: "blocked", reason: "The source receipt was invalid; the excerpt was not accepted." };
  }
  const title = typeof result.title === "string" ? cleanLiteral(result.title, MAX_SOURCE_TITLE) || null : null;
  const excerpt = typeof result.excerpt === "string" ? cleanLiteral(result.excerpt, MAX_SOURCE_SNIPPET) : "";
  if (!excerpt) {
    return { ...base, status: "blocked", reason: "The source returned no usable text excerpt." };
  }
  const rawExcerptSource = typeof result.excerptSource === "string" ? result.excerptSource : "visible-page-text";
  const excerptSource = EXCERPT_LABELS[rawExcerptSource] ? rawExcerptSource : "visible-page-text";
  const excerptLabel = EXCERPT_LABELS[excerptSource];
  return {
    ...base,
    status: "fetched",
    fetchedAt,
    title,
    excerpt,
    evidenceClass: "source-verified-excerpt",
    label: "Source-verified excerpt (untrusted text)",
    excerptSource,
    excerptLabel,
    receipt: {
      url: source.url,
      fetchedAt,
      httpStatus,
      contentType,
      bytes,
      contentHash,
      validated: true,
    },
  };
}
