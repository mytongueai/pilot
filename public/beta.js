const form = document.querySelector("#beta-form");
const status = document.querySelector("#beta-status");

// Keep the tracked link ref when the visitor opens the full offer page.
const visitRef = (() => { const q = new URLSearchParams(location.search); return q.get("ref") ?? q.get("r"); })();
const offerLink = document.querySelector("#offer-link");
if (offerLink && visitRef && /^[A-Za-z0-9_-]{1,128}$/.test(visitRef)) offerLink.href = "/p/pilot?ref=" + visitRef;

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  status.textContent = "";
  try {
    const response = await fetch("/api/beta", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: form.elements.email.value,
        consent: form.elements.consent.checked,
        attribution: (() => { const q = new URLSearchParams(location.search); return q.get("ref") ?? q.get("r"); })(),
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    form.reset();
    status.textContent = "Your request was recorded. I reply to every request.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
