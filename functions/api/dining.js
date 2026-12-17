// functions/api/dining.js
// 飲食店向け予約・席枠・臨時休業／臨時営業・店舗基本情報・暗号化常連ロッカーAPI（OSS汎用版）

import { resolveStoreLineConfig, saveStoreLineConfig, sendLineOwnerPush } from "./_line.js";

const MAX_BODY_BYTES = 32768;
const MAX_CRM_BODY_BYTES = 524288; // 512KB（暗号化常連カルテ同期用）
const MAX_STORED_BOOKINGS = 400;
const PII_AFTER_VISIT_DAYS = 14;
const HOLIDAYS_JP_URL = "https://holidays-jp.github.io/api/v1/date.json";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const TRANSLATE_TIMEOUT_MS = 12000;

const WD_JP = ["日", "月", "火", "水", "木", "金", "土"];
const ACTIVE_STATUSES = new Set(["pending", "confirmed", "visited"]);
const ALL_STATUSES = new Set(["pending", "confirmed", "visited", "canceled", "no_show"]);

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
  return new Date(Date.now() + 9 * 3600 * 1000);
}

function formatJstDate(jstDate) {
  const p = (n) => String(n).padStart(2, "0");
  return `${jstDate.getUTCFullYear()}-${p(jstDate.getUTCMonth() + 1)}-${p(jstDate.getUTCDate())}`;
}

function formatJstDateTime(jstDate) {
  const p = (n) => String(n).padStart(2, "0");
  return `${formatJstDate(jstDate)}T${p(jstDate.getUTCHours())}:${p(jstDate.getUTCMinutes())}:${p(jstDate.getUTCSeconds())}+09:00`;
}

function addDaysYmd(ymd, delta) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return formatJstDate(dt);
}

function getWeekdayUtc(ymd) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function isValidYmd(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function daysBetween(ymdA, ymdB) {
  const a = Date.UTC(...ymdA.split("-").map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))));
  const b = Date.UTC(...ymdB.split("-").map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))));
  return Math.round((b - a) / 86400000);
}

function sanitizeSlug(raw) {
  return String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
}

function sanitizeToken(raw) {
  return String(raw || "").trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

function sanitizeId(raw) {
  return String(raw || "").trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

function clampInt(val, min, max, fallback) {
  const n = Math.floor(Number(val));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function toNfkcClean(raw) {
  return String(raw ?? "").normalize("NFKC").replace(/[\r\n\t]+/g, " ").trim();
}

function isValidEmail(email) {
  return /^[^@\s]+@[^@\s]+\.[a-zA-Z]{2,}$/.test(String(email || ""));
}

function sanitizeHttpUrl(raw, maxLen = 240) {
  const s = String(raw || "").trim().slice(0, maxLen);
  return /^https?:\/\//i.test(s) ? s : "";
}

function sanitizeBirthday(raw) {
  const s = toNfkcClean(raw).slice(0, 16);
  if (!s) return "";
  const m = s.match(/^(\d{1,2})\s*(?:月|\/|-)\s*(\d{1,2})?\s*日?$/);
  if (m) {
    const mo = Number(m[1]);
    const da = m[2] ? Number(m[2]) : 0;
    if (mo >= 1 && mo <= 12) {
      if (da >= 1 && da <= 31) return `${mo}月${da}日`;
      return `${mo}月`;
    }
  }
  return "";
}

function normalizePhoneDom(raw) {
  const s = toNfkcClean(raw)
    .replace(/[ー―−‐－–—]+/g, "-")
    .replace(/[()（）\s\u3000]+/g, "");
  if (s.startsWith("+")) {
    const body = s.slice(1).replace(/[^0-9-]/g, "").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
    return body ? `+${body}` : "";
  }
  const digits = s.replace(/\D/g, "");
  if (digits.length === 11 && /^(090|080|070|050)/.test(digits)) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    const hOnly = s.replace(/[^0-9-]/g, "").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
    if (hOnly.replace(/\D/g, "") === digits && hOnly.includes("-")) return hOnly;
    if (/^(03|06)/.test(digits)) return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;
    return digits;
  }
  return digits;
}

function parseSlotStartMinutes(slot) {
  const raw = String(slot?.label || slot?.short || "");
  const m = raw.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 29 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function parseOverrideVal(v) {
  if (v === "open") return "open";
  if (v === true || v === "close") return "close";
  return "";
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

function randomHex(byteLen) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("");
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
  const keyHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(secretStr)));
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

// ひと言タブで登録されたオーナー様Gemini APIキー（ai_cfg:<slug>）を共通利用
async function resolveStoreAi(env, kv, slug, site) {
  const encKey = String(env?.BOOKING_ENC_KEY || "").trim();
  if (kv && encKey && slug) {
    try {
      const raw = await kv.get(`ai_cfg:${slug}`);
      if (raw) {
        const enc = JSON.parse(raw);
        if (enc && enc.iv && enc.ct) {
          const dec = await decryptPayload(encKey, enc);
          const apiKey = String(dec?.api_key || "").trim();
          if (dec?.enabled && apiKey) {
            return { enabled: true, apiKey, source: "owner" };
          }
          return { enabled: false, apiKey: "", source: "off" };
        }
      }
    } catch (_) {}
  }
  if (site?.use_env_gemini === true) {
    const envKey = String(env?.GEMINI_API_KEY || "").trim();
    if (envKey) return { enabled: true, apiKey: envKey, source: "env" };
  }
  return { enabled: false, apiKey: "", source: "off" };
}

// 未入力の英語フィールドだけを1回のGemini APIコールでまとめて翻訳（入力済みの英語は絶対に上書きしない）
async function translateMissingDiningFields(apiKey, env, cfgObj) {
  if (!apiKey || !cfgObj) return { ok: false, count: 0, cfg: cfgObj };

  const tasks = [];
  const storeName = String(cfgObj.store?.name || "").trim();
  const storeNameEn = String(cfgObj.store?.name_en || "").trim();
  if (storeName && !storeNameEn) {
    tasks.push({ key: "store_name", text: storeName, kind: "restaurant name" });
  }

  (cfgObj.slots || []).forEach((sl, i) => {
    if (sl?.label && !String(sl.label_en || "").trim()) {
      tasks.push({ key: `slot_${i}`, text: sl.label, kind: "dining reservation time slot (keep times like 12:00-14:00)" });
    }
  });
  (cfgObj.courses || []).forEach((c, i) => {
    if (c?.label && !String(c.label_en || "").trim()) {
      tasks.push({ key: `course_${i}`, text: c.label, kind: "food course menu item" });
    }
  });
  (cfgObj.drinks || []).forEach((d, i) => {
    if (d?.label && !String(d.label_en || "").trim()) {
      tasks.push({ key: `drink_${i}`, text: d.label, kind: "drink plan option" });
    }
  });

  const noticeJa = String(cfgObj.notice_text || "").trim();
  const noticeEn = String(cfgObj.notice_text_en || "").trim();
  if (noticeJa && !noticeEn) {
    tasks.push({ key: "notice_text", text: noticeJa, kind: "short restaurant booking note" });
  }

  if (!tasks.length) return { ok: true, count: 0, cfg: cfgObj };

  const inputMap = {};
  tasks.forEach((t) => { inputMap[t.key] = t.text; });

  const prompt = `Translate the following Japanese restaurant reservation labels into concise, natural English for foreign guests.
Rules:
- Return ONLY a valid JSON object with the exact same keys.
- Keep time ranges (e.g. "12:00-14:00", "21:00-Last") and prices (e.g. "¥2,000") clean and readable.
- Translate "昼" as "Lunch", "夜①"/"夜1" as "Dinner 1", "夜②"/"夜2" as "Dinner 2", "お席のみ" as "Seat Only (Order on arrival)", "飲み放題なし" as "No All-You-Can-Drink".
- Keep each label concise so it fits nicely on a smartphone button.

Input JSON:
${JSON.stringify(inputMap, null, 2)}`;

  const envModel = String(env.GEMINI_MODEL_NAME || "").trim();
  const candidates = Array.from(new Set([envModel, DEFAULT_GEMINI_MODEL, "gemini-2.5-flash"].filter(Boolean)));

  let translatedMap = null;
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
            generationConfig: { temperature: 0.25, responseMimeType: "application/json" }
          }),
          signal: controller.signal
        }
      );
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) break;
        continue;
      }
      const data = await res.json();
      const txt = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
      const parsed = JSON.parse(txt);
      if (parsed && typeof parsed === "object") {
        translatedMap = parsed;
        break;
      }
    } catch (_) {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  if (!translatedMap) return { ok: false, count: 0, cfg: cfgObj };

  let applied = 0;
  if (translatedMap.store_name && cfgObj.store && !String(cfgObj.store.name_en || "").trim()) {
    cfgObj.store.name_en = toNfkcClean(translatedMap.store_name).slice(0, 60);
    if (cfgObj.store.name_en) applied++;
  }
  (cfgObj.slots || []).forEach((sl, i) => {
    const v = translatedMap[`slot_${i}`];
    if (v && !String(sl.label_en || "").trim()) {
      sl.label_en = toNfkcClean(v).slice(0, 48);
      if (sl.label_en) applied++;
    }
  });
  (cfgObj.courses || []).forEach((c, i) => {
    const v = translatedMap[`course_${i}`];
    if (v && !String(c.label_en || "").trim()) {
      c.label_en = toNfkcClean(v).slice(0, 60);
      if (c.label_en) applied++;
    }
  });
  (cfgObj.drinks || []).forEach((d, i) => {
    const v = translatedMap[`drink_${i}`];
    if (v && !String(d.label_en || "").trim()) {
      d.label_en = toNfkcClean(v).slice(0, 60);
      if (d.label_en) applied++;
    }
  });
  if (translatedMap.notice_text && !String(cfgObj.notice_text_en || "").trim()) {
    cfgObj.notice_text_en = String(translatedMap.notice_text).replace(/\r\n/g, "\n").trim().slice(0, 400);
    if (cfgObj.notice_text_en) applied++;
  }

  return { ok: true, count: applied, cfg: cfgObj };
}

