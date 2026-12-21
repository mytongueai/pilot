const $ = (s) => document.querySelector(s);
async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove("show"), 1800);
}
let selected = null;

function renderPinches(pinches) {
  const box = $("#pinches"); box.innerHTML = "";
  pinches.forEach((k) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "kchip" + (k.id === selected ? " sel" : "");
    b.textContent = k.label;
    b.addEventListener("click", async () => {
      try {
        await api("/api/pinches/select", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pinch: k.id }) });
        selected = k.id; renderPinches(pinches); toast("Pinch set: " + k.label);
      } catch (error) { toast(error.message); }
    });
    box.appendChild(b);
  });
}

async function load() {
  const [settings, pinches] = await Promise.all([api("/api/settings"), api("/api/pinches")]);
  $("#founder-name").value = settings.founderName || "";
  $("#timezone").value = settings.timezone || "America/Los_Angeles";
  $("#blocked-phrases").value = (settings.blockedPhrases || []).join("\n");
  selected = pinches.selected;
  renderPinches(pinches.pinches);
}

$("#save").addEventListener("click", async () => {
  try {
    await api("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ founderName: $("#founder-name").value, timezone: $("#timezone").value, blockedPhrases: $("#blocked-phrases").value.split("\n") }) });
    $("#status").textContent = "Saved.";
    toast("Settings saved.");
  } catch (error) { $("#status").textContent = error.message; }
});

load().catch((error) => { $("#status").textContent = error.message; });
