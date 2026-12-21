// Public founder bio page. Static founder records, server-rendered, no script,
// no inline style. Every page view and CTA click is counted server-side; no
// address, IP or cookie is stored.

export const FOUNDERS = Object.freeze([
  Object.freeze({
    slug: "eric",
    number: "001",
    name: "Eric Chong",
    initials: "EC",
    oneLine: "Shipped Pilot and ran its first campaign in public.",
    product: "Pilot turns one founder note into a launch campaign you approve, post yourself, and measure.",
    liveLabel: "Request early access",
    livePath: "/beta",
    launchPost: "https://x.com/ericofchong/status/2133451297625936270",
    cta: "See the Founding Builder review",
  }),
]);

export function founderBySlug(slug) {
  return FOUNDERS.find((founder) => founder.slug === slug) ?? null;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;");
}

export function renderFounderPage(founder, { ref = "" } = {}) {
  const safeRef = typeof ref === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(ref) ? ref : "";
  const ctaHref = safeRef ? "/r/" + safeRef : "/beta";
  const liveHref = founder.livePath + (safeRef ? "?r=" + safeRef : "");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(founder.name)} · Founding Builder ${escapeHtml(founder.number)} · Pilot</title>
  <meta name="description" content="${escapeHtml(founder.oneLine)}">
  <link href="/founder.css" rel="stylesheet">
</head>
<body>
  <main class="bio">
    <header class="bar">
      <span class="mark">Pilot</span>
      <span class="num">Founding Builder ${escapeHtml(founder.number)}</span>
    </header>

    <section class="card">
      <div class="avatar" aria-hidden="true">${escapeHtml(founder.initials)}</div>
      <h1>${escapeHtml(founder.name)}</h1>
      <p class="line">${escapeHtml(founder.oneLine)}</p>
      <div class="actions">
        <a class="btn primary" href="${ctaHref}">${escapeHtml(founder.cta)}</a>
        <a class="btn" href="${liveHref}">${escapeHtml(founder.liveLabel)}</a>
      </div>
      <a class="post" href="${escapeHtml(founder.launchPost)}" rel="noopener noreferrer">Launch post</a>
    </section>

    <section class="card quiet">
      <span class="k">What I shipped</span>
      <p>${escapeHtml(founder.product)}</p>
    </section>

    <footer class="foot">
      <span class="badge">Made with Pilot</span>
      <span class="honest">One live link is the gate. No fake numbers, zeros shown.</span>
    </footer>
  </main>
</body>
</html>
`;
}
