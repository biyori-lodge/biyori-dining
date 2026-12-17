export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const rawSlug = (url.searchParams.get("s") || "demo").trim();
  const slug = rawSlug.replace(/[^a-zA-Z0-9_-]/g, "") || "demo";
  const isOwner = url.searchParams.get("role") === "owner";
  const ownerKey = String(url.searchParams.get("k") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);

  const appScope = isOwner
    ? `/owner/${encodeURIComponent(slug)}/`
    : `/p/${encodeURIComponent(slug)}/`;
  const startUrl = isOwner
    ? `${appScope}?k=${encodeURIComponent(ownerKey)}`
    : appScope;

  let name = isOwner ? "店舗管理｜オーナー専用" : "ご予約＆お天気";
  let shortName = isOwner ? "店舗管理" : "biyori";

  try {
    const jsonRes = await context.env.ASSETS.fetch(
      new Request(`${url.origin}/sites/${slug}.json`)
    );
    if (jsonRes.ok) {
      const site = await jsonRes.json();
      if (site.name) {
        name = isOwner ? `${site.name}｜店舗管理` : `${site.name}｜ご予約＆お天気`;
        shortName = isOwner
          ? `${site.app_short_name || site.name}管理`
          : (site.app_short_name || site.name);
      }
    }
  } catch (_) {}

  const iconCandidates = isOwner
    ? [`/sites/${slug}_owner.png`, "/owner-icon.png", `/sites/${slug}.png`, "/icon-512.png"]
    : [`/sites/${slug}.png`, "/icon-512.png"];

  let iconPath = "/icon-512.png";
  for (const cand of iconCandidates) {
    try {
      const headRes = await context.env.ASSETS.fetch(
        new Request(`${url.origin}${cand}`, { method: "HEAD" })
      );
      if (headRes.ok) {
        iconPath = cand;
        break;
      }
    } catch (_) {}
  }

  const icons = [
    {
      src: iconPath,
      sizes: "512x512",
      type: "image/png",
      purpose: "any maskable",
    },
  ];
  if (iconPath === "/icon-512.png") {
    icons.unshift({
      src: "/icon-192.png",
      sizes: "192x192",
      type: "image/png",
      purpose: "any maskable",
    });
  }

  const manifest = {
    id: appScope,
    name,
    short_name: shortName,
    start_url: startUrl,
    scope: appScope,
    display: "standalone",
    background_color: isOwner ? "#1C1917" : "#0B1120",
    theme_color: isOwner ? "#D95A32" : "#0B1120",
    icons,
  };

  return new Response(JSON.stringify(manifest), {
    headers: {
      "content-type": "application/manifest+json; charset=utf-8",
      "cache-control": isOwner ? "no-store" : "public, max-age=60",
    },
  });
}