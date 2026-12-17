// functions/api/_line.js
// 店舗別 LINE Messaging API Push通知（B案前提・未設定時は安全スキップ）
// 優先順: 1) KV暗号化設定 line_cfg:<slug>  2) 環境変数 LINE_TOKENS (JSON)

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function importAesKey(secretStr) {
  const keyHash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(secretStr))
  );
  return crypto.subtle.importKey("raw", keyHash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function saveStoreLineConfig(kv, encKey, slug, { channelToken, ownerUserId }) {
  if (!kv || !encKey || !slug) return false;
  const ct = String(channelToken || "").trim();
  const uid = String(ownerUserId || "").trim();
  if (!ct || !uid) {
    await kv.delete(`line_cfg:${slug}`);
    return true;
  }
  const key = await importAesKey(encKey);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const pt = new TextEncoder().encode(JSON.stringify({ channel_token: ct, owner_user_id: uid }));
  const buf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, pt);
  await kv.put(
    `line_cfg:${slug}`,
    JSON.stringify({
      v: 1,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(buf)),
      updated_at: new Date().toISOString()
    })
  );
  return true;
}

export async function resolveStoreLineConfig(env, kv, slug) {
  const encKey = String(env?.BOOKING_ENC_KEY || "").trim();

  // 1. KVの店舗別設定
  if (kv && encKey && slug) {
    try {
      const raw = await kv.get(`line_cfg:${slug}`);
      if (raw) {
        const enc = JSON.parse(raw);
        if (enc && enc.iv && enc.ct) {
          const key = await importAesKey(encKey);
          const ptBuf = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: base64ToBytes(enc.iv) },
            key,
            base64ToBytes(enc.ct)
          );
          const parsed = JSON.parse(new TextDecoder().decode(ptBuf));
          if (parsed?.channel_token && parsed?.owner_user_id) {
            return {
              configured: true,
              source: "kv",
              channel_token: String(parsed.channel_token),
              owner_user_id: String(parsed.owner_user_id)
            };
          }
        }
      }
    } catch (_) {}
  }

  // 2. 環境変数 LINE_TOKENS = {"hare":{"channel_token":"...","owner_user_id":"U..."},"_default":{...}}
  if (env?.LINE_TOKENS) {
    try {
      const map = JSON.parse(env.LINE_TOKENS);
      const entry = map?.[slug] || map?._default;
      if (entry?.channel_token && entry?.owner_user_id) {
        return {
          configured: true,
          source: map?.[slug] ? "env_store" : "env_default",
          channel_token: String(entry.channel_token),
          owner_user_id: String(entry.owner_user_id)
        };
      }
    } catch (_) {}
  }

  return { configured: false, source: "none", channel_token: "", owner_user_id: "" };
}

export async function sendLineOwnerPush(env, kv, slug, text) {
  const cfg = await resolveStoreLineConfig(env, kv, slug);
  if (!cfg.configured) {
    return { ok: false, skipped: true, reason: "not_configured" };
  }
  const cleanText = String(text || "").trim().slice(0, 1500);
  if (!cleanText) return { ok: false, skipped: true, reason: "empty_text" };

  try {
    // 安全ルール：必ず個別Push(/push)のみ使用し、broadcastは絶対に使わない
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.channel_token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        to: cfg.owner_user_id,
        messages: [{ type: "text", text: cleanText }]
      })
    });
    if (res.ok) return { ok: true, skipped: false };
    const errText = await res.text().catch(() => "");
    return { ok: false, skipped: false, reason: `http_${res.status}:${errText.slice(0, 120)}` };
  } catch (e) {
    return { ok: false, skipped: false, reason: `fetch_err:${String(e).slice(0, 80)}` };
  }
}