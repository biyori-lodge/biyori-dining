// functions/api/note.js
// オーナーひと言投稿・即投稿4マス編集・店舗別Gemini APIキー暗号化管理（宿はAI常時ON／飲食はデフォルトOFF）

const MAX_STORED_NOTES = 40;
const MAX_BODY_BYTES = 16384;
const LIKE_COOLDOWN_SEC = 600;
const TRANSLATE_TIMEOUT_MS = 10000;
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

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

function getJstNow() {
  const now = new Date();
  return new Date(now.getTime() + 9 * 3600 * 1000);
}

function formatJstDate(jstDate) {
  const p = (n) => String(n).padStart(2, "0");
  return `${jstDate.getUTCFullYear()}-${p(jstDate.getUTCMonth() + 1)}-${p(jstDate.getUTCDate())}`;
}

function formatJstDateTime(jstDate) {
  const p = (n) => String(n).padStart(2, "0");
  return `${formatJstDate(jstDate)} ${p(jstDate.getUTCHours())}:${p(jstDate.getUTCMinutes())}:${p(jstDate.getUTCSeconds())}`;
}

function addDaysStr(baseYmd, days) {
  const m = String(baseYmd).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return baseYmd;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + days));
  return formatJstDate(d);
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function sanitizeSlug(raw) {
  return String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
}

function sanitizeToken(raw) {
  return String(raw || "").trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

function isAsciiOnly(text) {
  return /^[\x20-\x7E]+$/.test(String(text || ""));
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importAesKey(secretStr) {
  const keyHash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(secretStr))
  );
  return crypto.subtle.importKey("raw", keyHash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptPayload(secretStr, obj) {
  const key = await importAesKey(secretStr);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(obj))
  );
  return { v: 1, iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(ctBuf)) };
}

async function decryptPayload(secretStr, encObj) {
  const key = await importAesKey(secretStr);
  const ptBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(encObj.iv) },
    key,
    base64ToBytes(encObj.ct)
  );
  return JSON.parse(new TextDecoder().decode(ptBuf));
}

