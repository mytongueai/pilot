export class InputError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

export function text(value, label, max = 200, { required = true } = {}) {
  if (typeof value !== "string") {
    if (!required && value == null) return "";
    throw new InputError(`Enter ${label}.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max || (required && trimmed.length === 0)) {
    throw new InputError(`${label} must have ${required ? "1 to" : "at most"} ${max} characters.`);
  }
  return trimmed;
}

export function publicUrl(value, label) {
  try {
    const url = new URL(text(value, label, 1600));
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(url.hostname) ||
      /\.(local|internal|localhost|onion|test|invalid|example)$/i.test(url.hostname)) {
      throw new Error();
    }
    return url;
  } catch {
    throw new InputError(`Enter a public HTTPS URL for ${label}.`);
  }
}

export function observationUrl(value, channel) {
  const url = publicUrl(value, "the published post");
  const host = url.hostname.replace(/^www\./, "");
  const x = ["x.com", "twitter.com"].includes(host) && /^\/\w+\/status\/\d+\/?$/.test(url.pathname);
  const linkedin = host === "linkedin.com" && /^\/(?:posts\/[^/]+|feed\/update\/urn:li:(?:activity|share):\d+)\/?$/.test(url.pathname);
  const tiktok = host === "tiktok.com" && /^\/@[\w.]+\/video\/\d+\/?$/.test(url.pathname);
  const instagram = host === "instagram.com" && /^\/reels?\/[\w-]+\/?$/.test(url.pathname);
  const shorts = host === "youtube.com" && /^\/shorts\/[\w-]+\/?$/.test(url.pathname);
  if (!({ x, linkedin, tiktok, instagram, "youtube-shorts": shorts })[channel]) {
    throw new InputError("Use a published post URL from the selected channel.");
  }
  const canonicalHost = {
    x: "x.com", linkedin: "www.linkedin.com", tiktok: "www.tiktok.com",
    instagram: "www.instagram.com", "youtube-shorts": "www.youtube.com",
  }[channel];
  return `https://${canonicalHost}${url.pathname.replace(/\/$/, "")}`;
}

export function count(value, label) {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new InputError(`${label} must be a whole number of zero or more.`);
  }
  return value;
}

export function dateTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))) {
    throw new InputError("Enter an observation date and time with a time zone.");
  }
  return new Date(value).toISOString();
}
