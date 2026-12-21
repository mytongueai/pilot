export const channels = {
  x: { name: "X", format: "Organic post", metric: "impressions" },
  linkedin: { name: "LinkedIn", format: "Organic post", metric: "impressions" },
  tiktok: { name: "TikTok", format: "Founder-recorded video script", metric: "views" },
  instagram: {
    name: "Instagram Reels",
    format: "Reel script plus caption",
    metric: "views",
    render({ source, product, audience }) {
      return [
        `On-screen demo: show ${product} with sample inputs.`,
        `Spoken line: ${source.claim}`,
        `Caption: For ${audience}.`,
      ].join("\n\n");
    },
  },
  "youtube-shorts": {
    name: "YouTube Shorts",
    format: "Shorts title plus script",
    metric: "views",
    render({ source, product }) {
      return [
        `Video title: A quick look at ${product}`,
        `Opening shot: show ${product} in use.`,
        `Voiceover: ${source.claim}`,
      ].join("\n\n");
    },
  },
};

export function videoDerivatives(selected, tiktokDrafts, profile) {
  return selected.flatMap((channel) => {
    const adapter = channels[channel];
    const body = adapter.render(profile);
    return tiktokDrafts.map(({ label, hook, cta }) => ({ channel, label, hook, body, cta }));
  });
}

export function xComposer(draft, betaUrl) {
  if (draft.channel !== "x" || betaUrl.protocol !== "https:") return null;
  const composer = new URL("https://x.com/intent/tweet");
  composer.search = new URLSearchParams({
    text: [draft.hook, draft.body, draft.cta].join("\n\n"),
    url: betaUrl.href,
  }).toString();
  return composer.href;
}
