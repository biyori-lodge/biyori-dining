function jsonRes(obj, status = 200, cacheSec = 0) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheSec > 0 ? `public, max-age=${cacheSec}` : "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}

function sanitizeSlug(raw) {
  return String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
}

export async function onRequestGet(context) {
  const kv = context.env.PENSION_NOTES;
  const reqUrl = new URL(context.request.url);
  const slug = sanitizeSlug(reqUrl.searchParams.get("id") || reqUrl.searchParams.get("s"));
  if (!slug) return jsonRes({ ok: false, error: "slug is required" }, 400);
  if (!kv) return jsonRes({ ok: true, configured: false, slug, opts: null }, 200, 30);

  try {
    const raw = await kv.get(`pub_opts:${slug}`);
    if (raw) {
      return jsonRes({ ok: true, configured: true, slug, opts: JSON.parse(raw) }, 200, 30);
    }
  } catch (_) {}
  return jsonRes({ ok: true, configured: false, slug, opts: null }, 200, 30);
}