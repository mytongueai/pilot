// Dispatch flag-on UI wiring. Loaded only when the server injects it with
// GROWTHLAB_DISPATCH_ENABLED=1. It never saves a profile or claim, never
// fetches source URLs in the browser, and never reruns a strategy.

const dispatchEnabled = document.documentElement.dataset.dispatch === "on";

function syncCueLink() {
  const form = document.getElementById("dispatch-cue-form");
  const input = document.getElementById("dispatch-product-url");
  const link = document.getElementById("dispatch-cue-link");
  if (!form || !input) return;
  const raw = input.value.trim();
  const target = raw ? `/factory?productUrl=${encodeURIComponent(raw)}#start` : "/factory#start";
  if (link) link.href = target;
  form.dataset.target = target;
}

function wireHomeCue() {
  const form = document.getElementById("dispatch-cue-form");
  const input = document.getElementById("dispatch-product-url");
  if (!form || !input) return;
  input.addEventListener("input", syncCueLink);
  syncCueLink();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const raw = input.value.trim();
    location.assign(raw ? `/factory?productUrl=${encodeURIComponent(raw)}#start` : "/factory#start");
  });
}

function wireFactoryProductUrl() {
  const factoryForm = document.getElementById("strategy-form");
  const input = document.getElementById("dispatch-product-url");
  const consent = document.getElementById("dispatch-product-url-consent");
  if (!factoryForm || !input || !factoryForm.contains(input)) return;
  const prefilled = new URLSearchParams(location.search).get("productUrl");
  if (prefilled && !input.value) input.value = prefilled;
  const syncConsent = () => {
    const hasValue = Boolean(input.value.trim());
    if (!consent) return;
    consent.disabled = !hasValue;
    consent.required = hasValue;
  };
  input.addEventListener("input", syncConsent);
  syncConsent();
}

if (dispatchEnabled) {
  wireHomeCue();
  wireFactoryProductUrl();
}
