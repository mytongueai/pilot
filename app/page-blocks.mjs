// Sales landing page blocks: hero with an example receipt, the gap, how it works, the row, offer, buy, founder card, waiting list, links, footer.
// Deterministic, local and escaped. The page reads the confirmed founder profile
// and the latest approved campaign; it never invents claims or posts anything.

const escapeHtml = (value) => String(value ?? "")
  .replace(/&/gu, "&amp;")
  .replace(/</gu, "&lt;")
  .replace(/>/gu, "&gt;")
  .replace(/"/gu, "&quot;")
  .replace(/'/gu, "&#39;");

export function landingSlug(product) {
  return String(product ?? "").toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "") || "founder";
}

// Old founder-page slugs that must keep answering so links already posted keep working.
export const LANDING_ALIASES = Object.freeze(["eric-chong"]);

const OFFER_PRICE = "$99 / month";

export function buildLandingPage({ profile, strategy = null, board = null, paymentLink = null, ref = "", founderName = "" } = {}) {
  const product = profile?.product ?? "Pilot";
  const xHandle = profile?.handles?.x ?? "ericofchong";
  const xUrl = `https://x.com/${xHandle}`;
  const founder = String(founderName ?? "").trim() || "Eric Chong";
  const approved = Boolean(board?.approval);
  const slug = landingSlug(product);
  const safeRef = typeof ref === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(ref) ? ref : "";
  const checkout = paymentLink
    ? `${paymentLink}${paymentLink.includes("?") ? "&" : "?"}client_reference_id=${encodeURIComponent(safeRef || "direct")}`
    : null;
  const buy = checkout
    ? { label: `Book the Founding Builder review · ${OFFER_PRICE}`, href: checkout, external: true }
    : { label: `Reply to book · ${OFFER_PRICE}`, href: xUrl, external: true };
  const terms = "5 founding seats · closes Sunday Dec 20, midnight PT · 14-day refund · cancel anytime";
  const blocks = [
    {
      type: "hero",
      eyebrow: "Pilot · for founders who shipped",
      title: "You shipped it. Nobody came.",
      sub: "Send me one founder note. I turn it into a campaign you approve word by word, and every post gets its own tracked link. When a customer shows up, you know which post brought them.",
      cta: checkout ? buy : { label: buy.label, href: "#offer", external: false },
      terms,
      receipt: {
        head: ["Receipt", "Example"],
        rows: [
          ["Post", "X · your Tuesday post"],
          ["Link", "gopilot.online/r/your-post"],
          ["Click", "1 visitor, from X"],
          ["Signup", "joined the waiting list"],
          ["Payment", "$99 · first month"],
        ],
        total: ["Customer", "1, from your Tuesday post"],
        note: "An example receipt, to show what you get. Not a customer result.",
      },
    },
    {
      type: "gap",
      eyebrow: "Why it stays quiet",
      title: "Ads always knew which dollar produced which customer. Organic never did.",
      text: "So you post, a signup shows up, and you never learn which post earned it. Pilot gives founder-led distribution the same fundamental: a tracked unit of distribution and the customer it produced. No cookies, no pixels, no five-tool stack.",
      line: "Every customer comes with a receipt: the post, the link, the click, the payment.",
    },
    {
      type: "how",
      eyebrow: "How it works",
      title: "One note in. One campaign out. You approve every word.",
      steps: [
        ["One founder note", "You send what you shipped, who it is for and where you are stuck."],
        ["One campaign", "I build it from your note: X, LinkedIn, Instagram, a carousel and a blog post."],
        ["Your approval", "You approve every exact word. Nothing posts itself."],
        ["A review call", "30 minutes together, and you leave with a next-step sheet."],
        ["The next bet", "You measure replies and pick what to try next."],
      ],
    },
    {
      type: "proof",
      eyebrow: "What you see",
      title: "One row per post. It ends in customers.",
      columns: ["Post", "Clicks", "Signups", "Paid"],
      rows: [
        ["X · Tuesday post", "41", "3", "1"],
        ["LinkedIn · founder story", "12", "1", "0"],
        ["Reddit · build thread", "0", "0", "0"],
      ],
      note: "Example numbers, to show the shape. Zeros are shown as zeros. Counted on our own server, with no cookies and no pixels.",
    },
    {
      type: "offer",
      eyebrow: "Founding offer",
      title: "Founding Builder review",
      price: OFFER_PRICE,
      terms,
      items: [
        "One campaign built from your founder note: X, LinkedIn, Instagram, carousel, blog.",
        "Every exact word waits for your approval. Nothing posts itself.",
        "A 30-minute review call and a next-step sheet.",
        "Replies measured, and the next bet picked with you.",
      ],
    },
    {
      type: "buy",
      title: checkout ? "Take one of the 5 founding seats." : "Reply and I will book you in.",
      button: buy,
      note: checkout
        ? "Checkout runs on Stripe. 14-day refund, cancel anytime."
        : "Reply to the post that brought you here, or message me on X. I read every reply myself.",
    },
    {
      type: "founder",
      eyebrow: "Who you work with",
      name: founder,
      initials: founder.split(/\s+/u).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase(),
      role: "Founder of Pilot · Founding Builder 001",
      text: "I built Pilot and ran its first campaign in public. On the review I build your campaign myself, and I am the one on the call.",
      link: { text: `@${xHandle} on X`, href: xUrl },
    },
    {
      type: "waitlist",
      eyebrow: "Not ready to book",
      title: "Join the waiting list",
      text: "Leave your email. I reply to every request.",
      button: "Request early access",
    },
    {
      type: "links",
      eyebrow: "Find me",
      title: "Links",
      items: [
        { label: "X", text: `@${xHandle}`, href: xUrl },
        { label: "Links", text: "All links", href: "/links" },
        { label: "Founding Builders", text: "The record", href: "/founders" },
        { label: "Privacy", text: "No cookies, no pixels", href: "/privacy" },
      ],
    },
    {
      type: "footer",
      text: "No guarantees of access, leads or revenue. Nothing posts automatically.",
    },
  ];
  return { slug, title: `${product} · early access`, product, approved, blocks };
}

export function renderLandingPageHtml(page) {
  const block = (type) => page.blocks.find((entry) => entry.type === type) ?? null;
  const hero = block("hero");
  const gap = block("gap");
  const how = block("how");
  const proof = block("proof");
  const offer = block("offer");
  const buy = block("buy");
  const founder = block("founder");
  const waitlist = block("waitlist");
  const links = block("links");
  const footer = block("footer");
  const action = (cta, className) => `<a class="${className}" href="${escapeHtml(cta.href)}"${cta.external ? ' rel="noopener noreferrer"' : ""}>${escapeHtml(cta.label)}</a>`;
  const parts = [];
  parts.push("<!doctype html>");
  parts.push('<html lang="en">');
  parts.push("<head>");
  parts.push('<meta charset="utf-8">');
  parts.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  parts.push(`<title>${escapeHtml(page.title)}</title>`);
  if (hero) parts.push(`<meta name="description" content="${escapeHtml(hero.title)} ${escapeHtml(hero.sub)}">`);
  parts.push('<link href="/styles.css" rel="stylesheet">');
  parts.push('<link href="/page.css" rel="stylesheet">');
  parts.push('<script type="module" src="/page.js"></script>');
  parts.push("</head>");
  parts.push('<body class="fp">');
  parts.push('<header class="topbar">');
  parts.push(`<a class="brand" href="/p/${escapeHtml(page.slug)}" aria-label="Pilot"><span class="brand-mark" aria-hidden="true">π</span>Pilot</a>`);
  parts.push(`<a class="text-link" href="${escapeHtml(links?.items?.[0]?.href ?? "https://x.com/ericofchong")}">${escapeHtml(links?.items?.[0]?.text ?? "@ericofchong")}</a>`);
  parts.push("</header>");
  parts.push('<main class="fp-main">');
  if (hero) {
    parts.push('<section class="fp-hero" data-block="hero">');
    parts.push('<div class="fp-hero-copy">');
    parts.push(`<p class="fp-eyebrow">${escapeHtml(hero.eyebrow)}</p>`);
    parts.push(`<h1>${escapeHtml(hero.title)}</h1>`);
    parts.push(`<p class="fp-sub">${escapeHtml(hero.sub)}</p>`);
    if (hero.cta) parts.push(`<p class="fp-cta-row">${action(hero.cta, "fp-btn")}</p>`);
    if (hero.terms) parts.push(`<p class="fp-terms">${escapeHtml(hero.terms)}</p>`);
    parts.push("</div>");
    if (hero.receipt) {
      parts.push('<aside class="fp-receipt" aria-label="Example receipt">');
      parts.push(`<p class="fp-receipt-head"><span>${escapeHtml(hero.receipt.head[0])}</span><span>${escapeHtml(hero.receipt.head[1])}</span></p>`);
      parts.push("<dl>");
      for (const [label, value] of hero.receipt.rows) parts.push(`<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`);
      parts.push("</dl>");
      parts.push(`<p class="fp-receipt-total"><span>${escapeHtml(hero.receipt.total[0])}</span><span>${escapeHtml(hero.receipt.total[1])}</span></p>`);
      parts.push(`<p class="fp-receipt-note">${escapeHtml(hero.receipt.note)}</p>`);
      parts.push("</aside>");
    }
    parts.push("</section>");
  }
  if (gap) {
    parts.push('<section class="fp-gap" data-block="gap">');
    parts.push(`<p class="fp-eyebrow">${escapeHtml(gap.eyebrow)}</p>`);
    parts.push(`<h2>${escapeHtml(gap.title)}</h2>`);
    parts.push(`<p>${escapeHtml(gap.text)}</p>`);
    parts.push(`<p class="fp-promise">${escapeHtml(gap.line)}</p>`);
    parts.push("</section>");
  }
  if (how) {
    parts.push('<section class="fp-how" data-block="how">');
    parts.push(`<p class="fp-eyebrow">${escapeHtml(how.eyebrow)}</p>`);
    parts.push(`<h2>${escapeHtml(how.title)}</h2>`);
    parts.push('<ol class="fp-steps">');
    for (const [name, text] of how.steps) parts.push(`<li><h3>${escapeHtml(name)}</h3><p>${escapeHtml(text)}</p></li>`);
    parts.push("</ol>");
    parts.push("</section>");
  }
  if (proof) {
    parts.push('<section class="fp-proof" data-block="proof">');
    parts.push(`<p class="fp-eyebrow">${escapeHtml(proof.eyebrow)}</p>`);
    parts.push(`<h2>${escapeHtml(proof.title)}</h2>`);
    parts.push('<div class="fp-table-wrap"><table class="fp-rows"><thead><tr>');
    for (const column of proof.columns) parts.push(`<th scope="col">${escapeHtml(column)}</th>`);
    parts.push("</tr></thead><tbody>");
    for (const row of proof.rows) {
      parts.push(`<tr><th scope="row">${escapeHtml(row[0])}</th>${row.slice(1).map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`);
    }
    parts.push("</tbody></table></div>");
    parts.push(`<p class="fp-small">${escapeHtml(proof.note)}</p>`);
    parts.push("</section>");
  }
  if (offer || buy) parts.push('<div class="fp-deal" id="offer">');
  if (offer) {
    parts.push('<section class="fp-offer" data-block="offer">');
    parts.push('<div class="fp-offer-head">');
    parts.push(`<p class="fp-eyebrow">${escapeHtml(offer.eyebrow)}</p>`);
    parts.push(`<h2>${escapeHtml(offer.title)}</h2>`);
    if (offer.price) parts.push(`<p class="fp-price">${escapeHtml(offer.price)}</p>`);
    if (offer.terms) parts.push(`<p class="fp-terms">${escapeHtml(offer.terms)}</p>`);
    parts.push("</div>");
    parts.push('<ul class="fp-offer-list">');
    for (const item of offer.items) parts.push(`<li>${escapeHtml(item)}</li>`);
    parts.push("</ul>");
    parts.push("</section>");
  }
  if (buy) {
    parts.push('<section class="fp-buy" data-block="buy">');
    parts.push(`<h3>${escapeHtml(buy.title)}</h3>`);
    parts.push(`<p class="fp-cta-row">${action(buy.button, "fp-btn")}</p>`);
    parts.push(`<p class="fp-small">${escapeHtml(buy.note)}</p>`);
    parts.push("</section>");
  }
  if (offer || buy) parts.push("</div>");
  if (founder) {
    parts.push('<section class="fp-founder" data-block="founder">');
    parts.push(`<span class="fp-avatar" aria-hidden="true">${escapeHtml(founder.initials)}</span>`);
    parts.push("<div>");
    parts.push(`<p class="fp-eyebrow">${escapeHtml(founder.eyebrow)}</p>`);
    parts.push(`<h2>${escapeHtml(founder.name)}</h2>`);
    parts.push(`<p class="fp-role">${escapeHtml(founder.role)}</p>`);
    parts.push(`<p>${escapeHtml(founder.text)}</p>`);
    parts.push(`<p><a class="text-link" href="${escapeHtml(founder.link.href)}" rel="noopener noreferrer">${escapeHtml(founder.link.text)}</a></p>`);
    parts.push("</div>");
    parts.push("</section>");
  }
  parts.push('<div class="fp-last">');
  if (waitlist) {
    parts.push('<section class="fp-waitlist" data-block="waitlist">');
    parts.push(`<p class="fp-eyebrow">${escapeHtml(waitlist.eyebrow)}</p>`);
    parts.push(`<h2>${escapeHtml(waitlist.title)}</h2>`);
    parts.push(`<p>${escapeHtml(waitlist.text)}</p>`);
    parts.push('<form id="waitlist-form">');
    parts.push('<label>Email address<input type="email" name="email" required maxlength="254" autocomplete="email"></label>');
    parts.push('<label class="check"><input type="checkbox" name="consent" required> I agree to be contacted about Pilot early access.</label>');
    parts.push(`<button type="submit">${escapeHtml(waitlist.button)}</button>`);
    parts.push('<p class="form-status" id="waitlist-status" role="status"></p>');
    parts.push("</form>");
    parts.push("</section>");
  }
  if (links) {
    parts.push('<section class="fp-links" data-block="links">');
    parts.push(`<p class="fp-eyebrow">${escapeHtml(links.eyebrow)}</p>`);
    parts.push(`<h2>${escapeHtml(links.title)}</h2>`);
    parts.push("<ul>");
    for (const item of links.items) {
      parts.push(`<li><span>${escapeHtml(item.label)}</span><a class="text-link" href="${escapeHtml(item.href)}">${escapeHtml(item.text)}</a></li>`);
    }
    parts.push("</ul>");
    parts.push("</section>");
  }
  parts.push("</div>");
  if (footer) parts.push(`<footer class="fp-footer" data-block="footer"><p>${escapeHtml(footer.text)}</p></footer>`);
  parts.push("</main>");
  parts.push("</body>");
  parts.push("</html>");
  return parts.join("\n");
}