async function loadSiteJson(context, reqUrl, slug) {
  try {
    const res = await context.env.ASSETS.fetch(new Request(`${reqUrl.origin}/sites/${slug}.json`));
    if (res.ok) return await res.json();
  } catch (_) {}
  return null;
}

async function verifyOwnerToken(context, reqUrl, slug, token) {
  if (!token || token.length < 12) return { ok: false, reason: "認証トークンが不正です。" };
  const site = await loadSiteJson(context, reqUrl, slug);
  let hadEnvEntry = false;
  if (context.env.OWNER_TOKENS) {
    try {
      const map = JSON.parse(context.env.OWNER_TOKENS);
      if (map && typeof map === "object" && typeof map[slug] === "string" && map[slug]) {
        hadEnvEntry = true;
        if (timingSafeEqualStr(map[slug], token)) return { ok: true, site };
      }
    } catch (_) {}
  }
  if (!site) return { ok: false, reason: hadEnvEntry ? "オーナーキーが一致しません。" : "店舗設定ファイルが見つかりません。" };
  const expectedHash = String(site?.owner_token_hash || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expectedHash)) {
    return { ok: false, reason: "オーナーキーが未設定です。" };
  }
  const inputHash = await sha256Hex(token);
  return timingSafeEqualStr(expectedHash, inputHash)
    ? { ok: true, site }
    : { ok: false, reason: "オーナーキーが無効です。" };
}

async function fetchHolidaysCached(context) {
  const cacheKey = new Request("https://holidays-jp.github.io/api/v1/date.json", { method: "GET" });
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return await hit.json();
  } catch (_) {}
  try {
    const res = await fetch(HOLIDAYS_JP_URL);
    if (res.ok) {
      const data = await res.json();
      try {
        context.waitUntil(
          caches.default.put(
            cacheKey,
            new Response(JSON.stringify(data), {
              headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=86400" }
            })
          )
        );
      } catch (_) {}
      return data;
    }
  } catch (_) {}
  return {};
}

async function loadJsonKv(kv, key, fallback) {
  try {
    const raw = await kv.get(key);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return fallback;
}

async function loadDiningConfigOverride(kv, slug) {
  const data = await loadJsonKv(kv, `dining_cfg:${slug}`, null);
  return (data && typeof data === "object") ? data : null;
}

async function loadDiningIndex(kv, slug) {
  const data = await loadJsonKv(kv, `dining_idx:${slug}`, { items: [] });
  return Array.isArray(data?.items) ? data.items : [];
}

async function saveDiningIndex(kv, slug, items, todayYmd) {
  const cutoff = addDaysYmd(todayYmd, -35);
  const pruned = (items || [])
    .filter((it) => it && it.booking_id && (!it.visit_date || it.visit_date >= cutoff))
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, MAX_STORED_BOOKINGS);
  await kv.put(
    `dining_idx:${slug}`,
    JSON.stringify({ updated_at: new Date().toISOString(), items: pruned })
  );
  return pruned;
}

async function loadDiningBlocks(kv, slug) {
  const data = await loadJsonKv(kv, `dining_blocks:${slug}`, { blocks: {} });
  return (data && typeof data.blocks === "object" && data.blocks) ? data.blocks : {};
}

async function saveDiningBlocks(kv, slug, blocksObj, todayYmd) {
  const cutoff = addDaysYmd(todayYmd, -7);
  const clean = {};
  for (const [d, val] of Object.entries(blocksObj || {})) {
    if (!isValidYmd(d) || d < cutoff || !val || typeof val !== "object") continue;
    const entry = {};
    for (const [k, v] of Object.entries(val)) {
      const ov = parseOverrideVal(v);
      if (ov) entry[k] = ov;
    }
    if (Object.keys(entry).length > 0) clean[d] = entry;
  }
  await kv.put(
    `dining_blocks:${slug}`,
    JSON.stringify({ updated_at: new Date().toISOString(), blocks: clean })
  );
  return clean;
}

async function verifyTurnstile(secretKey, token, clientIp) {
  if (!secretKey) return { ok: true };
  if (!token) return { ok: false, reason: "ボット対策の確認を完了してください。" };
  try {
    const form = new URLSearchParams();
    form.set("secret", secretKey);
    form.set("response", token);
    if (clientIp) form.set("remoteip", clientIp);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form
    });
    const data = await res.json();
    if (data && data.success) return { ok: true };
  } catch (_) {}
  return { ok: false, reason: "ボット対策の確認に失敗しました。再読み込みしてお試しください。" };
}

async function sendResendEmail(env, { to, fromName, subject, text, replyTo = "" }) {
  const apiKey = String(env.RESEND_API_KEY || "").trim();
  const fromEmail = String(env.RESEND_FROM_EMAIL || "").trim();
  if (!apiKey || !fromEmail || !to || !isValidEmail(to)) {
    return { ok: false, skipped: true };
  }
  const safeFromName = String(fromName || "biyori").replace(/["<>\r\n]/g, "").trim().slice(0, 50);
  const payload = {
    from: `${safeFromName} <${fromEmail}>`,
    to: [to],
    subject: String(subject || "").slice(0, 140),
    text: String(text || "")
  };
  if (replyTo && isValidEmail(replyTo)) payload.reply_to = replyTo;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return { ok: res.ok, skipped: false };
  } catch (_) {
    return { ok: false, skipped: false };
  }
}

function sanitizeWeekdays(rawArr) {
  if (!Array.isArray(rawArr)) return [];
  return Array.from(
    new Set(rawArr.map((n) => Math.floor(Number(n))).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))
  ).sort((a, b) => a - b);
}

function sanitizeMenuList(rawList, fallbackList, prefix) {
  if (!Array.isArray(rawList)) return fallbackList;
  const out = [];
  const seen = new Set();
  for (let i = 0; i < Math.min(rawList.length, 8); i++) {
    const it = rawList[i];
    if (!it || typeof it !== "object") continue;
    const label = toNfkcClean(it.label).slice(0, 40);
    if (!label) continue;
    const labelEn = toNfkcClean(it.label_en).slice(0, 60);
    let id = sanitizeId(it.id) || `${prefix}_${i + 1}`;
    if (seen.has(id)) id = `${prefix}_${i + 1}_${randomHex(2)}`;
    seen.add(id);
    const price = clampInt(it.price, 0, 100000, 0);
    const rawPeriods = Array.isArray(it.periods) ? it.periods : ["dinner"];
    const periods = rawPeriods.filter((p) => p === "lunch" || p === "dinner");
    out.push({
      id,
      label,
      label_en: labelEn,
      price,
      periods: periods.length ? Array.from(new Set(periods)) : ["dinner"]
    });
  }
  return out.length > 0 ? out : fallbackList;
}

function sanitizeSlotsList(rawList, fallbackList) {
  if (!Array.isArray(rawList)) return fallbackList;
  const out = [];
  const seen = new Set();
  for (let i = 0; i < Math.min(rawList.length, 4); i++) {
    const it = rawList[i];
    if (!it || typeof it !== "object") continue;
    const label = toNfkcClean(it.label).slice(0, 30);
    if (!label) continue;
    const labelEn = toNfkcClean(it.label_en).slice(0, 48);
    let id = sanitizeId(it.id) || `slot_${i + 1}`;
    if (seen.has(id)) id = `slot_${i + 1}_${randomHex(2)}`;
    seen.add(id);
    const short = toNfkcClean(it.short || label).slice(0, 14) || label.slice(0, 14);
    const period = it.period === "lunch" ? "lunch" : "dinner";
    out.push({ id, label, label_en: labelEn, short, period });
  }
  return out.length > 0 ? out : fallbackList;
}

