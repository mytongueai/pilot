// Owner links screen: per-link clicks, signups, leads and the goal ladder.
// Server-rendered, escaped, no script, no inline style.

const escapeHtml = (value) => String(value ?? "")
  .replace(/&/gu, "&amp;")
  .replace(/</gu, "&lt;")
  .replace(/>/gu, "&gt;")
  .replace(/"/gu, "&quot;")
  .replace(/'/gu, "&#39;");

const GOALS = [
  ["click", "Clicks"],
  ["signup", "Signups"],
  ["lead", "Leads"],
  ["purchase", "Purchase"],
  ["loyal", "Loyal"],
  ["testimonial", "Testimonial"],
];

export function renderLinksAdmin({ links = [] } = {}) {
  const parts = [];
  parts.push("<!doctype html>");
  parts.push('<html lang="en">');
  parts.push("<head>");
  parts.push('<meta charset="utf-8">');
  parts.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  parts.push("<title>Links · Pilot</title>");
  parts.push('<link href="/styles.css" rel="stylesheet">');
  parts.push('<link href="/page.css" rel="stylesheet">');
  parts.push("</head>");
  parts.push("<body>");
  parts.push('<header class="topbar"><a class="brand" href="/campaign" aria-label="Pilot"><span class="brand-mark" aria-hidden="true">π</span>Pilot</a><a class="text-link" href="/campaign">Campaign</a></header>');
  parts.push('<main class="standalone lp">');
  parts.push('<section class="lp-block lp-hero"><p class="eyebrow">Links</p><h1>Which post got the customer.</h1>');
  parts.push('<p class="lp-line">Clicks, signups, leads and the goal ladder per tracked link. No cookies, no pixels.</p></section>');
  parts.push('<section class="panel lp-block"><table class="links-admin"><thead><tr>');
  parts.push("<th>Code</th><th>Label</th><th>Channel</th><th>Destination</th>");
  for (const [, heading] of GOALS) parts.push(`<th>${heading}</th>`);
  parts.push("<th>Conversion</th></tr></thead><tbody>");
  if (!links.length) {
    parts.push('<tr><td colspan="10">No links yet. Create one with POST /api/links or POST /api/links/from-plan.</td></tr>');
  }
  for (const link of links) {
    const goals = link.goals ?? {};
    const clicks = goals.click ?? link.clicks ?? 0;
    const signups = goals.signup ?? link.signups ?? 0;
    const conversion = clicks ? `${Math.round((signups / clicks) * 100)}%` : "—";
    parts.push(`<tr data-code="${escapeHtml(link.code)}">`);
    parts.push(`<td><code>${escapeHtml(link.code)}</code></td>`);
    parts.push(`<td>${escapeHtml(link.label || "—")}</td>`);
    parts.push(`<td>${escapeHtml(link.channel || "—")}</td>`);
    parts.push(`<td>${escapeHtml(link.destination || "—")}</td>`);
    for (const [key] of GOALS) parts.push(`<td data-goal="${key}">${Number(goals[key] ?? 0)}</td>`);
    parts.push(`<td>${escapeHtml(conversion)}</td>`);
    parts.push("</tr>");
  }
  parts.push("</tbody></table></section>");
  parts.push('<footer class="lp-footer"><p>Pilot by Eric Chong · Learn Real AI · No cookies, no pixels, no IP stored.</p></footer>');
  parts.push("</main></body></html>");
  return parts.join("\n");
}