function maskApiKey(rawKey) {
  const k = String(rawKey || "").trim();
  if (!k) return "";
  if (k.length <= 10) return "設定済";
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

async function loadStoreAiConfig(env, kv, slug) {
  const encKey = String(env?.BOOKING_ENC_KEY || "").trim();
  if (!kv || !encKey || !slug) return null;
  try {
    const raw = await kv.get(`ai_cfg:${slug}`);
    if (!raw) return null;
    const enc = JSON.parse(raw);
    if (!enc || !enc.iv || !enc.ct) return null;
    const dec = await decryptPayload(encKey, enc);
    return {
      enabled: Boolean(dec?.enabled),
      api_key: String(dec?.api_key || "").trim()
    };
  } catch (_) {
    return null;
  }
}

async function saveStoreAiConfig(env, kv, slug, cfgObj) {
  const encKey = String(env?.BOOKING_ENC_KEY || "").trim();
  if (!encKey) {
    return { ok: false, error: "暗号化設定（BOOKING_ENC_KEY）が未設定のためAPIキーを保存できません。" };
  }
  if (!cfgObj) {
    await kv.delete(`ai_cfg:${slug}`);
    return { ok: true };
  }
  const enc = await encryptPayload(encKey, {
    enabled: Boolean(cfgObj.enabled),
    api_key: String(cfgObj.api_key || "").trim(),
    updated_at: new Date().toISOString()
  });
  await kv.put(`ai_cfg:${slug}`, JSON.stringify(enc));
  return { ok: true };
}

// 宿はシステム側GEMINI_API_KEYで常時ON、飲食店はデフォルトOFF（オーナー自身のAPIキー登録時のみON）
async function resolveEffectiveAi(env, kv, slug, site) {
  const stored = await loadStoreAiConfig(env, kv, slug);
  if (stored) {
    const hasOwnerKey = Boolean(stored.api_key);
    if (stored.enabled && hasOwnerKey) {
      return {
        enabled: true,
        apiKey: stored.api_key,
        source: "owner",
        has_owner_key: true,
        masked_key: maskApiKey(stored.api_key)
      };
    }
    return {
      enabled: false,
      apiKey: "",
      source: "off",
      has_owner_key: hasOwnerKey,
      masked_key: maskApiKey(stored.api_key)
    };
  }

  const isDining = site?.business_type === "dining";
  const allowEnvFallback = isDining
    ? site?.use_env_gemini === true
    : site?.use_env_gemini !== false;
  const envKey = String(env?.GEMINI_API_KEY || "").trim();
  if (allowEnvFallback && envKey) {
    return {
      enabled: true,
      apiKey: envKey,
      source: "env",
      has_owner_key: false,
      masked_key: ""
    };
  }

  return {
    enabled: false,
    apiKey: "",
    source: "off",
    has_owner_key: false,
    masked_key: ""
  };
}

function sanitizeQuickStamps(rawList) {
  if (!Array.isArray(rawList)) return null;
  const out = [];
  for (let i = 0; i < 4; i++) {
    const it = rawList[i] || {};
    const label = String(it.label || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 24);
    const text = String(it.text || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 80);
    out.push({ label, text });
  }
  return out;
}

async function verifyOwnerToken(context, reqUrl, slug, token) {
  if (!token || token.length < 12) {
    return { ok: false, reason: "トークンが不正です。" };
  }

  let site = null;
  try {
    const siteRes = await context.env.ASSETS.fetch(
      new Request(`${reqUrl.origin}/sites/${slug}.json`)
    );
    if (siteRes.ok) {
      site = await siteRes.json();
    }
  } catch (_) {}

  // 1) 環境変数 OWNER_TOKENS に一致すれば即OK（不一致でもここで止めず公開JSONのハッシュも照合する）
  let hadEnvEntry = false;
  if (context.env.OWNER_TOKENS) {
    try {
      const map = JSON.parse(context.env.OWNER_TOKENS);
      if (map && typeof map === "object" && typeof map[slug] === "string" && map[slug]) {
        hadEnvEntry = true;
        if (timingSafeEqualStr(map[slug], token)) {
          return { ok: true, site };
        }
      }
    } catch (_) {}
  }

  if (!site) {
    return {
      ok: false,
      reason: hadEnvEntry ? "投稿キーが一致しません。" : "施設設定ファイルが見つかりません。"
    };
  }

  // 2) 公開JSON（sites/<slug>.json）の owner_token_hash と照合
  const expectedHash = String(site?.owner_token_hash || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expectedHash)) {
    return {
      ok: false,
      reason: hadEnvEntry
        ? "投稿キーが一致しません。"
        : "投稿キーが公開設定に未反映です。管理設定から公開JSONを再出力して反映してください。"
    };
  }
  const inputHash = await sha256Hex(token);
  if (timingSafeEqualStr(expectedHash, inputHash)) {
    return { ok: true, site };
  }
  return {
    ok: false,
    reason: "投稿キーが無効です（公開JSONのハッシュとQRコードのキーが一致しません）。"
  };
}