// =============================================================================
// 店舗基本情報・営業ルール・席在庫の統合（sites/<slug>.json ＋ KV dining_cfg:<slug>）
// =============================================================================
function getEffectiveDiningConfig(site, overrideCfg = null) {
  const baseDi = site?.dining_info || {};
  const baseMo = site?.mobile_options || {};
  const ov = (overrideCfg && typeof overrideCfg === "object") ? overrideCfg : {};
  const ovStore = (ov.store && typeof ov.store === "object") ? ov.store : {};

  const seats = Object.assign({}, baseDi.seats || {}, ov.seats || {});
  const sch = Object.assign({}, baseDi.schedule || {}, ov.schedule || {});

  const closedWeekdays = Array.isArray(sch.closed_weekdays)
    ? sanitizeWeekdays(sch.closed_weekdays)
    : (sch.monday_closed !== false ? [1] : []);
  const dinnerOnlyWeekdays = Array.isArray(sch.dinner_only_weekdays)
    ? sanitizeWeekdays(sch.dinner_only_weekdays)
    : (sch.tuesday_dinner_only !== false ? [2] : []);
  const holidayOpen = sch.holiday_open !== undefined
    ? Boolean(sch.holiday_open)
    : (sch.monday_holiday_open !== false);
  const holidaySubstituteClosed = sch.holiday_substitute_closed !== undefined
    ? Boolean(sch.holiday_substitute_closed)
    : (sch.tuesday_substitute_closed !== false);

  const defaultSlots = Array.isArray(baseDi.slots) && baseDi.slots.length > 0 ? baseDi.slots : [
    { id: "lunch", label: "昼 12:00〜14:00", label_en: "Lunch 12:00-14:00", short: "昼 12:00", period: "lunch" },
    { id: "dinner_1", label: "夜① 18:00〜20:30", label_en: "Dinner 1 18:00-20:30", short: "夜 18:00", period: "dinner" },
    { id: "dinner_2", label: "夜② 21:00〜ラスト", label_en: "Dinner 2 21:00-Last", short: "夜 21:00", period: "dinner" }
  ];
  const defaultCourses = Array.isArray(baseDi.courses) && baseDi.courses.length
    ? baseDi.courses
    : [{ id: "seat_only", label: "お席のみ（当日ご注文）", label_en: "Seat Only (Order on arrival)", price: 0, periods: ["lunch", "dinner"] }];
  const defaultDrinks = Array.isArray(baseDi.drinks) && baseDi.drinks.length
    ? baseDi.drinks
    : [{ id: "drink_none", label: "飲み放題なし（単品注文）", label_en: "No All-You-Can-Drink", price: 0, periods: ["lunch", "dinner"] }];

  const effName = String(ovStore.name ?? site?.name ?? "").trim() || "店舗";
  const effNameEn = String(ovStore.name_en !== undefined ? ovStore.name_en : (site?.name_en || "")).trim();
  const effAddress = String(ovStore.address ?? site?.address ?? "").trim();
  const effTel = String(ovStore.tel ?? site?.tel ?? "").trim();
  const effEmail = String(ovStore.email ?? site?.email ?? "").trim();
  const effNotifyEmail = String(
    ovStore.notify_email !== undefined
      ? ovStore.notify_email
      : (baseDi.notify_email || effEmail)
  ).trim();
  const effHp = sanitizeHttpUrl(ovStore.homepage_url !== undefined ? ovStore.homepage_url : (site?.homepage_url || ""));
  const effLineUrl = sanitizeHttpUrl(ovStore.line_official_url !== undefined ? ovStore.line_official_url : (site?.line_official_url || ""));
  const showTelPublic = ovStore.show_tel_public !== undefined ? Boolean(ovStore.show_tel_public) : (baseMo.ja_show_tel !== false);
  const showEmailPublic = ovStore.show_email_public !== undefined ? Boolean(ovStore.show_email_public) : Boolean(baseMo.ja_show_email);
  const showEnToggle = ovStore.show_en_toggle !== undefined ? Boolean(ovStore.show_en_toggle) : Boolean(baseMo.show_en_toggle);

  const normalizeSlots = (arr) => arr.map((sl) => ({
    id: sl.id,
    label: String(sl.label || ""),
    label_en: String(sl.label_en || ""),
    short: String(sl.short || sl.label || ""),
    period: sl.period === "lunch" ? "lunch" : "dinner"
  }));
  const normalizeMenu = (arr) => arr.map((it) => ({
    id: it.id,
    label: String(it.label || ""),
    label_en: String(it.label_en || ""),
    price: Math.max(0, Number(it.price || 0)),
    periods: Array.isArray(it.periods) ? it.periods : ["dinner"]
  }));

  return {
    enabled: ov.enabled !== undefined ? Boolean(ov.enabled) : baseDi.enabled !== false,
    auto_confirm: ov.auto_confirm !== undefined ? Boolean(ov.auto_confirm) : baseDi.auto_confirm !== false,
    require_turnstile: baseDi.require_turnstile !== false,
    notify_email: effNotifyEmail || effEmail,
    min_days_before: clampInt(ov.min_days_before ?? baseDi.min_days_before, 0, 14, 1),
    cutoff_hour: clampInt(ov.cutoff_hour ?? baseDi.cutoff_hour, 1, 24, 24),
    max_days_ahead: clampInt(ov.max_days_ahead ?? baseDi.max_days_ahead, 7, 90, 30),
    owner_days_ahead: clampInt(ov.owner_days_ahead ?? baseDi.owner_days_ahead, 30, 365, 180),
    store: {
      name: effName,
      name_en: effNameEn,
      address: effAddress,
      tel: effTel,
      email: effEmail,
      notify_email: effNotifyEmail,
      homepage_url: effHp,
      line_official_url: effLineUrl,
      show_tel_public: showTelPublic,
      show_email_public: showEmailPublic,
      show_en_toggle: showEnToggle
    },
    schedule: {
      closed_weekdays: closedWeekdays,
      dinner_only_weekdays: dinnerOnlyWeekdays,
      holiday_open: holidayOpen,
      holiday_substitute_closed: holidaySubstituteClosed
    },
    slots: normalizeSlots(Array.isArray(ov.slots) && ov.slots.length ? ov.slots : defaultSlots),
    seats: {
      counter_max_seats: clampInt(seats.counter_max_seats, 0, 30, 4),
      counter_max_party: clampInt(seats.counter_max_party, 1, 6, 2),
      table_max_units: clampInt(seats.table_max_units, 1, 30, 3),
      table_unit_capacity: clampInt(seats.table_unit_capacity, 2, 12, 4),
      web_max_party: clampInt(seats.web_max_party, 1, 30, 8)
    },
    courses: normalizeMenu(Array.isArray(ov.courses) && ov.courses.length ? ov.courses : defaultCourses),
    drinks: normalizeMenu(Array.isArray(ov.drinks) && ov.drinks.length ? ov.drinks : defaultDrinks),
    notice_text: String(ov.notice_text !== undefined ? ov.notice_text : (baseDi.notice_text || "")),
    notice_text_en: String(ov.notice_text_en !== undefined ? ov.notice_text_en : (baseDi.notice_text_en || "")),
    has_override: Boolean(overrideCfg)
  };
}

function getBaseDaySchedule(ymd, holidays, cfg) {
  const wd = getWeekdayUtc(ymd);
  const prevWd = (wd + 6) % 7;
  const holName = String(holidays?.[ymd] || "");
  const prevYmd = addDaysYmd(ymd, -1);
  const prevHolName = String(holidays?.[prevYmd] || "");

  const isRegClosedWd = cfg.schedule.closed_weekdays.includes(wd);
  const wasPrevRegClosedWd = cfg.schedule.closed_weekdays.includes(prevWd);
  const isDinnerOnlyWd = cfg.schedule.dinner_only_weekdays.includes(wd);

  let dayClosed = false;
  let closedReason = "";
  let dinnerOnly = false;
  let holidayOpenFlag = false;

  if (isRegClosedWd) {
    if (holName && cfg.schedule.holiday_open) {
      dayClosed = false;
      holidayOpenFlag = true;
    } else {
      dayClosed = true;
      closedReason = `${WD_JP[wd]}曜定休`;
    }
  } else if (wasPrevRegClosedWd && prevHolName && cfg.schedule.holiday_open && cfg.schedule.holiday_substitute_closed) {
    dayClosed = true;
    closedReason = "振替休業";
  } else if (isDinnerOnlyWd) {
    dinnerOnly = true;
  }

  return { wd, holName, dayClosed, closedReason, dinnerOnly, holidayOpenFlag };
}

