const $ = (s) => document.querySelector(s);
async function api(path) {
  const res = await fetch(path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}
const pct = (x) => (x === null ? "—" : Math.round(x * 100) + "%");

function render(funnel, leads) {
  const rows = funnel.byRef || [];
  const leadRows = rows.filter((r) => r.leads > 0).sort((a, b) => b.leads - a.leads);
  const top = leadRows[0];
  const note = rows.length === 0
    ? "No traffic yet. Share one post with its ref link, then this note will name what got views, clicks and leads."
    : top
      ? "Post " + top.ref.slice(0, 10) + (top.channel ? " (" + top.channel + ")" : "") + " brought " + top.leads + " lead" + (top.leads === 1 ? "" : "s") + " from " + top.views + " views and " + top.clicks + " clicks. Keep that angle; test the ask next."
      : "Traffic came in (" + funnel.total.views + " views, " + funnel.total.clicks + " clicks) but no lead yet. Zeros shown: test the ask and the capture page.";
  $("#learning-note").textContent = note;

  const hasLead = leads.length > 0;
  const hasConversation = leads.some((l) => ["sprint_booked", "sprint_done", "paying"].includes(l.status));
  const hasCustomer = leads.some((l) => l.status === "paying");
  const gates = [["First lead", hasLead], ["First conversation", hasConversation], ["First customer", hasCustomer]];
  const box = $("#learning-gates"); box.innerHTML = "";
  let nextShown = false;
  for (const [name, ok] of gates) {
    const g = document.createElement("span");
    if (ok) { g.className = "gate open"; g.textContent = "✓ " + name; }
    else if (!nextShown) { g.className = "gate next"; g.textContent = "Next: " + name; nextShown = true; }
    else { g.className = "gate"; g.textContent = name; }
    box.appendChild(g);
  }

  const wrap = $("#funnel");
  if (!rows.length) { wrap.innerHTML = '<p class="empty">No views yet. Nothing to divide by.</p>'; return; }
  const table = document.createElement("table");
  table.innerHTML = "<thead><tr><th>Post (ref)</th><th>Channel</th><th>Views</th><th>Clicks</th><th>Leads</th><th>Click rate</th><th>Lead rate</th></tr></thead><tbody></tbody>";
  const body = table.querySelector("tbody");
  for (const r of rows) {
    const tr = document.createElement("tr");
    for (const v of [r.ref === "direct" ? "direct (no ref)" : r.ref.slice(0, 12) + "…", r.channel || "—", r.views, r.clicks, r.leads, pct(r.clickRate), pct(r.leadRate)]) {
      const td = document.createElement("td"); td.textContent = v; tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  wrap.innerHTML = ""; wrap.appendChild(table);
}

Promise.all([api("/api/founder-page/funnel"), api("/api/leads")])
  .then(([funnel, leads]) => render(funnel, leads.leads))
  .catch((error) => { $("#learning-note").textContent = error.message; });