async function loadStoreNotes(kv, slug) {
  try {
    const raw = await kv.get(`notes:${slug}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.notes)) {
        return {
          note_title: String(parsed.note_title || "").trim(),
          quick_stamps: Array.isArray(parsed.quick_stamps) ? parsed.quick_stamps : null,
          notes: parsed.notes
        };
      }
    }
  } catch (_) {}
  return { note_title: "", quick_stamps: null, notes: [] };
}

async function saveStoreNotes(kv, slug, storeData) {
  const sorted = [...(storeData.notes || [])]
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, MAX_STORED_NOTES);
  await kv.put(
    `notes:${slug}`,
    JSON.stringify({
      note_title: storeData.note_title || "",
      quick_stamps: Array.isArray(storeData.quick_stamps) ? storeData.quick_stamps : null,
      updated_at: new Date().toISOString(),
      notes: sorted
    })
  );
  return sorted;
}

function filterActiveNotes(notes, todayYmd) {
  return notes
    .filter((n) => Number(n.deleted || 0) !== 1 && String(n.expires_date || n.date || "").slice(0, 10) >= todayYmd)
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
}

async function translateNoteToEn(apiKey, env, jaText, areaName = "the local area", isDining = false) {
  const cleanJa = String(jaText || "").replace(/\r?\n/g, " ").trim();
  if (!cleanJa) return { text: "", status: "empty" };
  if (isAsciiOnly(cleanJa)) return { text: cleanJa.slice(0, 160), status: "ascii" };
  if (!apiKey) return { text: "", status: "ai_off" };

  const envModel = String(env.GEMINI_MODEL_NAME || "").trim();
  const candidates = Array.from(
    new Set([envModel, DEFAULT_GEMINI_MODEL, "gemini-2.5-flash"].filter(Boolean))
  );

  const area = String(areaName || "the local area").slice(0, 40);
  const roleDesc = isDining
    ? `the friendly owner of a local independent cafe/restaurant in ${area}`
    : `the friendly host of a small independent lodge in ${area}`;

  const prompt = `Translate the following short daily note written by ${roleDesc} into warm, natural, casual English for guests.

Rules:
- Output ONLY the translated English sentence(s). No quotes, no explanations, no extra commentary.
- Keep it short and heartfelt (under 140 characters). Avoid robotic literal translations.

Japanese note:
${cleanJa}`;

  let lastStatus = "unknown";

  for (const model of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.35 }
          }),
          signal: controller.signal
        }
      );

      if (!res.ok) {
        let errShort = "";
        try {
          const errJson = await res.json();
          errShort = String(errJson?.error?.message || "").slice(0, 45);
        } catch (_) {}
        lastStatus = `http_${res.status}_${model}${errShort ? `:${errShort}` : ""}`;
        if (res.status === 401 || res.status === 403) break;
        continue;
      }

      const data = await res.json();
      const txt = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "")
        .replace(/\r?\n/g, " ")
        .trim()
        .replace(/^["']|["']$/g, "");
      if (txt) {
        return { text: txt.slice(0, 160), status: "ok" };
      }
      lastStatus = `empty_resp_${model}`;
    } catch (e) {
      lastStatus = e?.name === "AbortError" ? `timeout_${model}` : `fetch_err_${model}`;
    } finally {
      clearTimeout(timer);
    }
  }

  return { text: "", status: lastStatus };
}

async function buildOwnerDrafts(apiKey, env, ctx, site) {
  const isDining = site?.business_type === "dining";
  const area = String(ctx.area_name || site?.area_name || "周辺").slice(0, 30);
  const storeName = String(site?.name || "お店").slice(0, 30);
  const isSnow = Boolean(ctx.is_snow);
  const mode = ctx.mode === "season" ? "season" : "daily";
  const wText = String(ctx.weather_text || "曇り").slice(0, 20);
  const maxT = ctx.max_t ?? "-";
  const minT = ctx.min_t ?? "-";
  const snowCm = Number(ctx.snow_cm || 0);
  const rainMm = Number(ctx.rain_mm || 0);
  const warnStr = String(ctx.warn_text || "なし").slice(0, 80);

  const fallback = isDining
    ? [
        { label: "🍽️ 本日の営業", text: `本日も元気に営業しています！${wText}予報の${area}ですが、温かいお料理でお待ちしています。` },
        { label: "🍻 席のご案内", text: `今日のお席、まだ余裕があります！お仕事帰りやお出かけのついでにお気軽にどうぞ。` },
        { label: "☕ ほっこり系", text: `最高${maxT}℃／最低${minT}℃の予報です。ほっと一息つきにぜひお立ち寄りください。` }
      ]
    : (mode === "season"
      ? [
          { label: "🌿 季節の便り", text: `${area}は季節の移ろいを感じる穏やかな陽気です。またのお越しをお待ちしています！` },
          { label: "🏔️ 現地の様子", text: `最近の${area}は朝晩が心地よい空気です。次の山旅の計画にぜひ覗いてくださいね。` },
          { label: "☕ ほっこり系", text: `お変わりありませんか？${area}でのんびり過ごしたくなったら、いつでもお待ちしております。` }
        ]
      : (isSnow
        ? [
            {
              label: "❄️ 雪況・ゲレンデ系",
              text: snowCm >= 10
                ? `今朝はしっかり雪が降っています（予想${Math.round(snowCm)}cm）！いいコンディションが期待できそうです。`
                : `本日の${area}は${wText}予報です。ご自身のペースで雪山を楽しんでくださいね！`
            },
            {
              label: "🌤️ 天気・安心系",
              text: warnStr !== "なし"
                ? `${warnStr}が出ています。足元や雪道に気をつけてお過ごしください。`
                : `最高${maxT}℃／最低${minT}℃の予報です。暖かくしてお出かけください。`
            },
            { label: "♨️ ほっこり系", text: "冷え込む一日になりそうです。滑り終わったら温かいお風呂でゆっくり温まってくださいね。" }
          ]
        : [
            {
              label: "🌿 お出かけ系",
              text: rainMm >= 5
                ? `本日は雨予報（${Math.round(rainMm)}mm）です。雨具があると安心ですよ！`
                : `本日の${area}は${wText}（最高${maxT}℃）！気持ちのいい一日をお楽しみください。`
            },
            {
              label: "🌤️ 天気・安心系",
              text: warnStr !== "なし"
                ? `${warnStr}が発表中です。最新の天気と安全に気をつけてお過ごしください。`
                : `朝晩は${minT}℃前後まで冷えます。羽織るものが1枚あると快適ですよ。`
            },
            { label: "♨️ ほっこり系", text: "どうぞ良い一日をお過ごしください！お立ち寄りをお待ちしています。" }
          ]));

  if (!apiKey) return fallback;

  const model = String(env.GEMINI_MODEL_NAME || DEFAULT_GEMINI_MODEL).trim();
  const rolePrompt = isDining
    ? `あなたは${area}にある小さな個人飲食店「${storeName}」の気さくな店主です。`
    : `あなたは${area}にある小さな個人ペンションの気さくなオーナーです。`;
  const modeDesc = mode === "season"
    ? "30日間表示される『季節のお知らせ』"
    : "今日だけ表示される『本日のひと言』";

  const prompt = `${rolePrompt}
お客様スマホに表示する「${modeDesc}」の下書きを3パターン作ってください。
【本日の条件】天気:${wText} / 最高:${maxT}℃ / 最低:${minT}℃ / ${isSnow ? `予想降雪:${snowCm}cm` : `予想降水:${rainMm}mm`} / 警報注意報:${warnStr}
【厳守ルール】
- 各案は35〜55文字以内の短い1〜2文。
- 堅苦しい敬語やAIっぽい挨拶は避け、黒板にチョークで書くような温かい肉声にする。
- JSON配列のみで返す: [{"label":"案1見出し","text":"本文"},{"label":"案2見出し","text":"本文"},{"label":"案3見出し","text":"本文"}]`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.75, responseMimeType: "application/json" }
        })
      }
    );
    if (!res.ok) return fallback;
    const data = await res.json();
    const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(txt);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const cleaned = parsed
        .slice(0, 3)
        .filter((x) => x && typeof x.text === "string" && x.text.trim())
        .map((x) => ({
          label: String(x.label || "✨ AI案").slice(0, 16),
          text: String(x.text).trim().slice(0, 80)
        }));
      if (cleaned.length > 0) return cleaned;
    }
  } catch (_) {}
  return fallback;
}

export async function onRequestGet(context) {
  const kv = context.env.PENSION_NOTES;
  const reqUrl = new URL(context.request.url);
  const slug = sanitizeSlug(reqUrl.searchParams.get("id") || reqUrl.searchParams.get("s"));

  if (!slug) return jsonRes({ ok: false, error: "slug is required", notes: [], active_notes: [] }, 400);
  if (!kv) {
    return jsonRes({ ok: false, kv_ready: false, slug, note_title: "", notes: [], active_notes: [] }, 200);
  }

  const todayYmd = formatJstDate(getJstNow());
  const store = await loadStoreNotes(kv, slug);
  const activeNotes = filterActiveNotes(store.notes, todayYmd);

  const since3d = addDaysStr(todayYmd, -3);
  const recentLikes = store.notes
    .filter((n) => Number(n.deleted || 0) !== 1 && String(n.date || "").slice(0, 10) >= since3d)
    .reduce((sum, n) => sum + Math.max(0, Number(n.likes || 0)), 0);

  return jsonRes({
    ok: true,
    kv_ready: true,
    slug,
    today: todayYmd,
    note_title: store.note_title,
    recent_likes: recentLikes,
    active_notes: activeNotes,
    notes: store.notes
  }, 200, 0);
}

export async function onRequestPost(context) {
  const kv = context.env.PENSION_NOTES;
  if (!kv) {
    return jsonRes({ ok: false, error: "Cloudflare KV (PENSION_NOTES) が未設定です。" }, 503);
  }

  const reqUrl = new URL(context.request.url);
  const originHeader = (context.request.headers.get("Origin") || "").trim();
  if (originHeader && originHeader !== reqUrl.origin) {
    return jsonRes({ ok: false, error: "許可されていない送信元です。" }, 403);
  }

  const rawText = await context.request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return jsonRes({ ok: false, error: "リクエストサイズが大きすぎます。" }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch (_) {
    return jsonRes({ ok: false, error: "Invalid JSON" }, 400);
  }

  const slug = sanitizeSlug(body?.id || body?.slug);
  const action = String(body?.action || "upsert").trim();
  if (!slug) return jsonRes({ ok: false, error: "店舗IDが指定されていません。" }, 400);

  const todayYmd = formatJstDate(getJstNow());

  // お客様からの「👍 見たよ」
  if (action === "like") {
    if (originHeader !== reqUrl.origin) {
      return jsonRes({ ok: false, error: "不正なリクエスト元です。" }, 403);
    }
    const noteId = String(body?.note_id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48);
    if (!noteId) return jsonRes({ ok: false, error: "note_id is required" }, 400);

    const ip = context.request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = (await sha256Hex(`${ip}:${slug}:${noteId}`)).slice(0, 24);
    const guardKey = new Request(`${reqUrl.origin}/__like_guard/${ipHash}`, { method: "GET" });
    try {
      const hit = await caches.default.match(guardKey);
      if (hit) {
        return jsonRes({ ok: true, note_id: noteId, throttled: true });
      }
    } catch (_) {}

    const store = await loadStoreNotes(kv, slug);
    const target = store.notes.find((n) => n.id === noteId && Number(n.deleted || 0) !== 1);
    if (!target) return jsonRes({ ok: false, error: "対象の投稿が見つかりません。" }, 404);
    target.likes = Math.max(0, Number(target.likes || 0)) + 1;
    await saveStoreNotes(kv, slug, store);

    try {
      context.waitUntil(
        caches.default.put(
          guardKey,
          new Response("1", { headers: { "Cache-Control": `public, max-age=${LIKE_COOLDOWN_SEC}` } })
        )
      );
    } catch (_) {}

    return jsonRes({ ok: true, note_id: noteId, likes: target.likes });
  }

  // 以下はオーナー操作（トークン検証必須）
  const token = sanitizeToken(body?.token);
  const auth = await verifyOwnerToken(context, reqUrl, slug, token);
  if (!auth.ok) {
    return jsonRes({ ok: false, error: auth.reason }, 403);
  }

  if (action === "verify") {
    const [store, ai] = await Promise.all([
      loadStoreNotes(kv, slug),
      resolveEffectiveAi(context.env, kv, slug, auth.site)
    ]);
    const activeNotes = filterActiveNotes(store.notes, todayYmd);
    const since3d = addDaysStr(todayYmd, -3);
    const recentLikes = store.notes
      .filter((n) => Number(n.deleted || 0) !== 1 && String(n.date || "").slice(0, 10) >= since3d)
      .reduce((sum, n) => sum + Math.max(0, Number(n.likes || 0)), 0);
    return jsonRes({
      ok: true,
      note_title: store.note_title,
      quick_stamps: store.quick_stamps,
      ai_config: {
        enabled: ai.enabled,
        source: ai.source,
        has_owner_key: ai.has_owner_key,
        masked_key: ai.masked_key
      },
      recent_likes: recentLikes,
      active_notes: activeNotes
    });
  }

  // 即投稿4マスの保存／初期値リセット
  if (action === "save_stamps") {
    const store = await loadStoreNotes(kv, slug);
    if (body?.reset === true) {
      store.quick_stamps = null;
    } else {
      const cleaned = sanitizeQuickStamps(body?.quick_stamps);
      if (!cleaned) {
        return jsonRes({ ok: false, error: "即投稿データ（4マス）が不正です。" }, 400);
      }
      store.quick_stamps = cleaned;
    }
    await saveStoreNotes(kv, slug, store);
    return jsonRes({ ok: true, quick_stamps: store.quick_stamps });
  }

  // オーナー自身のGemini APIキー・ON/OFF設定の保存（AES-256-GCM暗号化）
  if (action === "save_ai_config") {
    if (body?.clear_key === true) {
      await saveStoreAiConfig(context.env, kv, slug, null);
      const ai = await resolveEffectiveAi(context.env, kv, slug, auth.site);
      return jsonRes({
        ok: true,
        ai_config: {
          enabled: ai.enabled,
          source: ai.source,
          has_owner_key: ai.has_owner_key,
          masked_key: ai.masked_key
        }
      });
    }

    const prev = await loadStoreAiConfig(context.env, kv, slug);
    const inputKey = String(body?.api_key || "").trim().slice(0, 120);
    const effKey = inputKey || String(prev?.api_key || "").trim();
    const wantEnabled = Boolean(body?.enabled);

    if (wantEnabled && !effKey) {
      return jsonRes(
        { ok: false, error: "AI機能をONにするには、オーナー様のGemini APIキーを入力してください。" },
        400
      );
    }

    const sv = await saveStoreAiConfig(context.env, kv, slug, {
      enabled: wantEnabled,
      api_key: effKey
    });
    if (!sv.ok) {
      return jsonRes({ ok: false, error: sv.error }, 503);
    }

    const ai = await resolveEffectiveAi(context.env, kv, slug, auth.site);
    return jsonRes({
      ok: true,
      ai_config: {
        enabled: ai.enabled,
        source: ai.source,
        has_owner_key: ai.has_owner_key,
        masked_key: ai.masked_key
      }
    });
  }

  if (action === "draft") {
    const ai = await resolveEffectiveAi(context.env, kv, slug, auth.site);
    if (!ai.enabled || !ai.apiKey) {
      return jsonRes(
        { ok: false, error: "AI機能は現在オフです。下の「🤖 AI設定」からオーナー様のGemini APIキーを登録してONにしてください。" },
        400
      );
    }
    const drafts = await buildOwnerDrafts(ai.apiKey, context.env, body?.context || {}, auth.site);
    return jsonRes({ ok: true, drafts });
  }

  const store = await loadStoreNotes(kv, slug);
  if (typeof body?.note_title === "string" && body.note_title.trim()) {
    store.note_title = body.note_title.trim().slice(0, 20);
  }

  if (action === "delete") {
    const delId = String(body?.note?.id || body?.note_id || "").trim();
    if (!delId) return jsonRes({ ok: false, error: "削除対象IDがありません。" }, 400);
    const found = store.notes.find((n) => n.id === delId);
    if (found) {
      found.deleted = 1;
    } else {
      store.notes.unshift({
        id: delId,
        date: todayYmd,
        body: "",
        body_en: "",
        mode: "daily",
        expires_date: todayYmd,
        likes: 0,
        source: "pc",
        created_at: formatJstDateTime(getJstNow()),
        deleted: 1
      });
    }
    const saved = await saveStoreNotes(kv, slug, store);
    return jsonRes({ ok: true, active_notes: filterActiveNotes(saved, todayYmd) });
  }

  // action === "upsert"
  const rawNote = body?.note || {};
  const cleanBody = String(rawNote.body || body?.body || "").replace(/\r?\n/g, " ").trim().slice(0, 100);
  if (!cleanBody) {
    return jsonRes({ ok: false, error: "ひと言の内容を入力してください。" }, 400);
  }

  const jstNow = getJstNow();
  const mode = (rawNote.mode || body?.mode) === "season" ? "season" : "daily";
  const postDate = String(rawNote.date || todayYmd).slice(0, 10);
  const expiresDate = String(
    rawNote.expires_date || (mode === "season" ? addDaysStr(postDate, 30) : postDate)
  ).slice(0, 10);
  const createdAt = String(rawNote.created_at || formatJstDateTime(jstNow)).slice(0, 19);
  const randHex = Math.floor(Math.random() * 65535).toString(16).padStart(4, "0");
  const noteId = String(rawNote.id || `${createdAt.replace(/[- :]/g, "").replace(/^(\d{8})(\d{6})$/, "$1_$2")}_${randHex}`).slice(0, 40);
  const source = (rawNote.source || body?.source) === "mobile" ? "mobile" : "pc";

  const idx = store.notes.findIndex((n) => n.id === noteId);
  let bodyEn = String(rawNote.body_en || body?.body_en || "").replace(/\r?\n/g, " ").trim().slice(0, 160);
  if (!bodyEn && idx >= 0 && store.notes[idx].body === cleanBody && store.notes[idx].body_en) {
    bodyEn = String(store.notes[idx].body_en).slice(0, 160);
  }

  let translateStatus = bodyEn ? "provided" : "skipped";
  if (!bodyEn) {
    const ai = await resolveEffectiveAi(context.env, kv, slug, auth.site);
    if (ai.enabled && ai.apiKey) {
      const areaHint = auth.site?.area_name_en || auth.site?.area_name || "the local area";
      const tr = await translateNoteToEn(
        ai.apiKey,
        context.env,
        cleanBody,
        areaHint,
        auth.site?.business_type === "dining"
      );
      bodyEn = tr.text;
      translateStatus = tr.status;
    } else {
      translateStatus = "ai_off";
    }
  }

  const record = {
    id: noteId,
    date: postDate,
    body: cleanBody,
    body_en: bodyEn,
    mode,
    expires_date: expiresDate,
    likes: idx >= 0 ? Math.max(Number(store.notes[idx].likes || 0), Number(rawNote.likes || 0)) : Math.max(0, Number(rawNote.likes || 0)),
    source,
    created_at: createdAt,
    deleted: 0
  };

  if (idx >= 0) store.notes[idx] = record;
  else store.notes.unshift(record);

  const saved = await saveStoreNotes(kv, slug, store);
  return jsonRes({
    ok: true,
    note: record,
    translate_status: translateStatus,
    active_notes: filterActiveNotes(saved, todayYmd)
  });
}