function computeDaySlotsState(ymd, holidays, cfg, blocksObj, idxItems, jstNow) {
  const base = getBaseDaySchedule(ymd, holidays, cfg);
  const dayBlock = blocksObj?.[ymd] || {};
  const allOv = parseOverrideVal(dayBlock.all);

  const todayYmd = formatJstDate(jstNow);
  const diffDays = daysBetween(todayYmd, ymd);
  const curHour = jstNow.getUTCHours();
  const curTotalMin = curHour * 60 + jstNow.getUTCMinutes();

  let isPastCutoff = false;
  if (diffDays < cfg.min_days_before) {
    isPastCutoff = true;
  } else if (diffDays === cfg.min_days_before && cfg.cutoff_hour < 24 && curHour >= cfg.cutoff_hour) {
    isPastCutoff = true;
  }
  const isOutOfRange = diffDays > cfg.max_days_ahead;

  const blockedAll = allOv === "close";
  const forcedOpenAll = Boolean(allOv === "open" && base.dayClosed);
  const dayClosed = blockedAll ? true : (allOv === "open" ? false : base.dayClosed);
  const closedReason = blockedAll ? "臨時休業・貸切" : (allOv === "open" ? "" : base.closedReason);
  const dinnerOnly = !dayClosed && base.dinnerOnly;

  const slotStates = cfg.slots.map((sl) => {
    const isLunch = sl.period === "lunch";
    const slotOv = parseOverrideVal(dayBlock[sl.id]);
    const baseSlotClosed = dayClosed || (dinnerOnly && isLunch);
    const blockedByOwner = slotOv === "close";
    const forcedOpenSlot = Boolean(slotOv === "open" && baseSlotClosed);
    const closed = blockedByOwner ? true : (slotOv === "open" ? false : baseSlotClosed);

    const slotStartMin = diffDays === 0 ? parseSlotStartMinutes(sl) : null;
    const isSlotStarted = Boolean(diffDays === 0 && slotStartMin !== null && curTotalMin >= slotStartMin);

    let slotReason = "";
    if (closed) {
      if (blockedByOwner) slotReason = "Web受付停止中";
      else if (dayClosed) slotReason = closedReason;
      else if (dinnerOnly && isLunch) slotReason = `${WD_JP[base.wd]}曜は夜のみ営業`;
    } else if (isPastCutoff || isSlotStarted) {
      slotReason = "受付終了";
    }

    let usedCounter = 0;
    let usedTables = 0;
    let bookedCount = 0;
    let bookedGuests = 0;
    let hasCharter = false;

    for (const it of idxItems) {
      if (it.visit_date === ymd && it.slot_id === sl.id && ACTIVE_STATUSES.has(it.status)) {
        usedCounter += Math.max(0, Number(it.counter_seats || 0));
        usedTables += Math.max(0, Number(it.table_units || 0));
        bookedCount += 1;
        bookedGuests += Math.max(0, Number(it.party_size || 0));
        if (it.seat_type === "charter") hasCharter = true;
      }
    }

    const remCounter = Math.max(0, cfg.seats.counter_max_seats - usedCounter);
    const remTables = Math.max(0, cfg.seats.table_max_units - usedTables);
    const maxTableGuests = remTables * cfg.seats.table_unit_capacity;
    const isFull = remCounter <= 0 && remTables <= 0;
    const bookable = !closed && !isPastCutoff && !isOutOfRange && !isSlotStarted && !isFull;

    return {
      id: sl.id,
      label: sl.label,
      label_en: sl.label_en || "",
      short: sl.short || sl.label,
      period: sl.period,
      closed,
      blocked_by_owner: blockedByOwner,
      forced_open: forcedOpenSlot || (forcedOpenAll && !closed),
      reason: slotReason,
      bookable,
      is_full: isFull,
      rem_counter: remCounter,
      rem_tables: remTables,
      max_table_guests: maxTableGuests,
      booked_count: bookedCount,
      booked_guests: bookedGuests,
      has_charter: hasCharter
    };
  });

  const anyBookable = slotStates.some((s) => s.bookable);
  const anyOpen = slotStates.some((s) => !s.closed);
  const anySeatLeft = slotStates.some((s) => !s.closed && !s.is_full);
  const specialOpen = Boolean(forcedOpenAll || slotStates.some((s) => s.forced_open));
  const effDinnerOnly = Boolean(dinnerOnly && !slotStates.some((s) => s.period === "lunch" && !s.closed));

  let dayStatus = "open";
  if (!anyOpen) {
    dayStatus = "closed";
  } else if (isPastCutoff || isOutOfRange) {
    dayStatus = "cutoff";
  } else if (!anySeatLeft) {
    dayStatus = "full";
  } else if (!anyBookable) {
    dayStatus = "cutoff";
  } else {
    const lowStock = slotStates.every((s) => !s.bookable || (s.rem_tables <= 1 && s.rem_counter <= 2));
    if (lowStock) dayStatus = "few";
  }

  return {
    date: ymd,
    weekday: base.wd,
    holiday: base.holName,
    holiday_open_flag: base.holidayOpenFlag,
    special_open: specialOpen,
    dinner_only: effDinnerOnly,
    day_closed: dayClosed,
    base_day_closed: base.dayClosed,
    blocked_all: blockedAll,
    forced_open_all: forcedOpenAll,
    closed_reason: closedReason,
    status: dayStatus,
    slots: slotStates
  };
}

function allocateSeats(partySize, seatPref, slotState, cfg) {
  const maxCounterParty = cfg.seats.counter_max_party;
  const unitCap = cfg.seats.table_unit_capacity;
  const neededTables = Math.ceil(partySize / unitCap);
  const effPref = partySize > maxCounterParty ? "table" : seatPref;

  if (effPref === "counter") {
    if (slotState.rem_counter >= partySize) {
      return { ok: true, seat_type: "counter", counter_seats: partySize, table_units: 0 };
    }
    return { ok: false, error: "この時間帯のカウンター席は満席です。テーブル席または別の時間帯をお選びください。" };
  }

  if (effPref === "table") {
    if (slotState.rem_tables >= neededTables) {
      return { ok: true, seat_type: "table", counter_seats: 0, table_units: neededTables };
    }
    return { ok: false, error: "この時間帯のテーブル席は満席です。別の時間帯またはお電話にてご相談ください。" };
  }

  if (slotState.rem_counter >= partySize) {
    return { ok: true, seat_type: "counter", counter_seats: partySize, table_units: 0 };
  }
  if (slotState.rem_tables >= neededTables) {
    return { ok: true, seat_type: "table", counter_seats: 0, table_units: neededTables };
  }
  return { ok: false, error: "ご希望の時間帯は満席となりました。別の時間帯をお選びください。" };
}

// =============================================================================
// GET /api/dining?id=<slug>
// =============================================================================
export async function onRequestGet(context) {
  const kv = context.env.PENSION_NOTES;
  const reqUrl = new URL(context.request.url);
  const slug = sanitizeSlug(reqUrl.searchParams.get("id") || reqUrl.searchParams.get("s"));
  if (!slug) return jsonRes({ ok: false, error: "slug is required" }, 400);
  if (!kv) return jsonRes({ ok: false, error: "KV is not configured" }, 503);

  const site = await loadSiteJson(context, reqUrl, slug);
  if (!site || (site.business_type && site.business_type !== "dining")) {
    return jsonRes({ ok: false, error: "dining site not found" }, 404);
  }

  const [holidays, idxItems, blocksObj, cfgOverride] = await Promise.all([
    fetchHolidaysCached(context),
    loadDiningIndex(kv, slug),
    loadDiningBlocks(kv, slug),
    loadDiningConfigOverride(kv, slug)
  ]);

  const cfg = getEffectiveDiningConfig(site, cfgOverride);
  const jstNow = getJstNow();
  const todayYmd = formatJstDate(jstNow);

  const days = {};
  const totalDays = cfg.max_days_ahead + 1;
  for (let i = 0; i < totalDays; i++) {
    const ymd = addDaysYmd(todayYmd, i);
    days[ymd] = computeDaySlotsState(ymd, holidays, cfg, blocksObj, idxItems, jstNow);
  }

  const tsSiteKey = String(context.env.TURNSTILE_SITE_KEY || "").trim();
  const tsSecret = String(context.env.TURNSTILE_SECRET_KEY || "").trim();

  return jsonRes(
    {
      ok: true,
      slug,
      today: todayYmd,
      range_end: addDaysYmd(todayYmd, cfg.max_days_ahead),
      enabled: cfg.enabled,
      auto_confirm: cfg.auto_confirm,
      turnstile_site_key: (cfg.require_turnstile && tsSiteKey && tsSecret) ? tsSiteKey : "",
      store: {
        name: cfg.store.name,
        name_en: cfg.store.name_en,
        tel: cfg.store.tel,
        email: cfg.store.show_email_public ? cfg.store.email : "",
        address: cfg.store.address,
        homepage_url: cfg.store.homepage_url,
        line_official_url: cfg.store.line_official_url,
        show_en_toggle: cfg.store.show_en_toggle
      },
      config: {
        min_days_before: cfg.min_days_before,
        cutoff_hour: cfg.cutoff_hour,
        max_days_ahead: cfg.max_days_ahead,
        owner_days_ahead: cfg.owner_days_ahead,
        schedule: cfg.schedule,
        seats: cfg.seats,
        slots: cfg.slots,
        courses: cfg.courses,
        drinks: cfg.drinks,
        notice_text: cfg.notice_text,
        notice_text_en: cfg.notice_text_en
      },
      days
    },
    200,
    10
  );
}

