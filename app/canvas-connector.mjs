// Founder Canvas connector: pasted canvas text, or a public Google Doc / Notion
// page URL retrieved through the existing bounded server-side source fetcher.
// Retrieved text is untrusted data. It is parsed as canvas blocks only.

import { canvasToFounderInputs, parseFounderCanvas } from "./canvas.mjs";
import {
  MAX_SOURCE_BYTES,
  SOURCE_TIMEOUT_MS,
  retrievePublicSource,
  validateSourceUrl,
} from "./sources.mjs";
import { InputError } from "./validation.mjs";

export const CANVAS_CONNECTOR_HOSTS = Object.freeze(["docs.google.com", "notion.site"]);

const MISSING_INPUT_MESSAGE = "Paste the canvas text or a public Google Doc or Notion page URL.";

function retrievedText(result) {
  for (const field of ["excerpt", "text", "content", "snippet"]) {
    if (typeof result?.[field] === "string" && result[field].trim()) return result[field];
  }
  return "";
}

export async function importFounderCanvas(input = {}, { allowedHosts = [], retrieve = retrievePublicSource } = {}) {
  const payload = input && typeof input === "object" ? input : {};
  const hosts = [...new Set([
    ...(Array.isArray(allowedHosts) ? allowedHosts : []),
    ...CANVAS_CONNECTOR_HOSTS,
  ])];

  const rawText = typeof payload.text === "string" ? payload.text : "";
  if (rawText.trim()) {
    const canvas = parseFounderCanvas(rawText);
    return { canvas, founderInputs: canvasToFounderInputs(canvas), source: null };
  }

  const rawUrl = typeof payload.url === "string" ? payload.url.trim() : "";
  if (!rawUrl) throw new InputError(MISSING_INPUT_MESSAGE, 422);

  const validation = validateSourceUrl(rawUrl, hosts);
  if (!validation.ok) throw new InputError(`Canvas URL rejected: ${validation.reason}`, 422);

  let result;
  try {
    result = await retrieve(validation.url, {
      allowedHosts: hosts,
      timeoutMs: SOURCE_TIMEOUT_MS,
      maxBytes: MAX_SOURCE_BYTES,
    });
  } catch {
    throw new InputError("The canvas source could not be retrieved.", 422);
  }
  if (!result || result.status !== "fetched") {
    const reason = typeof result?.reason === "string" && result.reason.trim() ? ` ${result.reason.trim()}` : "";
    throw new InputError(`The canvas source could not be retrieved.${reason}`, 422);
  }

  const canvas = parseFounderCanvas(retrievedText(result));
  return {
    canvas,
    founderInputs: canvasToFounderInputs(canvas),
    source: { url: validation.url, host: validation.host, status: result.status },
  };
}
