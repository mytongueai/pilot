// Safe, dependency-free CSV output for owner-only beta request follow-up.
// Every field is quoted, embedded quotes are doubled, and spreadsheet formula
// prefixes are neutralized before a cell can be evaluated by a spreadsheet app.

const HEADER = ["email", "consent_at", "campaign_id", "variant_id", "revision", "channel"];
const FORMULA_PREFIX = /^[=+\-@\t\r]/u;

export function csvCell(value) {
  let text = value == null ? "" : String(value);
  text = text.replace(/\u0000/gu, "\uFFFD");
  if (FORMULA_PREFIX.test(text)) text = `'${text}`;
  return `"${text.replace(/"/gu, '""')}"`;
}

export function betaRequestsCsv(requests) {
  const rows = [
    HEADER,
    ...requests.map((request) => [
      request.email,
      request.consentAt,
      request.campaignId,
      request.variantId,
      request.revision,
      request.channel,
    ]),
  ];
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