// =============================================================================
// POST /api/dining
// =============================================================================
export async function onRequestPost(context) {
  const kv = context.env.PENSION_NOTES;
  if (!kv) return jsonRes({ ok: false, error: "KV (PENSION_NOTES) が未設定です。" }, 503);

  const reqUrl = new URL(context.request.url);
  const originHeader = (context.request.headers.get("Origin") || "").trim();
  if (originHeader && originHeader !== reqUrl.origin) {
    return jsonRes({ ok: false, error: "許可されていない送信元です。" }, 403);
  }

  const rawText = await context.request.text();
  if (rawText.length > MAX_CRM_BODY_BYTES) {
    return jsonRes({ ok: false, error: "リクエストサイズが大きすぎます。" }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch (_) {
    return jsonRes({ ok: false, error: "Invalid JSON" }, 400);
  }

  const slug = sanitizeSlug(body?.id || body?.slug);
  const action = String(body?.action || "").trim();
  if (action !== "owner_crm_put" && rawText.length > MAX_BODY_BYTES) {
    return jsonRes({ ok: false, error: "リクエストサイズが大きすぎます。" }, 413);
  }
  if (!slug) return jsonRes({ ok: false, error: "店舗IDが指定されていません。" }, 400);

  const encKey = String(context.env.BOOKING_ENC_KEY || "").trim();
  if (!encKey) {
    return jsonRes({ ok: false, error: "暗号化設定（BOOKING_ENC_KEY）が未設定です。" }, 503);
  }

  const jstNow = getJstNow();
  const todayYmd = formatJstDate(jstNow);

  // ===========================================================================
  // 1. お客様用：Web予約登録（book）
  // ===========================================================================
  if (action === "book") {
    if (originHeader && originHeader !== reqUrl.origin) {
      return jsonRes({ ok: false, error: "ブラウザ画面から直接操作してください。" }, 403);
    }

    const [site, cfgOverride] = await Promise.all([
      loadSiteJson(context, reqUrl, slug),
      loadDiningConfigOverride(kv, slug)
    ]);
    if (!site || (site.business_type && site.business_type !== "dining")) {
      return jsonRes({ ok: false, error: "店舗情報が見つかりません。" }, 404);
    }
    const cfg = getEffectiveDiningConfig(site, cfgOverride);
    if (!cfg.enabled) {
      return jsonRes({ ok: false, error: "現在Web予約の受付を停止しています。" }, 403);
    }

    const clientIp = (context.request.headers.get("CF-Connecting-IP") || "0.0.0.0").trim();
    const tsSecret = String(context.env.TURNSTILE_SECRET_KEY || "").trim();
    if (cfg.require_turnstile && tsSecret) {
      const tsRes = await verifyTurnstile(tsSecret, String(body?.turnstile_token || "").trim(), clientIp);
      if (!tsRes.ok) return jsonRes({ ok: false, error: tsRes.reason }, 403);
    }

    const ipHash = (await sha256Hex(`dn_ip:${slug}:${clientIp}`)).slice(0, 24);
    const ipKey = `rl_dn_ip:${slug}:${ipHash}`;
    const ipCnt = Number((await kv.get(ipKey)) || 0);
    if (ipCnt >= 10) {
      return jsonRes({ ok: false, error: "本日のWeb予約回数上限に達しました。お電話でご相談ください。" }, 429);
    }

    const visitDate = String(body?.visit_date || "").slice(0, 10);
    const slotId = sanitizeId(body?.slot_id);
    const partySize = clampInt(body?.party_size, 0, 50, 0);
    const seatPrefRaw = String(body?.seat_pref || "any").trim();
    const seatPref = ["counter", "table", "any"].includes(seatPrefRaw) ? seatPrefRaw : "any";

    if (!isValidYmd(visitDate)) {
      return jsonRes({ ok: false, error: "ご来店日を正しく選択してください。" }, 400);
    }
    if (partySize < 1 || partySize > cfg.seats.web_max_party) {
      return jsonRes(
        { ok: false, error: `Web予約は1〜${cfg.seats.web_max_party}名様までです。大人数はお電話にてご相談ください。` },
        400
      );
    }

    const guestName = toNfkcClean(body?.guest_name).slice(0, 40);
    const phone = normalizePhoneDom(body?.phone);
    const email = toNfkcClean(body?.email).toLowerCase().replace(/\s+/g, "").slice(0, 120);
    const birthday = sanitizeBirthday(body?.birthday);
    const memo = String(body?.memo || "").replace(/\r\n/g, "\n").trim().slice(0, 200);

    if (guestName.length < 1) {
      return jsonRes({ ok: false, error: "お名前を入力してください。" }, 400);
    }
    const pDigits = phone.replace(/\D/g, "");
    if (pDigits.length < 7 || pDigits.length > 15) {
      return jsonRes({ ok: false, error: "ご連絡可能な電話番号（7〜15桁）を入力してください。 / Please enter a valid phone number (7-15 digits)." }, 400);
    }
    if (email && !isValidEmail(email)) {
      return jsonRes({ ok: false, error: "メールアドレスの形式が正しくありません。" }, 400);
    }

    const [holidays, idxItems, blocksObj] = await Promise.all([
      fetchHolidaysCached(context),
      loadDiningIndex(kv, slug),
      loadDiningBlocks(kv, slug)
    ]);

    const dayState = computeDaySlotsState(visitDate, holidays, cfg, blocksObj, idxItems, jstNow);
    const slotState = dayState.slots.find((s) => s.id === slotId);
    if (!slotState) {
      return jsonRes({ ok: false, error: "ご希望の時間帯を選択してください。" }, 400);
    }
    if (!slotState.bookable) {
      return jsonRes(
        { ok: false, error: slotState.reason || "選択された日時はWeb予約の対象外または満席です。" },
        409
      );
    }

    const alloc = allocateSeats(partySize, seatPref, slotState, cfg);
    if (!alloc.ok) {
      return jsonRes({ ok: false, error: alloc.error }, 409);
    }

    const availCourses = cfg.courses.filter((c) => !c.periods || c.periods.includes(slotState.period));
    const availDrinks = cfg.drinks.filter((d) => !d.periods || d.periods.includes(slotState.period));
    const pickedCourse = availCourses.find((c) => c.id === body?.course_id) || availCourses[0] || { id: "seat_only", label: "お席のみ", price: 0 };
    const pickedDrink = availDrinks.find((d) => d.id === body?.drink_id) || availDrinks[0] || { id: "drink_none", label: "飲み放題なし", price: 0 };

    const coursePrice = Math.max(0, Number(pickedCourse.price || 0));
    const drinkPrice = Math.max(0, Number(pickedDrink.price || 0));
    const estimatedTotal = (coursePrice + drinkPrice) * partySize;

    const nowIso = formatJstDateTime(jstNow);
    const bookingId = `dn_${visitDate.replace(/-/g, "")}_${randomHex(3)}`;
    const cancelToken = randomHex(20);
    const cancelTokenHash = await sha256Hex(`dn_cancel:${slug}:${cancelToken}`);
    const status = cfg.auto_confirm ? "confirmed" : "pending";

    const indexRecord = {
      booking_id: bookingId,
      slug,
      business_type: "dining",
      visit_date: visitDate,
      slot_id: slotState.id,
      slot_label: slotState.label,
      party_size: partySize,
      seat_type: alloc.seat_type,
      counter_seats: alloc.counter_seats,
      table_units: alloc.table_units,
      course_id: pickedCourse.id,
      course_name: pickedCourse.label,
      course_price: coursePrice,
      drink_id: pickedDrink.id,
      drink_name: pickedDrink.label,
      drink_price: drinkPrice,
      estimated_total: estimatedTotal,
      status,
      source: "web",
      cancel_token_hash: cancelTokenHash,
      created_at: nowIso,
      updated_at: nowIso,
      synced_at: null
    };

    const piiEnc = await encryptPayload(encKey, { guest_name: guestName, phone, email, birthday, memo });
    const daysUntilVisit = Math.max(0, daysBetween(todayYmd, visitDate));
    const piiTtlSec = Math.max(86400 * 7, (daysUntilVisit + PII_AFTER_VISIT_DAYS) * 86400);

    await Promise.all([
      kv.put(`dining_pii:${slug}:${bookingId}`, JSON.stringify(piiEnc), { expirationTtl: piiTtlSec }),
      saveDiningIndex(kv, slug, [indexRecord, ...idxItems], todayYmd),
      kv.put(ipKey, String(ipCnt + 1), { expirationTtl: 86400 })
    ]);

    const seatJa = alloc.seat_type === "counter" ? "カウンター席" : `テーブル席（${alloc.table_units}卓）`;
    const menuLine = [
      pickedCourse.price > 0 || pickedCourse.id !== "seat_only" ? pickedCourse.label : "お席のみ",
      pickedDrink.price > 0 || pickedDrink.id !== "drink_none" ? pickedDrink.label : ""
    ].filter(Boolean).join(" ＋ ");
    const totalLine = estimatedTotal > 0 ? `目安合計：¥${estimatedTotal.toLocaleString()}（税込・現地精算）` : "当日ご注文";
    const statusJa = status === "confirmed" ? "ご予約確定" : "仮予約受付";
    const storeName = cfg.store.name;

    const notifyTasks = [];

    if (email) {
      const guestMailBody =
        `${guestName} 様\n\n` +
        `${storeName} へのご予約ありがとうございます。\n` +
        `以下の内容で${statusJa}いたしました。\n\n` +
        `■ 受付番号：${bookingId}\n` +
        `■ ご来店日：${visitDate}\n` +
        `■ 時間枠：${slotState.label}\n` +
        `■ 人数・お席：${partySize}名様（${seatJa}）\n` +
        `■ 内容：${menuLine}（${totalLine}）\n` +
        (memo ? `■ ご要望：${memo}\n` : "") +
        `\n※変更・キャンセルは予約したスマホ画面、またはお電話（${cfg.store.tel || ""}）までご連絡ください。\n` +
        `ご来店を心よりお待ちしております！\n\n` +
        `${storeName}\n${cfg.store.address || ""}\nTEL: ${cfg.store.tel || ""}`;

      notifyTasks.push(
        sendResendEmail(context.env, {
          to: email,
          fromName: storeName,
          subject: `【${storeName}】${statusJa}のお知らせ（${visitDate} ${slotState.short}）`,
          text: guestMailBody,
          replyTo: cfg.store.email || ""
        })
      );
    }

    if (cfg.notify_email) {
      const ownerMailBody =
        `${storeName} に新しいWeb予約が入りました。\n\n` +
        `■ 日時：${visitDate} ${slotState.label}\n` +
        `■ 人数・席：${partySize}名様（${seatJa}）\n` +
        `■ お名前：${guestName} 様\n` +
        `■ 電話：${phone}\n` +
        `■ 内容：${menuLine}（${totalLine}）\n` +
        (birthday ? `■ 誕生日（任意）：${birthday}\n` : "") +
        (memo ? `■ メモ：${memo}\n` : "") +
        `■ 受付番号：${bookingId}\n\n` +
        `※詳細はオーナー専用スマホ画面から確認・変更できます。`;

      notifyTasks.push(
        sendResendEmail(context.env, {
          to: cfg.notify_email,
          fromName: `${storeName} 予約通知`,
          subject: `【Web予約】${visitDate} ${slotState.short} ${partySize}名 ${guestName}様`,
          text: ownerMailBody
        })
      );
    }

    const lineText =
      `🍽️ 新着Web予約（${storeName}）\n` +
      `📅 ${visitDate} ${slotState.short}\n` +
      `👥 ${partySize}名（${seatJa}）\n` +
      `👤 ${guestName} 様\n` +
      `📋 ${menuLine}` +
      (birthday ? `\n🎂 誕生日：${birthday}` : "") +
      (memo ? `\n📝 ${memo}` : "");

    notifyTasks.push(sendLineOwnerPush(context.env, kv, slug, lineText));
    const notifyRes = await Promise.allSettled(notifyTasks);

    return jsonRes({
      ok: true,
      booking: {
        booking_id: bookingId,
        visit_date: visitDate,
        slot_id: slotState.id,
        slot_label: slotState.label,
        slot_label_en: slotState.label_en || "",
        party_size: partySize,
        seat_type: alloc.seat_type,
        seat_label: seatJa,
        course_name: pickedCourse.label,
        course_name_en: pickedCourse.label_en || "",
        drink_name: pickedDrink.label,
        drink_name_en: pickedDrink.label_en || "",
        estimated_total: estimatedTotal,
        status,
        cancel_token: cancelToken
      },
      notified: notifyRes.map((r) => (r.status === "fulfilled" ? r.value : { ok: false }))
    });
  }

  // ===========================================================================
  // 2. お客様用：予約キャンセル（guest_cancel）
  // ===========================================================================
  if (action === "guest_cancel") {
    const bookingId = sanitizeId(body?.booking_id);
    const cancelToken = sanitizeToken(body?.cancel_token);
    if (!bookingId || !cancelToken) {
      return jsonRes({ ok: false, error: "取消情報が不足しています。" }, 400);
    }

    const [site, idxItems, cfgOverride] = await Promise.all([
      loadSiteJson(context, reqUrl, slug),
      loadDiningIndex(kv, slug),
      loadDiningConfigOverride(kv, slug)
    ]);
    const target = idxItems.find((it) => it.booking_id === bookingId);
    if (!target) return jsonRes({ ok: false, error: "対象の予約が見つかりません。" }, 404);

    const cHash = await sha256Hex(`dn_cancel:${slug}:${cancelToken}`);
    if (!timingSafeEqualStr(target.cancel_token_hash, cHash)) {
      return jsonRes({ ok: false, error: "取消キーが一致しません。" }, 403);
    }
    if (target.status === "canceled") {
      return jsonRes({ ok: true, status: "canceled" });
    }
    const cfg = site ? getEffectiveDiningConfig(site, cfgOverride) : null;
    const diffDays = daysBetween(todayYmd, target.visit_date);
    const curHour = jstNow.getUTCHours();
    const minDays = cfg ? cfg.min_days_before : 1;
    const cutoffHour = cfg ? cfg.cutoff_hour : 24;
    const pastCancelCutoff = (
      diffDays <= 0 ||
      diffDays < minDays ||
      (diffDays === minDays && cutoffHour < 24 && curHour >= cutoffHour)
    );
    if (pastCancelCutoff) {
      const telHint = cfg?.store?.tel ? `（${cfg.store.tel}）` : "";
      return jsonRes(
        { ok: false, error: `Webキャンセルの締切を過ぎているため、お手数ですがお店へ直接お電話${telHint}にてご連絡ください。` },
        409
      );
    }

    let guestName = "お客様";
    const piiEnc = await loadJsonKv(kv, `dining_pii:${slug}:${bookingId}`, null);
    if (piiEnc?.iv && piiEnc?.ct) {
      try {
        const pii = await decryptPayload(encKey, piiEnc);
        if (pii?.guest_name) guestName = pii.guest_name;
      } catch (_) {}
    }

    target.status = "canceled";
    target.updated_at = formatJstDateTime(jstNow);
    await saveDiningIndex(kv, slug, idxItems, todayYmd);
    const storeName = cfg?.store?.name || site?.name || slug;
    const tasks = [];
    if (cfg?.notify_email) {
      tasks.push(
        sendResendEmail(context.env, {
          to: cfg.notify_email,
          fromName: `${storeName} 予約通知`,
          subject: `【キャンセル】${target.visit_date} ${target.slot_label} ${target.party_size}名 ${guestName}様`,
          text: `以下のWeb予約がお客様からキャンセルされました。\n\n日時：${target.visit_date} ${target.slot_label}\n人数：${target.party_size}名\nお名前：${guestName} 様\n受付番号：${bookingId}`
        })
      );
    }
    tasks.push(
      sendLineOwnerPush(
        context.env,
        kv,
        slug,
        `❌ 予約キャンセル（${storeName}）\n📅 ${target.visit_date} ${target.slot_label}\n👥 ${target.party_size}名 / ${guestName} 様`
      )
    );
    await Promise.allSettled(tasks);

    return jsonRes({ ok: true, status: "canceled" });
  }

  // ===========================================================================
  // 3. 以下はオーナー専用アクション（トークン認証必須）
  // ===========================================================================
  const auth = await verifyOwnerToken(context, reqUrl, slug, sanitizeToken(body?.token));
  if (!auth.ok) return jsonRes({ ok: false, error: auth.reason }, 403);
  const site = auth.site;
  if (!site || (site.business_type && site.business_type !== "dining")) {
    return jsonRes({ ok: false, error: "飲食店設定ではありません。" }, 400);
  }
  const cfgOverride = await loadDiningConfigOverride(kv, slug);
  const cfg = getEffectiveDiningConfig(site, cfgOverride);

  // 3-1. オーナー管理画面用データ一括取得
  if (action === "owner_list") {
    const [holidays, idxItems, blocksObj, lineCfg, ai] = await Promise.all([
      fetchHolidaysCached(context),
      loadDiningIndex(kv, slug),
      loadDiningBlocks(kv, slug),
      resolveStoreLineConfig(context.env, kv, slug),
      resolveStoreAi(context.env, kv, slug, site)
    ]);

    const days = [];
    const ownerDaysAhead = Math.max(cfg.max_days_ahead, cfg.owner_days_ahead);
    for (let i = 0; i <= ownerDaysAhead; i++) {
      const ymd = addDaysYmd(todayYmd, i);
      days.push(computeDaySlotsState(ymd, holidays, cfg, blocksObj, idxItems, jstNow));
    }

    const recentItems = idxItems
      .filter((it) => it.visit_date >= addDaysYmd(todayYmd, -3))
      .sort((a, b) => `${a.visit_date}_${a.slot_id}`.localeCompare(`${b.visit_date}_${b.slot_id}`));

    const bookings = await Promise.all(
      recentItems.map(async (it) => {
        let pii = { guest_name: "（取得済/期限切）", phone: "", email: "", birthday: "", memo: "" };
        const enc = await loadJsonKv(kv, `dining_pii:${slug}:${it.booking_id}`, null);
        if (enc?.iv && enc?.ct) {
          try { pii = await decryptPayload(encKey, enc); } catch (_) {}
        }
        return {
          booking_id: it.booking_id,
          visit_date: it.visit_date,
          slot_id: it.slot_id,
          slot_label: it.slot_label,
          party_size: it.party_size,
          seat_type: it.seat_type,
          counter_seats: it.counter_seats,
          table_units: it.table_units,
          course_id: it.course_id,
          course_name: it.course_name,
          course_price: it.course_price,
          drink_id: it.drink_id,
          drink_name: it.drink_name,
          drink_price: it.drink_price,
          estimated_total: it.estimated_total,
          status: it.status,
          source: it.source,
          created_at: it.created_at,
          updated_at: it.updated_at,
          guest_name: pii.guest_name || "",
          phone: pii.phone || "",
          birthday: pii.birthday || "",
          memo: pii.memo || ""
        };
      })
    );

    return jsonRes({
      ok: true,
      today: todayYmd,
      ai_enabled: ai.enabled,
      config: {
        enabled: cfg.enabled,
        auto_confirm: cfg.auto_confirm,
        min_days_before: cfg.min_days_before,
        cutoff_hour: cfg.cutoff_hour,
        max_days_ahead: cfg.max_days_ahead,
        store: cfg.store,
        schedule: cfg.schedule,
        seats: cfg.seats,
        slots: cfg.slots,
        courses: cfg.courses,
        drinks: cfg.drinks,
        notice_text: cfg.notice_text,
        notice_text_en: cfg.notice_text_en,
        has_override: cfg.has_override
      },
      line_configured: lineCfg.configured,
      days,
      bookings
    });
  }

  // 3-2. オーナー手入力（電話・店頭予約／任意誕生日対応）
  if (action === "owner_add") {
    const visitDate = String(body?.visit_date || "").slice(0, 10);
    const slotId = sanitizeId(body?.slot_id);
    const partySize = clampInt(body?.party_size, 1, 40, 2);
    const seatPrefRaw = String(body?.seat_pref || "table").trim();
    const seatPref = ["counter", "table", "charter", "any"].includes(seatPrefRaw) ? seatPrefRaw : "table";
    const guestName = toNfkcClean(body?.guest_name).slice(0, 40);
    const phone = normalizePhoneDom(body?.phone || "");
    const birthday = sanitizeBirthday(body?.birthday || "");
    const memo = String(body?.memo || "").replace(/\r\n/g, "\n").trim().slice(0, 200);

    if (!isValidYmd(visitDate) || !guestName) {
      return jsonRes({ ok: false, error: "日付とお名前を入力してください。" }, 400);
    }

    const slotDef = cfg.slots.find((s) => s.id === slotId) || cfg.slots[0];
    let seatType = "table";
    let counterSeats = 0;
    let tableUnits = 0;
    if (seatPref === "charter") {
      seatType = "charter";
      counterSeats = cfg.seats.counter_max_seats;
      tableUnits = cfg.seats.table_max_units;
    } else if (seatPref === "counter" && partySize <= cfg.seats.counter_max_party) {
      seatType = "counter";
      counterSeats = partySize;
    } else {
      seatType = "table";
      tableUnits = Math.ceil(partySize / cfg.seats.table_unit_capacity);
    }

    const pickedCourse = cfg.courses.find((c) => c.id === body?.course_id) || cfg.courses[0] || { id: "seat_only", label: "お席のみ", price: 0 };
    const pickedDrink = cfg.drinks.find((d) => d.id === body?.drink_id) || cfg.drinks[0] || { id: "drink_none", label: "飲み放題なし", price: 0 };
    const coursePrice = Math.max(0, Number(pickedCourse.price || 0));
    const drinkPrice = Math.max(0, Number(pickedDrink.price || 0));
    const estimatedTotal = (coursePrice + drinkPrice) * partySize;

    const nowIso = formatJstDateTime(jstNow);
    const bookingId = `dn_${visitDate.replace(/-/g, "")}_${randomHex(3)}`;

    const indexRecord = {
      booking_id: bookingId,
      slug,
      business_type: "dining",
      visit_date: visitDate,
      slot_id: slotDef.id,
      slot_label: slotDef.label,
      party_size: partySize,
      seat_type: seatType,
      counter_seats: counterSeats,
      table_units: tableUnits,
      course_id: pickedCourse.id,
      course_name: pickedCourse.label,
      course_price: coursePrice,
      drink_id: pickedDrink.id,
      drink_name: pickedDrink.label,
      drink_price: drinkPrice,
      estimated_total: estimatedTotal,
      status: "confirmed",
      source: "phone",
      cancel_token_hash: "",
      created_at: nowIso,
      updated_at: nowIso,
      synced_at: null
    };

    const piiEnc = await encryptPayload(encKey, { guest_name: guestName, phone, email: "", birthday, memo });
    const daysUntilVisit = Math.max(0, daysBetween(todayYmd, visitDate));
    const piiTtlSec = Math.max(86400 * 7, (daysUntilVisit + PII_AFTER_VISIT_DAYS) * 86400);

    const idxItems = await loadDiningIndex(kv, slug);
    await Promise.all([
      kv.put(`dining_pii:${slug}:${bookingId}`, JSON.stringify(piiEnc), { expirationTtl: piiTtlSec }),
      saveDiningIndex(kv, slug, [indexRecord, ...idxItems], todayYmd)
    ]);

    return jsonRes({ ok: true, booking_id: bookingId });
  }

  // 3-3. オーナー操作：ステータス変更
  if (action === "owner_status") {
    const bookingId = sanitizeId(body?.booking_id);
    const nextStatus = String(body?.status || "").trim();
    if (!bookingId || !ALL_STATUSES.has(nextStatus)) {
      return jsonRes({ ok: false, error: "booking_id または status が不正です。" }, 400);
    }
    const idxItems = await loadDiningIndex(kv, slug);
    const target = idxItems.find((it) => it.booking_id === bookingId);
    if (!target) return jsonRes({ ok: false, error: "予約が見つかりません。" }, 404);
    target.status = nextStatus;
    target.updated_at = formatJstDateTime(jstNow);
    await saveDiningIndex(kv, slug, idxItems, todayYmd);
    return jsonRes({ ok: true, booking_id: bookingId, status: nextStatus });
  }

  // 3-4. オーナー操作：日付／枠単位の1タップ切替（臨時休業 ⇔ 営業 ／ 定期休 ⇔ 臨時営業）
  if (action === "owner_toggle_block") {
    const targetDate = String(body?.date || "").slice(0, 10);
    const targetKey = sanitizeId(body?.slot_id || "all");
    if (!isValidYmd(targetDate)) {
      return jsonRes({ ok: false, error: "日付が不正です。" }, 400);
    }

    const [holidays, blocksObj] = await Promise.all([
      fetchHolidaysCached(context),
      loadDiningBlocks(kv, slug)
    ]);
    const base = getBaseDaySchedule(targetDate, holidays, cfg);
    const dayEntry = Object.assign({}, blocksObj[targetDate] || {});
    const allOv = parseOverrideVal(dayEntry.all);

    let nextClosed = false;
    let isSpecialOpen = false;

    if (targetKey === "all") {
      const curClosed = allOv === "open" ? false : (allOv === "close" ? true : base.dayClosed);
      nextClosed = !curClosed;

      if (nextClosed === base.dayClosed) {
        delete dayEntry.all;
      } else {
        dayEntry.all = nextClosed ? "close" : "open";
      }

      for (const k of Object.keys(dayEntry)) {
        if (k === "all") continue;
        const ov = parseOverrideVal(dayEntry[k]);
        if (nextClosed && ov === "open") delete dayEntry[k];
        if (!nextClosed && ov === "close") delete dayEntry[k];
      }
      isSpecialOpen = !nextClosed && base.dayClosed;
    } else {
      const slotDef = cfg.slots.find((s) => s.id === targetKey);
      const isLunch = Boolean(slotDef && slotDef.period === "lunch");
      const effDayClosed = allOv === "open" ? false : (allOv === "close" ? true : base.dayClosed);
      const effDinnerOnly = !effDayClosed && base.dinnerOnly;
      const baseSlotClosed = effDayClosed || (effDinnerOnly && isLunch);

      const slotOv = parseOverrideVal(dayEntry[targetKey]);
      const curSlotClosed = slotOv === "open" ? false : (slotOv === "close" ? true : baseSlotClosed);
      nextClosed = !curSlotClosed;

      if (nextClosed === baseSlotClosed) {
        delete dayEntry[targetKey];
      } else {
        dayEntry[targetKey] = nextClosed ? "close" : "open";
      }
      isSpecialOpen = !nextClosed && baseSlotClosed;
    }

    if (Object.keys(dayEntry).length > 0) blocksObj[targetDate] = dayEntry;
    else delete blocksObj[targetDate];

    await saveDiningBlocks(kv, slug, blocksObj, todayYmd);
    return jsonRes({
      ok: true,
      date: targetDate,
      slot_id: targetKey,
      blocked: nextClosed,
      special_open: isSpecialOpen
    });
  }

  // 3-5. オーナー操作：店舗別LINE通知設定の保存（B案）
  if (action === "owner_save_line") {
    const channelToken = String(body?.channel_token || "").trim();
    const ownerUserId = String(body?.owner_user_id || "").trim();
    await saveStoreLineConfig(kv, encKey, slug, { channelToken, ownerUserId });
    return jsonRes({ ok: true, configured: Boolean(channelToken && ownerUserId) });
  }

  // 3-5b. オーナー操作：店舗設定の未入力英語欄をGemini APIで一括自動翻訳（下書き反映・編集可能）
  if (action === "owner_translate_config") {
    const ai = await resolveStoreAi(context.env, kv, slug, site);
    if (!ai.enabled || !ai.apiKey) {
      return jsonRes(
        { ok: false, error: "AI自動翻訳を使うには、「💬 ひと言投稿」タブ下の「🤖 AI設定」からオーナー様のGemini APIキーを登録してONにしてください。" },
        400
      );
    }
    const src = (body?.config && typeof body.config === "object") ? body.config : {};
    const draftCopy = {
      store: {
        name: toNfkcClean(src.store?.name ?? cfg.store.name).slice(0, 40),
        name_en: toNfkcClean(src.store?.name_en ?? "").slice(0, 60)
      },
      slots: sanitizeSlotsList(src.slots, cfg.slots),
      courses: sanitizeMenuList(src.courses, cfg.courses, "food"),
      drinks: sanitizeMenuList(src.drinks, cfg.drinks, "drink"),
      notice_text: String(src.notice_text ?? "").replace(/\r\n/g, "\n").trim().slice(0, 300),
      notice_text_en: String(src.notice_text_en ?? "").replace(/\r\n/g, "\n").trim().slice(0, 400)
    };

    const tr = await translateMissingDiningFields(ai.apiKey, context.env, draftCopy);
    if (!tr.ok) {
      return jsonRes({ ok: false, error: "AI自動翻訳に失敗しました。Gemini APIキーや通信状況をご確認ください。" }, 502);
    }
    return jsonRes({
      ok: true,
      translated_count: tr.count,
      translated: tr.cfg
    });
  }

  // 3-6. オーナー操作：店舗設定（基本情報・営業ルール・席数・時間枠・メニュー）の保存／初期化
  if (action === "owner_save_config") {
    if (body?.reset === true) {
      await Promise.all([
        kv.delete(`dining_cfg:${slug}`),
        kv.delete(`pub_opts:${slug}`)
      ]);
      return jsonRes({ ok: true, reset: true });
    }

    const src = (body?.config && typeof body.config === "object") ? body.config : {};
    const srcStore = (src.store && typeof src.store === "object") ? src.store : {};
    const srcSch = (src.schedule && typeof src.schedule === "object") ? src.schedule : {};
    const srcSeats = (src.seats && typeof src.seats === "object") ? src.seats : {};

    const cleanStoreName = toNfkcClean(srcStore.name ?? cfg.store.name).slice(0, 40) || cfg.store.name;
    const cleanStoreNameEn = toNfkcClean(srcStore.name_en !== undefined ? srcStore.name_en : cfg.store.name_en).slice(0, 60);
    const cleanAddress = toNfkcClean(srcStore.address ?? cfg.store.address).slice(0, 120);
    const cleanTel = toNfkcClean(srcStore.tel ?? cfg.store.tel).slice(0, 32);
    const rawEmail = toNfkcClean(srcStore.email ?? cfg.store.email).toLowerCase().slice(0, 120);
    const cleanEmail = (!rawEmail || isValidEmail(rawEmail)) ? rawEmail : cfg.store.email;
    const rawNotify = toNfkcClean(srcStore.notify_email ?? cfg.store.notify_email).toLowerCase().slice(0, 120);
    const cleanNotify = (!rawNotify || isValidEmail(rawNotify)) ? rawNotify : cfg.store.notify_email;
    const cleanHp = sanitizeHttpUrl(srcStore.homepage_url !== undefined ? srcStore.homepage_url : cfg.store.homepage_url);
    const cleanLineUrl = sanitizeHttpUrl(srcStore.line_official_url !== undefined ? srcStore.line_official_url : cfg.store.line_official_url);
    const showTelPublic = srcStore.show_tel_public !== undefined ? Boolean(srcStore.show_tel_public) : cfg.store.show_tel_public;
    const showEmailPublic = srcStore.show_email_public !== undefined ? Boolean(srcStore.show_email_public) : cfg.store.show_email_public;
    const showEnToggle = srcStore.show_en_toggle !== undefined ? Boolean(srcStore.show_en_toggle) : cfg.store.show_en_toggle;

    const cleanCfg = {
      updated_at: new Date().toISOString(),
      enabled: src.enabled !== false,
      auto_confirm: src.auto_confirm !== false,
      min_days_before: clampInt(src.min_days_before, 0, 14, cfg.min_days_before),
      cutoff_hour: clampInt(src.cutoff_hour, 1, 24, cfg.cutoff_hour),
      max_days_ahead: clampInt(src.max_days_ahead, 7, 90, cfg.max_days_ahead),
      owner_days_ahead: clampInt(src.owner_days_ahead, 30, 365, cfg.owner_days_ahead),
      store: {
        name: cleanStoreName,
        name_en: cleanStoreNameEn,
        address: cleanAddress,
        tel: cleanTel,
        email: cleanEmail,
        notify_email: cleanNotify,
        homepage_url: cleanHp,
        line_official_url: cleanLineUrl,
        show_tel_public: showTelPublic,
        show_email_public: showEmailPublic,
        show_en_toggle: showEnToggle
      },
      schedule: {
        closed_weekdays: Array.isArray(srcSch.closed_weekdays)
          ? sanitizeWeekdays(srcSch.closed_weekdays)
          : cfg.schedule.closed_weekdays,
        dinner_only_weekdays: Array.isArray(srcSch.dinner_only_weekdays)
          ? sanitizeWeekdays(srcSch.dinner_only_weekdays)
          : cfg.schedule.dinner_only_weekdays,
        holiday_open: srcSch.holiday_open !== undefined ? Boolean(srcSch.holiday_open) : cfg.schedule.holiday_open,
        holiday_substitute_closed: srcSch.holiday_substitute_closed !== undefined
          ? Boolean(srcSch.holiday_substitute_closed)
          : cfg.schedule.holiday_substitute_closed
      },
      seats: {
        counter_max_seats: clampInt(srcSeats.counter_max_seats, 0, 30, cfg.seats.counter_max_seats),
        counter_max_party: clampInt(srcSeats.counter_max_party, 1, 6, cfg.seats.counter_max_party),
        table_max_units: clampInt(srcSeats.table_max_units, 1, 30, cfg.seats.table_max_units),
        table_unit_capacity: clampInt(srcSeats.table_unit_capacity, 2, 12, cfg.seats.table_unit_capacity),
        web_max_party: clampInt(srcSeats.web_max_party, 1, 30, cfg.seats.web_max_party)
      },
      slots: sanitizeSlotsList(src.slots, cfg.slots),
      courses: sanitizeMenuList(src.courses, cfg.courses, "food"),
      drinks: sanitizeMenuList(src.drinks, cfg.drinks, "drink"),
      notice_text: String(src.notice_text ?? cfg.notice_text).replace(/\r\n/g, "\n").trim().slice(0, 300),
      notice_text_en: String(src.notice_text_en !== undefined ? src.notice_text_en : cfg.notice_text_en).replace(/\r\n/g, "\n").trim().slice(0, 400)
    };

    let autoTranslatedCount = 0;
    if (showEnToggle) {
      const ai = await resolveStoreAi(context.env, kv, slug, site);
      if (ai.enabled && ai.apiKey) {
        const tr = await translateMissingDiningFields(ai.apiKey, context.env, cleanCfg);
        if (tr.ok) autoTranslatedCount = tr.count;
      }
    }

    const pubOptsMirror = {
      updated_at: cleanCfg.updated_at,
      name: cleanCfg.store.name,
      name_en: cleanCfg.store.name_en,
      tel: cleanTel,
      email: cleanEmail,
      homepage_url: cleanHp,
      line_official_url: cleanLineUrl,
      mobile_options: {
        ja_show_tel: showTelPublic,
        ja_show_email: showEmailPublic,
        en_hide_tel: !showTelPublic,
        en_show_email: showEmailPublic,
        show_hp: Boolean(cleanHp),
        show_qr_card: true,
        show_en_toggle: showEnToggle,
        show_availability: false,
        enable_web_request: false,
        enable_web_request_en: false
      }
    };

    await Promise.all([
      kv.put(`dining_cfg:${slug}`, JSON.stringify(cleanCfg)),
      kv.put(`pub_opts:${slug}`, JSON.stringify(pubOptsMirror))
    ]);
    return jsonRes({ ok: true, config: cleanCfg, auto_translated_count: autoTranslatedCount });
  }

  // 3-6b. 複数端末同期用：クライアント側AES-256-GCM暗号化 常連カルテ（E2EE風鍵付きロッカー）
  // サーバーは暗号文をそのまま出し入れするだけで一切復号しない
  if (action === "owner_crm_get") {
    const blob = await loadJsonKv(kv, `dining_crm:${slug}`, null);
    return jsonRes({ ok: true, blob: blob && blob.iv && blob.ct ? blob : null });
  }

  if (action === "owner_crm_put") {
    const blob = body?.blob;
    if (!blob || typeof blob !== "object") {
      return jsonRes({ ok: false, error: "暗号化データが不正です。" }, 400);
    }
    const iv = String(blob.iv || "").trim();
    const ct = String(blob.ct || "").trim();
    if (!iv || iv.length > 64 || !ct || ct.length > 480000) {
      return jsonRes({ ok: false, error: "暗号化データの形式またはサイズが不正です。" }, 400);
    }
    const nowIso = new Date().toISOString();
    const record = {
      v: 1,
      iv,
      ct,
      count: clampInt(body?.count, 0, 5000, 0),
      updated_at: nowIso
    };
    await kv.put(`dining_crm:${slug}`, JSON.stringify(record));
    return jsonRes({ ok: true, updated_at: nowIso });
  }

  if (action === "owner_crm_clear") {
    await kv.delete(`dining_crm:${slug}`);
    return jsonRes({ ok: true, cleared: true });
  }

  // 3-7. 将来フック：ローカルStreamlit会計ソフト用 未同期予約Pull & ACK
  if (action === "pull_for_accounting") {
    const idxItems = await loadDiningIndex(kv, slug);
    const unsynced = idxItems.filter((it) => !it.synced_at && it.status === "visited");
    const records = await Promise.all(
      unsynced.map(async (it) => {
        let pii = null;
        const enc = await loadJsonKv(kv, `dining_pii:${slug}:${it.booking_id}`, null);
        if (enc?.iv && enc?.ct) {
          try { pii = await decryptPayload(encKey, enc); } catch (_) {}
        }
        return { ...it, customer: pii };
      })
    );
    return jsonRes({ ok: true, records });
  }

  if (action === "ack_accounting") {
    const ackIds = new Set((Array.isArray(body?.booking_ids) ? body.booking_ids : []).map(sanitizeId));
    const idxItems = await loadDiningIndex(kv, slug);
    const nowIso = formatJstDateTime(jstNow);
    for (const it of idxItems) {
      if (ackIds.has(it.booking_id)) it.synced_at = nowIso;
    }
    await Promise.all([
      saveDiningIndex(kv, slug, idxItems, todayYmd),
      ...Array.from(ackIds).map((bid) => kv.delete(`dining_pii:${slug}:${bid}`))
    ]);
    return jsonRes({ ok: true, acked: ackIds.size });
  }

  return jsonRes({ ok: false, error: "未対応のアクションです。" }, 400);
}