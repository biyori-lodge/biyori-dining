// dining-owner.js
// 飲食店向け オーナースマホ管理UI
// （臨時休業・臨時営業1タップ切替／EN自動・手動編集／複数端末E2EE風常連カルテ同期・3年自動整理・電話検索・接客バッジ）
(function () {
  "use strict";

  const WD_JP = ["日", "月", "火", "水", "木", "金", "土"];
  const CRM_RETENTION_DAYS = 1095; // 最終来店・予約から3年で自動整理
  const CRM_LOCAL_PREFIX = "biyori_dn_crm_v1_";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function shortMd(ymd) {
    const p = String(ymd || "").split("-").map(Number);
    if (p.length !== 3) return ymd;
    const wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
    return `${p[1]}/${p[2]}(${WD_JP[wd]})`;
  }

  function diffDaysYmd(ymdA, ymdB) {
    const a = String(ymdA || "").split("-").map(Number);
    const b = String(ymdB || "").split("-").map(Number);
    if (a.length !== 3 || b.length !== 3) return 0;
    return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
  }

  function getTodayYmdFallback() {
    const d = new Date(Date.now() + (new Date().getTimezoneOffset() + 540) * 60000);
    const p = function (n) { return String(n).padStart(2, "0"); };
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function hiraToKata(str) {
    return String(str || "").replace(/[\u3041-\u3096]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) + 0x60);
    });
  }

  function normName(str) {
    let s = String(str || "");
    if (s.normalize) s = s.normalize("NFKC");
    return hiraToKata(
      s.replace(/[\s\u3000]+/g, "").replace(/(?:様|さま|さん|殿)+$/g, "")
    ).toLowerCase();
  }

  function normPhoneDigits(str) {
    let s = String(str || "");
    if (s.normalize) s = s.normalize("NFKC");
    return s.replace(/\D/g, "");
  }

  function parseBirthdayMd(bStr) {
    const s = String(bStr || "").trim();
    if (!s) return { m: "", d: "" };
    const m = s.match(/^(\d{1,2})\s*(?:月|\/|-)\s*(\d{1,2})?\s*日?$/);
    if (!m) return { m: "", d: "" };
    const mo = Number(m[1]);
    const da = m[2] ? Number(m[2]) : 0;
    if (mo < 1 || mo > 12) return { m: "", d: "" };
    return { m: String(mo), d: (da >= 1 && da <= 31) ? String(da) : "" };
  }

  function formatBirthdayMd(mVal, dVal) {
    const m = Number(mVal || 0);
    const d = Number(dVal || 0);
    if (!m || m < 1 || m > 12) return "";
    if (d >= 1 && d <= 31) return `${m}月${d}日`;
    return `${m}月`;
  }

  function isPlaceholderName(name) {
    const s = String(name || "").trim();
    return !s || s === "（取得済/期限切）" || s === "お客様";
  }

  // ===========================================================================
  // ブラウザ内 AES-256-GCM 暗号化・復号（E2EE風ロッカー同期用）
  // ===========================================================================
  function bytesToB64(bytes) {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(String(b64 || ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveCrmKey(slug, token) {
    if (!window.crypto || !window.crypto.subtle) return null;
    const mat = new TextEncoder().encode(`biyori_crm_e2ee_v1:${slug}:${token}`);
    const hash = await window.crypto.subtle.digest("SHA-256", mat);
    return window.crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  }

  async function encryptCrmPayload(slug, token, obj) {
    const key = await deriveCrmKey(slug, token);
    if (!key) throw new Error("WebCrypto unavailable");
    const iv = new Uint8Array(12);
    window.crypto.getRandomValues(iv);
    const ctBuf = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      key,
      new TextEncoder().encode(JSON.stringify(obj))
    );
    return { v: 1, iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ctBuf)) };
  }

  async function decryptCrmPayload(slug, token, blob) {
    if (!blob || !blob.iv || !blob.ct) return null;
    const key = await deriveCrmKey(slug, token);
    if (!key) return null;
    const ptBuf = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(blob.iv) },
      key,
      b64ToBytes(blob.ct)
    );
    return JSON.parse(new TextDecoder().decode(ptBuf));
  }

  // ===========================================================================
  // 常連カルテ（名寄せ・複数台マージ・3年自動整理・接客バッジ計算）
  // ===========================================================================
  function emptyCrm() {
    return { v: 1, customers: {} };
  }

  function makeCustomerKey(phone, name) {
    const digits = normPhoneDigits(phone);
    if (digits.length >= 9) return `p:${digits}`;
    const nn = normName(name);
    if (nn) return `n:${nn}`;
    return "";
  }

  function normalizeCustomerRecord(c, fallbackKey) {
    const rec = (c && typeof c === "object") ? c : {};
    const key = String(rec.key || fallbackKey || "");
    const visitsObj = {};
    if (rec.visits && typeof rec.visits === "object" && !Array.isArray(rec.visits)) {
      Object.keys(rec.visits).forEach(function (bid) {
        const v = rec.visits[bid];
        if (!v || typeof v !== "object" || !v.d) return;
        visitsObj[bid] = {
          d: String(v.d).slice(0, 10),
          sl: String(v.sl || "").slice(0, 24),
          n: Math.max(1, Number(v.n || 1)),
          st: String(v.st || "confirmed"),
          co: String(v.co || "").slice(0, 40),
          mm: String(v.mm || "").slice(0, 100),
          u: String(v.u || "")
        };
      });
    }
    return {
      key: key,
      name: String(rec.name || "").trim().slice(0, 40),
      phone: String(rec.phone || "").trim().slice(0, 24),
      birthday: String(rec.birthday || "").trim().slice(0, 16),
      memo: String(rec.memo || "").trim().slice(0, 200),
      memo_at: String(rec.memo_at || ""),
      bday_at: String(rec.bday_at || ""),
      updated_at: String(rec.updated_at || ""),
      visits: visitsObj
    };
  }

  function mergeCustomerPair(baseRec, inRec) {
    const a = normalizeCustomerRecord(baseRec, baseRec && baseRec.key);
    const b = normalizeCustomerRecord(inRec, inRec && inRec.key);
    const out = {
      key: a.key || b.key,
      name: a.name,
      phone: a.phone,
      birthday: a.birthday,
      memo: a.memo,
      memo_at: a.memo_at,
      bday_at: a.bday_at,
      updated_at: a.updated_at >= b.updated_at ? a.updated_at : b.updated_at,
      visits: Object.assign({}, a.visits)
    };

    // 名前・電話は更新が新しく、空でない方を採用
    if (!isPlaceholderName(b.name) && (isPlaceholderName(out.name) || b.updated_at >= a.updated_at)) {
      out.name = b.name;
    }
    if (b.phone && (!out.phone || b.updated_at >= a.updated_at)) {
      out.phone = b.phone;
    }
    // 共有メモは memo_at が新しい方を採用（編集による空上書きも時刻で反映）
    if (b.memo_at > out.memo_at) {
      out.memo = b.memo;
      out.memo_at = b.memo_at;
    } else if (!out.memo && b.memo && !out.memo_at) {
      out.memo = b.memo;
      out.memo_at = b.memo_at;
    }
    // 誕生日は bday_at が新しい方を採用（未設定なら非空を採用）
    if (b.bday_at > out.bday_at) {
      out.birthday = b.birthday;
      out.bday_at = b.bday_at;
    } else if (!out.birthday && b.birthday && !out.bday_at) {
      out.birthday = b.birthday;
      out.bday_at = b.bday_at;
    }

    // 来店履歴は booking_id 単位で最新ステータスへマージ
    Object.keys(b.visits).forEach(function (bid) {
      const bv = b.visits[bid];
      const av = out.visits[bid];
      if (!av || String(bv.u || "") >= String(av.u || "")) {
        out.visits[bid] = bv;
      }
    });

    // 1顧客の履歴は直近60件までに制限（サイズ肥大防止）
    const bids = Object.keys(out.visits);
    if (bids.length > 60) {
      bids.sort(function (x, y) {
        return String(out.visits[y].d || "").localeCompare(String(out.visits[x].d || ""));
      });
      const trimmed = {};
      bids.slice(0, 60).forEach(function (bid) { trimmed[bid] = out.visits[bid]; });
      out.visits = trimmed;
    }
    return out;
  }

  function mergeCrmStores(storeA, storeB) {
    const out = emptyCrm();
    const putAll = function (src) {
      if (!src || !src.customers || typeof src.customers !== "object") return;
      Object.keys(src.customers).forEach(function (k) {
        const rec = normalizeCustomerRecord(src.customers[k], k);
        if (!rec.key) return;
        if (out.customers[rec.key]) {
          out.customers[rec.key] = mergeCustomerPair(out.customers[rec.key], rec);
        } else {
          out.customers[rec.key] = rec;
        }
      });
    };
    putAll(storeA);
    putAll(storeB);

    // 名前のみレコード(n:...)と同一名の電話レコード(p:...)が存在したら自動で1人に統合
    const phoneByName = {};
    Object.keys(out.customers).forEach(function (k) {
      if (k.indexOf("p:") === 0) {
        const nn = normName(out.customers[k].name);
        if (nn && !phoneByName[nn]) phoneByName[nn] = k;
      }
    });
    Object.keys(out.customers).forEach(function (k) {
      if (k.indexOf("n:") === 0) {
        const nn = k.slice(2);
        const pKey = phoneByName[nn];
        if (pKey && out.customers[pKey]) {
          const merged = mergeCustomerPair(out.customers[pKey], out.customers[k]);
          merged.key = pKey;
          out.customers[pKey] = merged;
          delete out.customers[k];
        }
      }
    });
    return out;
  }

  function absorbBookingsIntoCrm(crmStore, bookings) {
    const next = mergeCrmStores(crmStore, null);
    const list = Array.isArray(bookings) ? bookings : [];
    list.forEach(function (b) {
      if (!b || !b.booking_id) return;
      if (isPlaceholderName(b.guest_name) && !normPhoneDigits(b.phone)) return;

      let key = makeCustomerKey(b.phone, b.guest_name);
      if (!key) return;

      // 電話あり予約が来たとき、同名の電話なしレコードがあれば引き継ぐ
      if (key.indexOf("p:") === 0 && !next.customers[key]) {
        const nameKey = makeCustomerKey("", b.guest_name);
        if (nameKey && next.customers[nameKey]) {
          const moved = normalizeCustomerRecord(next.customers[nameKey], key);
          moved.key = key;
          next.customers[key] = moved;
          delete next.customers[nameKey];
        }
      }

      const ts = String(b.updated_at || b.created_at || "");
      const incoming = {
        key: key,
        name: isPlaceholderName(b.guest_name) ? "" : String(b.guest_name || "").trim(),
        phone: String(b.phone || "").trim(),
        birthday: String(b.birthday || "").trim(),
        memo: "",
        memo_at: "",
        bday_at: b.birthday ? ts : "",
        updated_at: ts,
        visits: {}
      };
      incoming.visits[b.booking_id] = {
        d: String(b.visit_date || "").slice(0, 10),
        sl: String(b.slot_label || "").slice(0, 24),
        n: Math.max(1, Number(b.party_size || 1)),
        st: String(b.status || "confirmed"),
        co: String(b.course_name || "").slice(0, 40),
        mm: String(b.memo || "").slice(0, 100),
        u: ts
      };

      if (next.customers[key]) {
        next.customers[key] = mergeCustomerPair(next.customers[key], incoming);
      } else {
        next.customers[key] = normalizeCustomerRecord(incoming, key);
      }
    });
    return next;
  }

  // 最終来店・予約から3年（1,095日）経過した顧客を自動整理
  function pruneExpiredCrm(crmStore, todayYmd) {
    const refToday = todayYmd || getTodayYmdFallback();
    const out = emptyCrm();
    let prunedCount = 0;

    Object.keys((crmStore && crmStore.customers) || {}).forEach(function (k) {
      const c = crmStore.customers[k];
      if (!c) return;
      let latestDate = "";
      Object.keys(c.visits || {}).forEach(function (bid) {
        const d = String(c.visits[bid].d || "").slice(0, 10);
        if (d && d > latestDate) latestDate = d;
      });
      if (!latestDate) {
        latestDate = String(c.memo_at || c.updated_at || "").slice(0, 10);
      }
      if (latestDate && diffDaysYmd(latestDate, refToday) > CRM_RETENTION_DAYS) {
        prunedCount += 1;
        return;
      }
      out.customers[k] = c;
    });

    return { crm: out, prunedCount: prunedCount };
  }

  function canonicalCrmString(crmStore) {
    const keys = Object.keys((crmStore && crmStore.customers) || {}).sort();
    const norm = {};
    keys.forEach(function (k) {
      const c = crmStore.customers[k];
      const vKeys = Object.keys(c.visits || {}).sort();
      const visits = {};
      vKeys.forEach(function (vk) { visits[vk] = c.visits[vk]; });
      norm[k] = {
        name: c.name,
        phone: c.phone,
        birthday: c.birthday,
        memo: c.memo,
        memo_at: c.memo_at,
        bday_at: c.bday_at,
        updated_at: c.updated_at,
        visits: visits
      };
    });
    return JSON.stringify(norm);
  }

  function loadLocalCrm(slug) {
    try {
      const raw = localStorage.getItem(CRM_LOCAL_PREFIX + slug);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.customers) return mergeCrmStores(parsed, null);
      }
    } catch (_) {}
    return emptyCrm();
  }

  function saveLocalCrm(slug, crmStore) {
    try {
      localStorage.setItem(CRM_LOCAL_PREFIX + slug, JSON.stringify(crmStore));
    } catch (_) {}
  }

  function findCustomerForBooking(crmStore, phone, name) {
    if (!crmStore || !crmStore.customers) return null;
    const pKey = makeCustomerKey(phone, "");
    if (pKey && crmStore.customers[pKey]) return crmStore.customers[pKey];
    const nKey = makeCustomerKey("", name);
    if (nKey && crmStore.customers[nKey]) return crmStore.customers[nKey];
    const nn = normName(name);
    if (nn) {
      const keys = Object.keys(crmStore.customers);
      for (let i = 0; i < keys.length; i++) {
        if (normName(crmStore.customers[keys[i]].name) === nn) return crmStore.customers[keys[i]];
      }
    }
    return null;
  }

  function computeVisitStats(cust, refDateYmd, excludeBookingId) {
    const refDate = String(refDateYmd || getTodayYmdFallback()).slice(0, 10);
    const refYear = refDate.slice(0, 4);
    const refYm = refDate.slice(0, 7);
    const visitsMap = (cust && cust.visits) || {};
    const active = [];
    let hasCurrentIncluded = false;

    Object.keys(visitsMap).forEach(function (bid) {
      const v = visitsMap[bid];
      if (!v || v.st === "canceled") return;
      if (excludeBookingId && bid === excludeBookingId) {
        hasCurrentIncluded = true;
      }
      active.push(Object.assign({ id: bid }, v));
    });

    active.sort(function (a, b) {
      return String(b.d || "").localeCompare(String(a.d || ""));
    });

    const total = active.length;
    let yearCount = 0;
    let monthCount = 0;
    let prevVisit = null;
    let lastVisitMemo = "";

    active.forEach(function (v) {
      if (String(v.d || "").slice(0, 4) === refYear) yearCount += 1;
      if (String(v.d || "").slice(0, 7) === refYm) monthCount += 1;
      if (!lastVisitMemo && v.mm && (!excludeBookingId || v.id !== excludeBookingId)) {
        lastVisitMemo = v.mm;
      }
      if (!prevVisit && (!excludeBookingId || v.id !== excludeBookingId) && String(v.d || "") < refDate) {
        prevVisit = v;
      }
    });

    const daysSince = prevVisit ? diffDaysYmd(prevVisit.d, refDate) : null;
    return {
      total: total,
      yearCount: yearCount,
      monthCount: monthCount,
      hasCurrentIncluded: hasCurrentIncluded,
      prevDate: prevVisit ? prevVisit.d : "",
      daysSince: daysSince,
      lastVisitMemo: lastVisitMemo,
      recentList: active.slice(0, 5),
      allList: active
    };
  }

  function evaluateBirthdayHint(bdayStr, targetDateYmd) {
    const bd = parseBirthdayMd(bdayStr);
    if (!bd.m) return null;
    const ref = String(targetDateYmd || getTodayYmdFallback()).slice(0, 10);
    const p = ref.split("-").map(Number);
    if (p.length !== 3) return null;
    const vy = p[0];
    const vm = p[1];
    const vd = p[2];
    const bm = Number(bd.m);
    const bDay = bd.d ? Number(bd.d) : 0;

    if (bDay > 0) {
      const refMs = Date.UTC(vy, vm - 1, vd);
      const cands = [
        Date.UTC(vy - 1, bm - 1, bDay),
        Date.UTC(vy, bm - 1, bDay),
        Date.UTC(vy + 1, bm - 1, bDay)
      ];
      let bestDiff = 999;
      cands.forEach(function (ms) {
        const diff = Math.round((ms - refMs) / 86400000);
        if (Math.abs(diff) < Math.abs(bestDiff)) bestDiff = diff;
      });
      if (bestDiff === 0) {
        return { level: "today", text: `🎉 来店日がお誕生日当日！（${bm}月${bDay}日）` };
      }
      if (bestDiff > 0 && bestDiff <= 7) {
        return { level: "near", text: `🎂 もうすぐお誕生日（${bm}月${bDay}日・${bestDiff}日後）` };
      }
      if (bestDiff < 0 && bestDiff >= -7) {
        return { level: "near", text: `🎂 先日お誕生日（${bm}月${bDay}日・${Math.abs(bestDiff)}日前）` };
      }
      if (bm === vm) {
        return { level: "month", text: `🎂 今月お誕生日月（${bm}月${bDay}日）` };
      }
      return { level: "info", text: `🎂 お誕生日：${bm}月${bDay}日` };
    }

    if (bm === vm) {
      return { level: "month", text: `🎂 今月お誕生日月（${bm}月）` };
    }
    return { level: "info", text: `🎂 お誕生日：${bm}月` };
  }

  function searchCrmCustomers(crmStore, queryText) {
    const qRaw = String(queryText || "").trim();
    if (!qRaw || !crmStore || !crmStore.customers) return [];
    const qDigits = normPhoneDigits(qRaw);
    const qName = normName(qRaw);
    const exactOrPrefix = [];
    const partial = [];

    Object.keys(crmStore.customers).forEach(function (k) {
      const c = crmStore.customers[k];
      if (!c) return;
      const cDigits = normPhoneDigits(c.phone);
      const cName = normName(c.name);
      let score = 0;
      if (qDigits.length >= 2 && cDigits) {
        if (cDigits.endsWith(qDigits) || cDigits.indexOf(qDigits) === 0) score = 2;
        else if (cDigits.indexOf(qDigits) >= 0) score = 1;
      }
      if (score < 2 && qName && cName) {
        if (cName.indexOf(qName) === 0) score = 2;
        else if (cName.indexOf(qName) >= 0) score = Math.max(score, 1);
      }
      if (score === 2) exactOrPrefix.push(c);
      else if (score === 1) partial.push(c);
    });

    const sortByRecency = function (a, b) {
      return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
    };
    exactOrPrefix.sort(sortByRecency);
    partial.sort(sortByRecency);
    return exactOrPrefix.concat(partial).slice(0, 6);
  }

  function cloneConfig(cfg) {
    const src = cfg || {};
    const store = src.store || {};
    const sch = src.schedule || {};
    const seats = src.seats || {};
    return {
      enabled: src.enabled !== false,
      auto_confirm: src.auto_confirm !== false,
      min_days_before: Number(src.min_days_before ?? 1),
      cutoff_hour: Number(src.cutoff_hour ?? 24),
      max_days_ahead: Number(src.max_days_ahead ?? 30),
      owner_days_ahead: Number(src.owner_days_ahead ?? 180),
      store: {
        name: String(store.name || ""),
        name_en: String(store.name_en || ""),
        address: String(store.address || ""),
        tel: String(store.tel || ""),
        email: String(store.email || ""),
        notify_email: String(store.notify_email || ""),
        homepage_url: String(store.homepage_url || ""),
        line_official_url: String(store.line_official_url || ""),
        show_tel_public: store.show_tel_public !== false,
        show_email_public: Boolean(store.show_email_public),
        show_en_toggle: Boolean(store.show_en_toggle)
      },
      schedule: {
        closed_weekdays: Array.isArray(sch.closed_weekdays) ? sch.closed_weekdays.map(Number) : [1],
        dinner_only_weekdays: Array.isArray(sch.dinner_only_weekdays) ? sch.dinner_only_weekdays.map(Number) : [2],
        holiday_open: sch.holiday_open !== false,
        holiday_substitute_closed: sch.holiday_substitute_closed !== false
      },
      seats: {
        counter_max_seats: Number(seats.counter_max_seats ?? 4),
        counter_max_party: Number(seats.counter_max_party ?? 2),
        table_max_units: Number(seats.table_max_units ?? 3),
        table_unit_capacity: Number(seats.table_unit_capacity ?? 4),
        web_max_party: Number(seats.web_max_party ?? 8)
      },
      slots: (Array.isArray(src.slots) ? src.slots : []).map(function (sl) {
        return {
          id: String(sl.id || ""),
          label: String(sl.label || ""),
          label_en: String(sl.label_en || ""),
          short: String(sl.short || ""),
          period: sl.period === "lunch" ? "lunch" : "dinner"
        };
      }),
      courses: (Array.isArray(src.courses) ? src.courses : []).map(function (c) {
        return {
          id: String(c.id || ""),
          label: String(c.label || ""),
          label_en: String(c.label_en || ""),
          price: Number(c.price || 0),
          periods: Array.isArray(c.periods) ? c.periods.slice() : ["dinner"]
        };
      }),
      drinks: (Array.isArray(src.drinks) ? src.drinks : []).map(function (d) {
        return {
          id: String(d.id || ""),
          label: String(d.label || ""),
          label_en: String(d.label_en || ""),
          price: Number(d.price || 0),
          periods: Array.isArray(d.periods) ? d.periods.slice() : ["dinner"]
        };
      }),
      notice_text: String(src.notice_text || ""),
      notice_text_en: String(src.notice_text_en || "")
    };
  }

  function injectOwnerStyles() {
    if (document.getElementById("biyori-dining-owner-css")) return;
    const style = document.createElement("style");
    style.id = "biyori-dining-owner-css";
    style.textContent = `
      .do-subtabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 10px; }
      .do-stab {
        padding: 10px 4px; border-radius: 9px; border: 1px solid #475569;
        background: #0F172A; color: #CBD5E1; font-size: 0.78rem; font-weight: 800;
        cursor: pointer; touch-action: manipulation;
      }
      .do-stab.on { background: #D95A32; border-color: #FB923C; color: #FFFFFF; }
      .do-bk {
        background: rgba(15, 23, 42, 0.85); border: 1px solid #334155;
        border-left: 4px solid #34D399; border-radius: 10px; padding: 10px; margin-bottom: 8px;
      }
      .do-bk.visited { border-left-color: #60A5FA; opacity: 0.82; }
      .do-bk.canceled { border-left-color: #64748B; opacity: 0.58; }
      .do-bk-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 0.86rem; font-weight: 800; }
      .do-bk-meta { font-size: 0.76rem; color: #CBD5E1; margin-top: 4px; line-height: 1.45; }
      .do-bk-acts { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
      .do-act-btn {
        padding: 7px 11px; border-radius: 8px; font-size: 0.75rem; font-weight: 800;
        border: 1px solid #475569; background: #1E293B; color: #F8FAFC; cursor: pointer;
        text-decoration: none;
      }
      .do-act-btn.visit { border-color: #34D399; background: rgba(6, 78, 59, 0.55); color: #A7F3D0; }
      .do-act-btn.cancel { border-color: #F87171; background: rgba(127, 29, 29, 0.45); color: #FECACA; }
      .do-act-btn.tel { border-color: #38BDF8; background: rgba(2, 132, 199, 0.28); color: #E0F2FE; }
      .do-act-btn.crm { border-color: #FBBF24; background: rgba(245, 158, 11, 0.18); color: #FEF3C7; }
      .do-pill {
        display: inline-block; font-size: 0.67rem; font-weight: 800; padding: 1px 6px;
        border-radius: 999px; background: rgba(56, 189, 248, 0.22); color: #BAE6FD;
      }
      .do-pill.phone { background: rgba(245, 158, 11, 0.22); color: #FDE68A; }

      /* 温かい接客バッジ＆常連カルテ */
      .do-crm-badges { display: flex; flex-wrap: wrap; gap: 4px; margin: 5px 0 4px; }
      .do-cbadge {
        display: inline-block; font-size: 0.69rem; font-weight: 800; padding: 2px 7px;
        border-radius: 999px; line-height: 1.3;
      }
      .do-cbadge.new { background: rgba(16, 185, 129, 0.18); color: #A7F3D0; border: 1px solid rgba(52, 211, 153, 0.4); }
      .do-cbadge.rep { background: rgba(251, 191, 36, 0.2); color: #FEF08A; border: 1px solid rgba(251, 191, 36, 0.5); }
      .do-cbadge.bday-today { background: linear-gradient(135deg, #EC4899, #F59E0B); color: #FFFFFF; border: 1px solid #FDE68A; }
      .do-cbadge.bday-near { background: rgba(236, 72, 153, 0.28); color: #FBCFE8; border: 1px solid rgba(244, 114, 182, 0.6); }
      .do-cbadge.bday-month { background: rgba(236, 72, 153, 0.16); color: #F9A8D4; border: 1px solid rgba(244, 114, 182, 0.35); }
      .do-crm-memo-inline {
        margin-top: 3px; padding: 4px 7px; border-radius: 6px;
        background: rgba(245, 158, 11, 0.12); border-left: 3px solid #F59E0B;
        font-size: 0.73rem; color: #FEF3C7;
      }
      .do-crm-drawer {
        margin-top: 8px; padding: 9px; border-radius: 8px;
        background: rgba(2, 6, 23, 0.78); border: 1px solid rgba(251, 191, 36, 0.42);
      }
      .do-crm-hist-item {
        font-size: 0.71rem; color: #CBD5E1; padding: 3px 0;
        border-bottom: 1px dashed rgba(148, 163, 184, 0.2);
      }
      .do-crm-hist-item:last-child { border-bottom: 0; }
      .do-bday-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .do-suggest-list { display: flex; flex-direction: column; gap: 5px; margin: 6px 0 8px; }
      .do-suggest-btn {
        width: 100%; text-align: left; padding: 8px 10px; border-radius: 8px;
        background: #0B1120; border: 1px solid #38BDF8; color: #F8FAFC;
        cursor: pointer; font-family: inherit;
      }
      .do-suggest-btn:active { background: #1E3A5F; }
      .do-picked-card {
        margin: 0 0 9px; padding: 9px 10px; border-radius: 9px;
        background: rgba(6, 78, 59, 0.42); border: 1px solid rgba(52, 211, 153, 0.55);
        font-size: 0.75rem; color: #ECFDF5; line-height: 1.5;
      }
      .do-picked-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 4px; }

      .do-day {
        background: rgba(15, 23, 42, 0.84); border: 1px solid #334155;
        border-radius: 10px; padding: 8px 9px; margin-bottom: 7px;
      }
      .do-day.closed { border-color: #64748B; background: rgba(51, 65, 85, 0.45); }
      .do-day.special-open { border-color: rgba(251, 191, 36, 0.65); }
      .do-day-hdr { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
      .do-day-lbl { font-size: 0.86rem; font-weight: 800; }
      .do-day-lbl.sun { color: #FCA5A5; }
      .do-day-lbl.sat { color: #93C5FD; }
      .do-toggles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
      .do-tbtn {
        padding: 7px 3px; border-radius: 7px; font-size: 0.71rem; font-weight: 800;
        border: 1px solid #34D399; background: rgba(6, 78, 59, 0.35); color: #D1FAE5;
        cursor: pointer; touch-action: manipulation; line-height: 1.25;
      }
      .do-tbtn.stopped { border-color: #F87171; background: rgba(127, 29, 29, 0.48); color: #FECACA; }
      .do-tbtn.base-closed { border-color: #64748B; background: rgba(30, 41, 59, 0.65); color: #94A3B8; }
      .do-tbtn.special-open { border-color: #FBBF24; background: rgba(245, 158, 11, 0.26); color: #FEF3C7; }
      .do-tbtn.charter { border-color: #C084FC; background: rgba(126, 34, 206, 0.34); color: #F3E8FF; }
      .do-cal-nav { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 6px; }
      .do-cal-btn { padding: 6px 10px; border-radius: 8px; border: 1px solid #475569; background: #0F172A; color: #E2E8F0; font-size: 0.74rem; font-weight: 800; cursor: pointer; }
      .do-cal-btn:disabled { opacity: 0.35; cursor: not-allowed; }
      .do-cal-month { font-size: 0.9rem; font-weight: 800; color: #F8FAFC; }
      .do-cal-legend { font-size: 0.67rem; color: #94A3B8; margin-bottom: 6px; line-height: 1.4; }
      .do-cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; margin-bottom: 10px; }
      .do-cal-wd { text-align: center; font-size: 0.68rem; font-weight: 800; color: #94A3B8; padding: 2px 0; }
      .do-cal-wd.sun { color: #FCA5A5; }
      .do-cal-wd.sat { color: #93C5FD; }
      .do-cal-cell {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        min-height: 52px; border-radius: 8px; border: 1px solid #1E293B;
        background: rgba(15, 23, 42, 0.52); padding: 3px 1px; line-height: 1.15;
        color: #E2E8F0; cursor: pointer; touch-action: manipulation;
      }
      .do-cal-cell.empty { background: transparent; border-color: transparent; cursor: default; }
      .do-cal-cell.off { background: rgba(15, 23, 42, 0.24); color: #475569; cursor: default; }
      .do-cal-cell.closed { background: rgba(51, 65, 85, 0.35); border-color: #475569; color: #94A3B8; }
      .do-cal-cell.open { background: rgba(16, 185, 129, 0.13); border-color: rgba(52, 211, 153, 0.38); }
      .do-cal-cell.few { background: rgba(245, 158, 11, 0.16); border-color: rgba(251, 191, 36, 0.48); }
      .do-cal-cell.full { background: rgba(127, 29, 29, 0.34); border-color: rgba(248, 113, 113, 0.45); }
      .do-cal-cell.charter { background: rgba(126, 34, 206, 0.28); border-color: rgba(192, 132, 252, 0.6); }
      .do-cal-cell.special { border-color: #FBBF24; background: rgba(245, 158, 11, 0.22); }
      .do-cal-cell.sel { background: rgba(217, 90, 50, 0.42) !important; border-color: #FB923C !important; box-shadow: 0 0 0 1px #FB923C inset; }
      .do-cal-d { font-size: 0.72rem; font-weight: 800; }
      .do-cal-d.sun { color: #FCA5A5; }
      .do-cal-d.sat { color: #93C5FD; }
      .do-cal-rem { font-size: 0.62rem; font-weight: 800; margin-top: 2px; color: #6EE7B7; white-space: nowrap; }
      .do-cal-cell.few .do-cal-rem { color: #FDE68A; }
      .do-cal-cell.full .do-cal-rem { color: #FCA5A5; }
      .do-cal-cell.charter .do-cal-rem { color: #E9D5FF; }
      .do-cal-cell.closed .do-cal-rem { color: #94A3B8; }
      .do-cal-g { font-size: 0.58rem; font-weight: 800; color: #7DD3FC; margin-top: 1px; }
      .do-cal-detail {
        background: rgba(15, 23, 42, 0.92); border: 1px solid rgba(251, 146, 60, 0.55);
        border-radius: 10px; padding: 10px;
      }
      .do-date-sep {
        padding: 5px 9px; margin: 10px 0 6px; border-radius: 7px;
        background: rgba(2, 132, 199, 0.14); border-left: 3px solid #38BDF8;
      }
      .do-date-sep:first-of-type { margin-top: 2px; }
      .do-date-sep-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 0.75rem; font-weight: 800; color: #BAE6FD; flex-wrap: wrap; }
      .do-date-prep { font-size: 0.71rem; font-weight: 800; color: #FDE68A; margin-top: 2px; line-height: 1.4; }
      .do-bk-compact {
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
        width: 100%; text-align: left; font-family: inherit;
        background: rgba(15, 23, 42, 0.52); border: 1px solid #334155;
        border-left: 4px solid #60A5FA; border-radius: 8px;
        padding: 7px 10px; margin-bottom: 6px; color: #94A3B8;
        font-size: 0.75rem; font-weight: 700; cursor: pointer;
      }
      .do-bk-compact:active { background: rgba(30, 41, 59, 0.8); }

      .do-mini-box {
        background: rgba(15, 23, 42, 0.82); border: 1px solid rgba(148, 163, 184, 0.32);
        border-radius: 10px; padding: 9px 11px; margin-top: 8px;
      }
      .do-mini-box.line { border-color: rgba(52, 211, 153, 0.42); }
      .do-mini-box.crm { border-color: rgba(251, 191, 36, 0.42); }
      .do-mini-hdr { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
      .do-cfg-tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin: 8px 0 6px; }
      .do-cfg-tab {
        padding: 6px 3px; border-radius: 7px; border: 1px solid #475569;
        background: #0B1120; color: #94A3B8; font-size: 0.72rem; font-weight: 800; cursor: pointer;
      }
      .do-cfg-tab.on { background: rgba(217, 90, 50, 0.32); border-color: #FB923C; color: #FFEDD5; }
      .do-mini-sec { font-size: 0.71rem; font-weight: 800; color: #93C5FD; margin: 8px 0 4px; }
      .do-mini-fld { margin-bottom: 6px; }
      .do-mini-fld label { display: block; font-size: 0.67rem; color: #94A3B8; font-weight: 700; margin-bottom: 2px; }
      .do-mini-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .do-chk-grid { display: flex; flex-wrap: wrap; gap: 6px 10px; font-size: 0.73rem; color: #E2E8F0; margin-top: 4px; }
      .do-chk-lbl { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-weight: 700; }
      .do-wd-row { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
      .do-wd-btn {
        padding: 6px 0; border-radius: 6px; border: 1px solid #475569;
        background: #0B1120; color: #CBD5E1; font-size: 0.72rem; font-weight: 800; cursor: pointer;
      }
      .do-wd-btn.closed-on { background: rgba(220, 38, 38, 0.42); border-color: #F87171; color: #FEE2E2; }
      .do-wd-btn.din-on { background: rgba(245, 158, 11, 0.32); border-color: #FBBF24; color: #FEF3C7; }
      .do-num-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .do-num-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px; }
      .do-num-item label { display: block; font-size: 0.66rem; color: #94A3B8; font-weight: 700; margin-bottom: 2px; }
      .do-mini-in {
        width: 100%; padding: 6px 7px; border-radius: 7px; border: 1px solid #475569;
        background: #0B1120; color: #FFFFFF; font-size: 0.8rem; font-family: inherit;
      }
      .do-mini-in:focus { outline: none; border-color: #FB923C; }
      .do-en-in {
        width: 100%; padding: 5px 7px; border-radius: 6px;
        border: 1px dashed rgba(56, 189, 248, 0.45);
        background: rgba(11, 17, 32, 0.72); color: #BAE6FD;
        font-size: 0.74rem; font-family: inherit; margin: 2px 0 6px;
      }
      .do-en-in:focus { outline: none; border-color: #38BDF8; border-style: solid; }
      .do-en-bar {
        display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap;
        background: rgba(2, 132, 199, 0.14); border: 1px solid rgba(56, 189, 248, 0.42);
        border-radius: 8px; padding: 7px 9px; margin: 4px 0 8px;
        font-size: 0.71rem; color: #E0F2FE; line-height: 1.4;
      }
      .do-en-tr-btn {
        padding: 5px 10px; border-radius: 7px; border: 1px solid #38BDF8;
        background: rgba(2, 132, 199, 0.35); color: #FFFFFF;
        font-size: 0.72rem; font-weight: 800; cursor: pointer; white-space: nowrap;
      }
      .do-en-tr-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .do-menu-row {
        display: grid; grid-template-columns: 1fr 66px 46px 26px; gap: 4px;
        align-items: center; margin-bottom: 4px;
      }
      .do-slot-row {
        display: grid; grid-template-columns: 1fr 48px 26px; gap: 4px;
        align-items: center; margin-bottom: 4px;
      }
      .do-p-btn {
        padding: 6px 2px; border-radius: 6px; border: 1px solid #475569;
        background: #1E293B; color: #CBD5E1; font-size: 0.66rem; font-weight: 800;
        cursor: pointer; white-space: nowrap;
      }
      .do-p-btn.both { border-color: #38BDF8; background: rgba(2, 132, 199, 0.25); color: #E0F2FE; }
      .do-x-btn {
        padding: 5px 0; border-radius: 6px; border: 1px solid rgba(248, 113, 113, 0.5);
        background: rgba(127, 29, 29, 0.45); color: #FECACA; font-size: 0.76rem; font-weight: 800; cursor: pointer;
      }
      .do-add-mini {
        padding: 3px 8px; border-radius: 6px; border: 1px dashed #64748B;
        background: transparent; color: #CBD5E1; font-size: 0.69rem; font-weight: 700; cursor: pointer;
      }
      .do-cfg-acts { display: grid; grid-template-columns: 1.5fr 1fr; gap: 6px; margin-top: 9px; }
    `;
    document.head.appendChild(style);
  }

  const st = {
    slug: "",
    token: "",
    loaded: false,
    loading: false,
    data: null,
    subTab: "list",
    calMonthOffset: 0,
    calSelectedDate: "",
    expandedVisitedIds: {},
    showCanceled: false,
    cfgPanelOpen: false,
    cfgSubTab: "basic",
    cfgDraft: null,
    linePanelOpen: false,
    crmPanelOpen: false,
    crmSearchQuery: "",
    crm: emptyCrm(),
    crmSynced: false,
    crmSyncing: false,
    crmUpdatedAt: "",
    openBookingCrmId: "",
    editCrmMemo: "",
    editCrmBdayM: "",
    editCrmBdayD: "",
    showAllHistBk: false,
    phoneCrmOpen: false,
    showAllHistPhone: false,
    phoneCrmMemo: "",
    busy: false,    addForm: {
      visit_date: "",
      slot_id: "dinner_1",
      party_size: 2,
      seat_pref: "table",
      course_id: "seat_only",
      drink_id: "drink_none",
      guest_name: "",
      phone: "",
      bday_m: "",
      bday_d: "",
      memo: "",
      pickedCustomerKey: ""
    }
  };

  let ctxOpts = null;

  function toast(msg, isErr) {
    if (ctxOpts && typeof ctxOpts.showToast === "function") ctxOpts.showToast(msg, isErr);
  }

  function callApi(payload) {
    return fetch("/api/dining", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ id: st.slug, token: st.token }, payload))
    }).then(function (r) { return r.json(); });
  }

  // 複数端末E2EE風同期：最新KVロッカー取得 → 復号 → ローカル＋最新予約とマージ → 3年自動整理 → 差分時のみ再暗号化保存
  async function syncCrmWithCloud(bookings, mutatorFn) {
    if (!st.slug || !st.token) return false;
    st.crmSyncing = true;
    const todayYmd = (st.data && st.data.today) || getTodayYmdFallback();
    let remoteCrm = null;
    let remoteCanon = "";

    try {
      const getRes = await callApi({ action: "owner_crm_get" });
      if (getRes && getRes.ok && getRes.blob) {
        try {
          remoteCrm = await decryptCrmPayload(st.slug, st.token, getRes.blob);
          if (remoteCrm && remoteCrm.customers) {
            remoteCrm = mergeCrmStores(remoteCrm, null);
            remoteCanon = canonicalCrmString(remoteCrm);
            st.crmUpdatedAt = String(getRes.blob.updated_at || "");
          }
        } catch (_) {
          // 鍵変更等で復号不可の場合はローカル優先で継続
          remoteCrm = null;
        }
      }
    } catch (_) {
      st.crmSyncing = false;
      return false;
    }

    let merged = mergeCrmStores(remoteCrm || emptyCrm(), st.crm);
    if (Array.isArray(bookings) && bookings.length) {
      merged = absorbBookingsIntoCrm(merged, bookings);
    }
    if (typeof mutatorFn === "function") {
      mutatorFn(merged);
    }

    const pruned = pruneExpiredCrm(merged, todayYmd);
    st.crm = pruned.crm;
    saveLocalCrm(st.slug, st.crm);

    const nextCanon = canonicalCrmString(st.crm);
    const hasCustomers = Object.keys(st.crm.customers).length > 0;
    const changed = (nextCanon !== remoteCanon) && (hasCustomers || Boolean(remoteCrm));

    if (changed) {
      try {
        const encBlob = await encryptCrmPayload(st.slug, st.token, st.crm);
        const putRes = await callApi({
          action: "owner_crm_put",
          blob: encBlob,
          count: Object.keys(st.crm.customers).length
        });
        if (putRes && putRes.ok) {
          st.crmUpdatedAt = String(putRes.updated_at || new Date().toISOString());
        }
      } catch (_) {}
    }

    st.crmSynced = true;
    st.crmSyncing = false;
    return true;
  }

  function loadData(silent) {
    st.loading = true;
    if (!silent) draw();
    return callApi({ action: "owner_list" })
      .then(function (res) {
        st.loading = false;
        st.loaded = true;
        if (res && res.ok) {
          st.data = res;
          if (!st.addForm.visit_date && res.today) st.addForm.visit_date = res.today;
          if (!st.cfgPanelOpen) st.cfgDraft = cloneConfig(res.config);
          if (res.config && res.config.store && res.config.store.name) {
            const nameSpan = document.querySelector(".hdr .fac-name span");
            if (nameSpan) nameSpan.textContent = res.config.store.name;
          }
          // まずローカルカルテへ最新予約を即吸収して表示
          st.crm = absorbBookingsIntoCrm(st.crm, res.bookings || []);
          saveLocalCrm(st.slug, st.crm);
          if (!silent) toast("🍽️ 最新の予約情報を取得しました", false);
          draw();
          // 裏側で暗号化ロッカーと複数端末マージ同期
          syncCrmWithCloud(res.bookings || []).then(function () {
            if (st.subTab === "add") {
              updatePhoneSuggestDom();
            } else {
              draw();
            }
          });
        } else {
          if (!silent) toast((res && res.error) || "予約一覧の取得に失敗しました", true);
          draw();
        }
      })
      .catch(function () {
        st.loading = false;
        st.loaded = true;
        if (!silent) toast("通信エラーが発生しました", true);
        draw();
      });
  }

  function buildMonthDayOptionsHtml(selM, selD) {
    const mOpts = [`<option value="">月（任意）</option>`];
    for (let m = 1; m <= 12; m++) {
      mOpts.push(`<option value="${m}" ${String(selM) === String(m) ? "selected" : ""}>${m}月</option>`);
    }
    const dOpts = [`<option value="">日（任意）</option>`];
    for (let da = 1; da <= 31; da++) {
      dOpts.push(`<option value="${da}" ${String(selD) === String(da) ? "selected" : ""}>${da}日</option>`);
    }
    return { mOpts: mOpts.join(""), dOpts: dOpts.join("") };
  }

  function buildCustomerBadgesHtml(cust, refDateYmd, bookingId, fallbackBirthday) {
    const stats = computeVisitStats(cust, refDateYmd, bookingId);
    const pills = [];

    if (stats.total <= 1) {
      pills.push(`<span class="do-cbadge new">🌱 はじめまして</span>`);
    } else {
      const subParts = [];
      if (stats.yearCount > 0) subParts.push(`今年${stats.yearCount}`);
      if (stats.monthCount > 1) subParts.push(`今月${stats.monthCount}`);
      const subTxt = subParts.length ? `（${subParts.join("・")}）` : "";
      const prevTxt = stats.prevDate ? `｜前回${shortMd(stats.prevDate)}` : "";
      pills.push(`<span class="do-cbadge rep">🌟 通算${stats.total}回目${esc(subTxt)}${esc(prevTxt)}</span>`);
    }

    const bdaySrc = (cust && cust.birthday) || fallbackBirthday || "";
    const bh = evaluateBirthdayHint(bdaySrc, refDateYmd);
    if (bh && bh.level !== "info") {
      const cls = bh.level === "today" ? "bday-today" : (bh.level === "near" ? "bday-near" : "bday-month");
      pills.push(`<span class="do-cbadge ${cls}">${esc(bh.text)}</span>`);
    }

    return pills.length ? `<div class="do-crm-badges">${pills.join("")}</div>` : "";
  }

  function buildVisitHistoryHtml(stats, showAll, toggleBtnId) {
    const all = (stats && stats.allList) || [];
    if (!all.length) {
      return `<div style="font-size:0.71rem;color:#94A3B8;margin-bottom:6px;">来店履歴はまだありません。</div>`;
    }
    const items = showAll ? all : all.slice(0, 5);
    const hasMore = all.length > 5;
    const hdrTxt = hasMore
      ? (showAll ? `📋 来店履歴（全${all.length}件表示中）` : `📋 来店履歴（直近5件 ／ 全${all.length}件）`)
      : `📋 来店履歴（全${all.length}件）`;
    const rows = items.map(function (h) {
      return `<div class="do-crm-hist-item">📅 ${esc(shortMd(h.d))} ${esc(h.sl)} ／ ${h.n}名 ／ ${esc(h.co || "お席のみ")}${h.mm ? ` ／ 📝${esc(h.mm)}` : ""}</div>`;
    }).join("");
    const toggleBtn = hasMore
      ? `<button type="button" class="do-act-btn" id="${esc(toggleBtnId)}" style="margin-top:5px;padding:3px 9px;font-size:0.69rem;">${showAll ? "▲ 直近5件に戻す" : `▼ すべての履歴を表示（全${all.length}件）`}</button>`
      : "";
    return `
      <div style="margin-bottom:7px;">
        <div style="font-size:0.69rem;color:#93C5FD;font-weight:800;margin-bottom:2px;">${esc(hdrTxt)}</div>
        ${rows}
        ${toggleBtn}
      </div>`;
  }

  function buildListHtml() {
    const today = (st.data && st.data.today) || "";
    const all = (st.data && st.data.bookings) || [];
    const list = all.filter(function (b) {
      if (!st.showCanceled && b.status === "canceled") return false;
      return b.visit_date >= today || b.status === "pending";
    });

    const toggleRow = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <span style="font-size:0.8rem;font-weight:800;color:#E2E8F0;">本日以降の予約（${list.length}件）</span>
        <button type="button" class="do-act-btn" id="btnDoShowCanceled" style="font-size:0.71rem;padding:5px 8px;">
          ${st.showCanceled ? "キャンセルを隠す" : "キャンセルも表示"}
        </button>
      </div>`;

    if (!list.length) {
      return `${toggleRow}<div style="font-size:0.82rem;color:#94A3B8;padding:12px 4px;">現在、本日以降の予約はありません。</div>`;
    }

    // 日付ごとの残り組数・来店済数・仕込みコース自動集計
    const dateMeta = {};
    list.forEach(function (b) {
      if (!dateMeta[b.visit_date]) {
        dateMeta[b.visit_date] = { remCnt: 0, remGuests: 0, visCnt: 0, courses: {} };
      }
      if (b.status === "canceled") return;
      const m = dateMeta[b.visit_date];
      if (b.status === "visited") {
        m.visCnt += 1;
      } else {
        m.remCnt += 1;
        m.remGuests += Number(b.party_size || 0);
      }
      const cName = String(b.course_name || "").trim();
      if (b.course_id !== "seat_only" && cName && !/お席のみ/.test(cName)) {
        m.courses[cName] = (m.courses[cName] || 0) + Number(b.party_size || 0);
      }
    });

    let lastSepDate = "";
    const cards = list.map(function (b) {
      let sepHtml = "";
      if (b.visit_date !== lastSepDate) {
        lastSepDate = b.visit_date;
        const dm = dateMeta[b.visit_date];
        const dayPrefix = b.visit_date === today ? "今日 " : "";
        let sumTxt = "取消のみ";
        if (dm.remCnt > 0 && dm.visCnt > 0) {
          sumTxt = `あと${dm.remCnt}組・${dm.remGuests}名（来店済${dm.visCnt}組）`;
        } else if (dm.remCnt > 0) {
          sumTxt = `計${dm.remCnt}組・${dm.remGuests}名`;
        } else if (dm.visCnt > 0) {
          sumTxt = `✅ 来店済 ${dm.visCnt}組`;
        }
        const prepParts = Object.keys(dm.courses).map(function (k) {
          return `${k}×${dm.courses[k]}`;
        });
        const prepHtml = prepParts.length
          ? `<div class="do-date-prep">🍳 仕込み計：${esc(prepParts.join(" ／ "))}</div>`
          : "";
        sepHtml = `
          <div class="do-date-sep">
            <div class="do-date-sep-top">
              <span>📅 ${esc(dayPrefix)}${esc(shortMd(b.visit_date))}</span>
              <span>${esc(sumTxt)}</span>
            </div>
            ${prepHtml}
          </div>`;
      }

      const seatTxt = b.seat_type === "charter"
        ? "👑 貸切"
        : (b.seat_type === "counter" ? `カウンター${b.counter_seats || b.party_size}席` : `テーブル${b.table_units || 1}卓`);

      // 来店済カードは自動で1行へ折りたたみ（タップで展開）
      if (b.status === "visited" && !st.expandedVisitedIds[b.booking_id]) {
        const shortSlot = String(b.slot_label || "").split("〜")[0];
        return `${sepHtml}
          <button type="button" class="do-bk-compact" data-do-exp-vis="${esc(b.booking_id)}">
            <span>✅ ${esc(shortSlot)} ／ ${esc(b.guest_name || "お客様")} 様（${b.party_size}名・${esc(seatTxt)}）</span>
            <span style="font-size:0.68rem;color:#7DD3FC;white-space:nowrap;">▾ 詳細</span>
          </button>`;
      }

      const srcPill = b.source === "phone"
        ? `<span class="do-pill phone">📞 電話/店頭</span>`
        : `<span class="do-pill">🌐 Web</span>`;
      const stLabel = b.status === "visited" ? "✅ 来店済" : (b.status === "canceled" ? "❌ 取消" : "🟢 確定");
      const totalStr = Number(b.estimated_total || 0) > 0 ? ` ／ ¥${Number(b.estimated_total).toLocaleString()}` : "";
      const telClean = String(b.phone || "").replace(/[^0-9+]/g, "");
      const drinkPart = (b.drink_name && !/飲み放題なし/.test(b.drink_name)) ? ` ＋ ${esc(b.drink_name)}` : "";

      const cust = findCustomerForBooking(st.crm, b.phone, b.guest_name);
      const badgesHtml = b.status !== "canceled"
        ? buildCustomerBadgesHtml(cust, b.visit_date, b.booking_id, b.birthday)
        : "";
      const sharedMemoHtml = (cust && cust.memo)
        ? `<div class="do-crm-memo-inline">💛 共有メモ：${esc(cust.memo)}</div>`
        : "";
      const bdayInline = (!badgesHtml.includes("お誕生日") && ((cust && cust.birthday) || b.birthday))
        ? `<div style="color:#F9A8D4;">🎂 誕生日：${esc((cust && cust.birthday) || b.birthday)}</div>`
        : "";

      let drawerHtml = "";
      if (st.openBookingCrmId === b.booking_id) {
        const stats = computeVisitStats(cust, b.visit_date, null);
        const histHtml = buildVisitHistoryHtml(stats, st.showAllHistBk, "btnDoHistAllBk");
        const mdOpts = buildMonthDayOptionsHtml(st.editCrmBdayM, st.editCrmBdayD);
        drawerHtml = `
          <div class="do-crm-drawer">
            <div style="font-size:0.73rem;font-weight:800;color:#FDE68A;margin-bottom:4px;">📒 常連カルテ（全スタッフのスマホで暗号化共有）</div>
            ${histHtml}
            <label class="lbl" style="margin-top:4px;">💛 共有ひと言メモ（好み・アレルギー・席の希望など）</label>
            <input type="text" class="do-mini-in" id="doEditCrmMemo" maxlength="200" placeholder="例：泡盛お湯割り好み・窓際席希望" value="${esc(st.editCrmMemo)}" />
            <label class="lbl" style="margin-top:6px;">🎂 お誕生日（任意）</label>
            <div class="do-bday-row">
              <select class="do-mini-in" id="doEditCrmBm">${mdOpts.mOpts}</select>
              <select class="do-mini-in" id="doEditCrmBd">${mdOpts.dOpts}</select>
            </div>
            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:6px;margin-top:8px;">
              <button type="button" class="btn-send" id="btnDoSaveBkCrm" data-bk-id="${esc(b.booking_id)}" style="min-height:38px;padding:7px;font-size:0.78rem;" ${st.busy ? "disabled" : ""}>${st.busy ? "同期中..." : "💾 カルテ保存＆同期"}</button>
              <button type="button" class="do-act-btn" id="btnDoCloseBkCrm" style="font-size:0.74rem;">閉じる</button>
            </div>
          </div>`;
      }

      return `${sepHtml}
        <div class="do-bk ${esc(b.status)}">
          <div class="do-bk-top">
            <span>📅 ${esc(shortMd(b.visit_date))} ${esc(b.slot_label)}</span>
            <span>${srcPill} <span style="font-size:0.74rem;">${stLabel}</span></span>
          </div>
          ${badgesHtml}
          <div class="do-bk-meta">
            <div><b>👤 ${esc(b.guest_name || "お名前未設定")} 様</b>（${b.party_size}名・${esc(seatTxt)}）</div>
            <div>🍽️ ${esc(b.course_name || "お席のみ")}${drinkPart}${esc(totalStr)}</div>
            ${bdayInline}
            ${b.memo ? `<div style="color:#FDE68A;">📝 予約メモ：${esc(b.memo)}</div>` : ""}
            ${sharedMemoHtml}
          </div>
          <div class="do-bk-acts">
            ${telClean ? `<a class="do-act-btn tel" href="tel:${esc(telClean)}">📞 ${esc(b.phone)}</a>` : ""}
            <button type="button" class="do-act-btn crm" data-do-open-crm="${esc(b.booking_id)}">📒 ${st.openBookingCrmId === b.booking_id ? "閉じる" : "カルテ"}</button>
            ${b.status !== "visited" && b.status !== "canceled"
              ? `<button type="button" class="do-act-btn visit" data-do-st="${esc(b.booking_id)}" data-st-val="visited">✅ 来店済</button>`
              : ""}
            ${b.status === "visited"
              ? `<button type="button" class="do-act-btn" data-do-exp-vis="${esc(b.booking_id)}">▲ 畳む</button>`
              : ""}
            ${b.status !== "canceled"
              ? `<button type="button" class="do-act-btn cancel" data-do-st="${esc(b.booking_id)}" data-st-val="canceled">❌ 取消</button>`
              : `<button type="button" class="do-act-btn" data-do-st="${esc(b.booking_id)}" data-st-val="confirmed">↩ 戻す</button>`}
          </div>
          ${drawerHtml}
        </div>`;
    }).join("");

    return toggleRow + cards;
  } 

  function buildBlocksHtml() {
    const days = (st.data && st.data.days) || [];
    const today = (st.data && st.data.today) || getTodayYmdFallback();
    if (!days.length) {
      return `<div style="font-size:0.82rem;color:#94A3B8;padding:12px;">カレンダー情報を読み込み中...</div>`;
    }

    const dayMap = {};
    days.forEach(function (d) { dayMap[d.date] = d; });
    if (!st.calSelectedDate || !dayMap[st.calSelectedDate]) {
      st.calSelectedDate = today;
    }

    const baseParts = today.split("-").map(Number);
    const endParts = days[days.length - 1].date.split("-").map(Number);
    const maxOffset = Math.max(0, (endParts[0] - baseParts[0]) * 12 + (endParts[1] - baseParts[1]));
    if (st.calMonthOffset > maxOffset) st.calMonthOffset = maxOffset;
    if (st.calMonthOffset < 0) st.calMonthOffset = 0;

    const viewDate = new Date(Date.UTC(baseParts[0], baseParts[1] - 1 + st.calMonthOffset, 1));
    const vy = viewDate.getUTCFullYear();
    const vm = viewDate.getUTCMonth() + 1;
    const firstWd = viewDate.getUTCDay();
    const daysInMonth = new Date(Date.UTC(vy, vm, 0)).getUTCDate();

    let cellsHtml = WD_JP.map(function (w, wi) {
      return `<div class="do-cal-wd ${wi === 0 ? "sun" : (wi === 6 ? "sat" : "")}">${w}</div>`;
    }).join("");
    for (let b = 0; b < firstWd; b++) cellsHtml += `<div class="do-cal-cell empty"></div>`;

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const ymd = `${vy}-${String(vm).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
      const info = dayMap[ymd];
      const wd = (firstWd + dayNum - 1) % 7;
      const isHol = Boolean(info && info.holiday);
      const dCls = (wd === 0 || isHol) ? "sun" : (wd === 6 ? "sat" : "");

      if (!info) {
        cellsHtml += `<div class="do-cal-cell off"><span class="do-cal-d ${dCls}">${dayNum}</span><span class="do-cal-rem" style="color:#475569;">−</span></div>`;
        continue;
      }

      const isSel = st.calSelectedDate === ymd;
      const slotsArr = info.slots || [];
      const totalGuests = slotsArr.reduce(function (s, x) { return s + Number(x.booked_guests || 0); }, 0);
      const openSlots = slotsArr.filter(function (x) { return !x.closed; });
      const anyCharter = slotsArr.some(function (x) { return x.has_charter; });

      let cls = "open";
      let remTxt = "〇";
      if (!openSlots.length) {
        cls = "closed";
        remTxt = "休";
      } else if (openSlots.every(function (x) { return x.is_full; })) {
        cls = anyCharter ? "charter" : "full";
        remTxt = anyCharter ? "👑貸切" : "満席";
      } else {
        const tblNums = openSlots.map(function (x) { return Number(x.rem_tables || 0); });
        const maxTbl = Math.max.apply(null, tblNums);
        const minTbl = Math.min.apply(null, tblNums);
        const maxCnt = Math.max.apply(null, openSlots.map(function (x) { return Number(x.rem_counter || 0); }));
        if (maxTbl > 0) {
          remTxt = (minTbl === maxTbl) ? `残卓${maxTbl}` : `残卓${minTbl}~${maxTbl}`;
        } else if (maxCnt > 0) {
          remTxt = `残カ${maxCnt}`;
        } else {
          remTxt = "満席";
        }
        if (anyCharter) cls = "charter";
        else if (info.special_open) cls = "special";
        else if (info.status === "few") cls = "few";
      }

      const subLine = totalGuests > 0
        ? `<span class="do-cal-g" style="${anyCharter ? "color:#E9D5FF;" : ""}">${anyCharter ? "👑" : "👥"}${totalGuests}</span>`
        : (info.special_open
          ? `<span class="do-cal-g" style="color:#FDE68A;">臨時</span>`
          : (info.dinner_only && openSlots.length ? `<span class="do-cal-g" style="color:#FDE68A;">夜のみ</span>` : ""));

      cellsHtml += `
        <button type="button" class="do-cal-cell ${cls}${isSel ? " sel" : ""}" data-do-cal-date="${ymd}">
          <span class="do-cal-d ${dCls}">${dayNum}</span>
          <span class="do-cal-rem">${esc(remTxt)}</span>
          ${subLine}
        </button>`;
    }

    // 選択日の詳細パネル（枠の開閉＋この日の予約＋電話入力ショートカット）
    const d = dayMap[st.calSelectedDate] || days[0];
    const wd = d.weekday;
    const lblCls = "do-day-lbl" + (wd === 0 || d.holiday ? " sun" : (wd === 6 ? " sat" : ""));
    const holTag = d.holiday ? `<span class="hol-badge">${esc(d.holiday)}</span>` : "";
    const spTag = d.special_open ? `<span class="do-pill phone">✨ 臨時営業</span>` : "";

    let allCls = "";
    let allLbl = "終日休にする";
    if (d.forced_open_all) {
      allCls = "special-open";
      allLbl = `✨ 臨時営業<br><span style="font-size:0.61rem;">押すと定休へ</span>`;
    } else if (d.blocked_all) {
      allCls = "stopped";
      allLbl = `⛔ 終日休中<br><span style="font-size:0.61rem;">押すと再開</span>`;
    } else if (d.day_closed) {
      allCls = "base-closed";
      allLbl = `${esc(d.closed_reason || "定休")}<br><span style="font-size:0.61rem;">押すと臨時営業</span>`;
    }

    const allBtn = `
      <button type="button" class="do-tbtn ${allCls}" data-do-blk="${esc(d.date)}" data-blk-slot="all">
        ${allLbl}
      </button>`;

    const slotBtns = (d.slots || []).map(function (sl) {
      const isStopped = Boolean(sl.blocked_by_owner);
      const isForced = Boolean(sl.forced_open && !sl.closed);
      const isCharter = Boolean(sl.has_charter);
      const cls = isCharter
        ? "charter"
        : (isForced ? "special-open" : (isStopped ? "stopped" : (sl.closed ? "base-closed" : "")));
      const shortName = String(sl.short || sl.label || "").slice(0, 10);
      let stTxt = "";
      if (isStopped) stTxt = "⛔ 受付停止";
      else if (sl.closed) stTxt = "休(開く)";
      else if (isCharter) stTxt = "👑 貸切";
      else if (sl.is_full) stTxt = "× 満席";
      else stTxt = `${isForced ? "✨" : ""}残 卓${sl.rem_tables}・カ${sl.rem_counter}`;
      return `
        <button type="button" class="do-tbtn ${cls}" data-do-blk="${esc(d.date)}" data-blk-slot="${esc(sl.id)}">
          ${esc(shortName)}<br><span style="font-size:0.62rem;">${stTxt}</span>
        </button>`;
    }).join("");

    const colCnt = Math.min(5, 1 + (d.slots || []).length);
    const dayBks = ((st.data && st.data.bookings) || []).filter(function (b) {
      return b.visit_date === d.date && b.status !== "canceled";
    });
    const dayGuestsSum = dayBks.reduce(function (s, b) { return s + Number(b.party_size || 0); }, 0);
    const dayBksHtml = dayBks.length
      ? dayBks.map(function (b) {
          const seatTxt = b.seat_type === "charter"
            ? "👑貸切"
            : (b.seat_type === "counter" ? `カ${b.counter_seats || b.party_size}` : `卓${b.table_units || 1}`);
          const coursePart = (b.course_id !== "seat_only" && b.course_name && !/お席のみ/.test(b.course_name))
            ? ` ／ 🍽️${b.course_name}`
            : "";
          return `<div class="do-crm-hist-item" style="padding:4px 0;"><b>${esc(b.slot_label)}</b> ／ 👤 ${esc(b.guest_name)} 様（${b.party_size}名・${esc(seatTxt)}）${esc(coursePart)}${b.memo ? ` ／ 📝${esc(b.memo)}` : ""}</div>`;
        }).join("")
      : `<div style="font-size:0.72rem;color:#94A3B8;padding:4px 0;">この日の予約はまだありません。</div>`;

    return `
      <div class="do-cal-nav">
        <button type="button" class="do-cal-btn" id="btnDoCalPrev" ${st.calMonthOffset <= 0 ? "disabled" : ""}>◀ 前月</button>
        <span class="do-cal-month">${vy}年${vm}月</span>
        <button type="button" class="do-cal-btn" id="btnDoCalNext" ${st.calMonthOffset >= maxOffset ? "disabled" : ""}>翌月 ▶</button>
      </div>
      <div class="do-cal-legend">💡 日付タップで下から枠の開閉（臨時休業／臨時営業）＆予約確認ができます。<b>残卓数</b>／<b>👥予約人数</b>／<b>👑貸切</b></div>
      <div class="do-cal-grid">${cellsHtml}</div>
      <div class="do-cal-detail">
        <div class="do-day-hdr">
          <span><span class="${lblCls}">${esc(shortMd(d.date))}</span> ${holTag} ${spTag}${dayGuestsSum > 0 ? ` <span class="guest-pill">👥 ${dayGuestsSum}名</span>` : ""}</span>
          <span style="display:inline-flex;gap:5px;">
            <button type="button" class="do-act-btn tel" id="btnDoCalToAdd" data-cal-add-date="${esc(d.date)}" style="padding:4px 9px;font-size:0.71rem;">📞 電話入力</button>
            <button type="button" class="do-act-btn" id="btnDoCalToCharter" data-cal-add-date="${esc(d.date)}" style="padding:4px 9px;font-size:0.71rem;border-color:#C084FC;background:rgba(126,34,206,0.34);color:#F3E8FF;">👑 貸切登録</button>
          </span>
        </div>
        <div class="do-toggles" style="grid-template-columns:repeat(${colCnt}, minmax(0, 1fr));margin-bottom:8px;">${allBtn}${slotBtns}</div>
        <div style="border-top:1px dashed rgba(148,163,184,0.28);padding-top:6px;">
          <div style="font-size:0.71rem;font-weight:800;color:#93C5FD;margin-bottom:2px;">📋 この日の予約（${dayBks.length}組）</div>
          ${dayBksHtml}
        </div>
      </div>`;
  }

  // 電話入力のリアルタイム検索候補＆接客ミニカード＋カルテ展開（IME変換を邪魔しないよう部分DOM更新）
  function updatePhoneSuggestDom() {
    const pickedBox = document.getElementById("doPhonePickedBox");
    const sugBox = document.getElementById("doPhoneSuggestBox");
    if (!pickedBox || !sugBox) return;

    const af = st.addForm;
    const refDate = af.visit_date || (st.data && st.data.today) || getTodayYmdFallback();
    const pickedCust = af.pickedCustomerKey && st.crm.customers[af.pickedCustomerKey]
      ? st.crm.customers[af.pickedCustomerKey]
      : null;

    if (pickedCust) {
      const stats = computeVisitStats(pickedCust, refDate, null);
      const nextCount = stats.total + 1;
      const yearNext = stats.yearCount + 1;
      const monthNext = stats.monthCount + 1;
      const prevLine = stats.prevDate
        ? `🕒 前回：${shortMd(stats.prevDate)}${stats.daysSince > 0 ? `（${stats.daysSince}日ぶり）` : ""}`
        : "🕒 過去来店履歴あり";
      const bh = evaluateBirthdayHint(pickedCust.birthday, refDate);
      const bdayLine = bh ? `<div style="color:${bh.level === "today" ? "#FDE68A" : "#F9A8D4"};font-weight:800;">${esc(bh.text)}</div>` : "";
      const memoLine = pickedCust.memo ? `<div style="color:#FEF3C7;">💛 共有メモ：${esc(pickedCust.memo)}</div>` : "";
      const lastMemoLine = stats.lastVisitMemo ? `<div style="color:#CBD5E1;">📝 前回予約メモ：${esc(stats.lastVisitMemo)}</div>` : "";

      let drawerHtml = "";
      if (st.phoneCrmOpen) {
        const histHtml = buildVisitHistoryHtml(stats, st.showAllHistPhone, "btnDoHistAllPhone");
        const mdOpts = buildMonthDayOptionsHtml(af.bday_m, af.bday_d);
        drawerHtml = `
          <div class="do-crm-drawer" style="margin-top:8px;">
            <div style="font-size:0.73rem;font-weight:800;color:#FDE68A;margin-bottom:4px;">📒 常連カルテ（全スタッフのスマホで暗号化共有）</div>
            ${histHtml}
            <label class="lbl" style="margin-top:4px;">💛 共有ひと言メモ（好み・アレルギー・席の希望など）</label>
            <input type="text" class="do-mini-in" id="doPhoneCrmMemo" maxlength="200" placeholder="例：泡盛お湯割り好み・窓際席希望" value="${esc(st.phoneCrmMemo)}" />
            <label class="lbl" style="margin-top:6px;">🎂 お誕生日（任意）</label>
            <div class="do-bday-row">
              <select class="do-mini-in" id="doPhoneCrmBm">${mdOpts.mOpts}</select>
              <select class="do-mini-in" id="doPhoneCrmBd">${mdOpts.dOpts}</select>
            </div>
            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:6px;margin-top:8px;">
              <button type="button" class="btn-send" id="btnDoSavePhoneCrm" style="min-height:38px;padding:7px;font-size:0.78rem;" ${st.busy ? "disabled" : ""}>${st.busy ? "同期中..." : "💾 カルテ保存＆同期"}</button>
              <button type="button" class="do-act-btn" id="btnDoClosePhoneCrm" style="font-size:0.74rem;">閉じる</button>
            </div>
          </div>`;
      }

      pickedBox.innerHTML = `
        <div class="do-picked-card">
          <div class="do-picked-top" id="doPickedHeader" style="cursor:pointer;">
            <span style="font-weight:900;color:#6EE7B7;">🌟 ${esc(pickedCust.name)} 様（今回で通算 ${nextCount}回目）</span>
            <span style="display:inline-flex;gap:5px;flex-shrink:0;">
              <button type="button" class="do-act-btn crm" id="btnDoTogglePhoneCrm" style="padding:2px 8px;font-size:0.69rem;">📒 ${st.phoneCrmOpen ? "閉じる" : "カルテ"}</button>
              <button type="button" class="do-act-btn" id="btnDoClearPicked" style="padding:2px 8px;font-size:0.69rem;">解除</button>
            </span>
          </div>
          <div id="doPickedSummary" style="cursor:pointer;">
            <div>📊 今年 ${yearNext}回目 ・ 今月 ${monthNext}回目 ／ ${esc(prevLine)}</div>
            ${bdayLine}
            ${memoLine}
            ${lastMemoLine}
          </div>
          ${drawerHtml}
        </div>`;
      sugBox.innerHTML = "";

      const togglePhoneCrm = function () {
        st.phoneCrmOpen = !st.phoneCrmOpen;
        if (st.phoneCrmOpen) {
          st.phoneCrmMemo = pickedCust.memo || "";
          st.showAllHistPhone = false;
        }
        updatePhoneSuggestDom();
      };

      const tglBtn = document.getElementById("btnDoTogglePhoneCrm");
      const hdrEl = document.getElementById("doPickedHeader");
      const sumEl = document.getElementById("doPickedSummary");
      if (tglBtn) tglBtn.onclick = function (e) { e.stopPropagation(); togglePhoneCrm(); };
      if (hdrEl) hdrEl.onclick = togglePhoneCrm;
      if (sumEl) sumEl.onclick = togglePhoneCrm;

      const clr = document.getElementById("btnDoClearPicked");
      if (clr) {
        clr.onclick = function (e) {
          e.stopPropagation();
          st.addForm.pickedCustomerKey = "";
          st.phoneCrmOpen = false;
          st.showAllHistPhone = false;
          updatePhoneSuggestDom();
        };
      }

      if (st.phoneCrmOpen) {
        const histAllBtn = document.getElementById("btnDoHistAllPhone");
        if (histAllBtn) {
          histAllBtn.onclick = function () {
            st.showAllHistPhone = !st.showAllHistPhone;
            updatePhoneSuggestDom();
          };
        }
        const mIn = document.getElementById("doPhoneCrmMemo");
        const bmIn = document.getElementById("doPhoneCrmBm");
        const bdIn = document.getElementById("doPhoneCrmBd");
        if (mIn) mIn.oninput = function () { st.phoneCrmMemo = mIn.value; };
        if (bmIn) {
          bmIn.onchange = function () {
            st.addForm.bday_m = bmIn.value;
            const formBm = document.getElementById("doAddBdayM");
            if (formBm) formBm.value = bmIn.value;
          };
        }
        if (bdIn) {
          bdIn.onchange = function () {
            st.addForm.bday_d = bdIn.value;
            const formBd = document.getElementById("doAddBdayD");
            if (formBd) formBd.value = bdIn.value;
          };
        }
        const closeBtn = document.getElementById("btnDoClosePhoneCrm");
        if (closeBtn) {
          closeBtn.onclick = function () {
            st.phoneCrmOpen = false;
            updatePhoneSuggestDom();
          };
        }
        const saveBtn = document.getElementById("btnDoSavePhoneCrm");
        if (saveBtn) {
          saveBtn.onclick = function () {
            if (st.busy) return;
            const key = pickedCust.key;
            const nowIso = new Date().toISOString();
            const bdayStr = formatBirthdayMd(st.addForm.bday_m, st.addForm.bday_d);
            const memoStr = String(st.phoneCrmMemo || "").trim().slice(0, 200);
            st.busy = true;
            updatePhoneSuggestDom();
            syncCrmWithCloud((st.data && st.data.bookings) || [], function (crmObj) {
              const cur = crmObj.customers[key] || normalizeCustomerRecord(pickedCust, key);
              cur.memo = memoStr;
              cur.memo_at = nowIso;
              cur.birthday = bdayStr;
              cur.bday_at = nowIso;
              cur.updated_at = nowIso;
              crmObj.customers[key] = cur;
            }).then(function () {
              st.busy = false;
              st.phoneCrmOpen = false;
              toast("✅ 常連カルテを保存し全端末へ同期しました", false);
              updatePhoneSuggestDom();
            });
          };
        }
      }
      return;
    }

    pickedBox.innerHTML = "";
    const q = String(af.phone || "").trim() || String(af.guest_name || "").trim();
    const hits = searchCrmCustomers(st.crm, q);
    if (!hits.length) {
      sugBox.innerHTML = "";
      return;
    }

    sugBox.innerHTML = `
      <div style="font-size:0.71rem;color:#38BDF8;font-weight:800;margin-bottom:4px;">🎯 常連様候補（タップで自動入力＆履歴表示）</div>
      <div class="do-suggest-list">
        ${hits.map(function (c, i) {
          const s = computeVisitStats(c, refDate, null);
          const cntTxt = s.total > 0 ? `通算${s.total}回` : "登録済";
          const memoPart = c.memo ? ` ／ 💛${c.memo.slice(0, 18)}` : "";
          return `
            <button type="button" class="do-suggest-btn" data-ps-idx="${i}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:0.84rem;font-weight:800;">
                <span>👤 ${esc(c.name || "お名前未登録")} 様</span>
                <span style="font-size:0.71rem;color:#FDE68A;">${esc(cntTxt)}</span>
              </div>
              <div style="font-size:0.71rem;color:#94A3B8;margin-top:2px;">
                ${c.phone ? `📞 ${esc(c.phone)}` : "電話未登録"}${c.birthday ? ` ／ 🎂 ${esc(c.birthday)}` : ""}${esc(memoPart)}
              </div>
            </button>`;
        }).join("")}
      </div>`;

    sugBox.querySelectorAll("[data-ps-idx]").forEach(function (btn) {
      btn.onclick = function () {
        const picked = hits[Number(btn.dataset.psIdx)];
        if (!picked) return;
        st.addForm.pickedCustomerKey = picked.key;
        st.addForm.guest_name = picked.name || "";
        st.addForm.phone = picked.phone || "";
        const bd = parseBirthdayMd(picked.birthday);
        st.addForm.bday_m = bd.m;
        st.addForm.bday_d = bd.d;
        st.phoneCrmOpen = false;
        st.showAllHistPhone = false;
        const an = document.getElementById("doAddName");
        const aph = document.getElementById("doAddPhone");
        const abm = document.getElementById("doAddBdayM");
        const abd = document.getElementById("doAddBdayD");
        if (an) an.value = st.addForm.guest_name;
        if (aph) aph.value = st.addForm.phone;
        if (abm) abm.value = st.addForm.bday_m;
        if (abd) abd.value = st.addForm.bday_d;
        updatePhoneSuggestDom();
      };
    });
  }

  function buildAddHtml() {
    const cfg = (st.data && st.data.config) || {};
    const slots = cfg.slots || [];
    const courses = cfg.courses || [];
    const drinks = cfg.drinks || [];
    const af = st.addForm;
    if (slots.length && !slots.some(function (s) { return s.id === af.slot_id; })) {
      af.slot_id = slots[0].id;
    }
    if (courses.length && !courses.some(function (c) { return c.id === af.course_id; })) {
      af.course_id = courses[0].id;
    }
    if (drinks.length && !drinks.some(function (dr) { return dr.id === af.drink_id; })) {
      af.drink_id = drinks[0].id;
    }
    const forceTable = af.party_size > Number((cfg.seats && cfg.seats.counter_max_party) || 2);
    if (forceTable && af.seat_pref === "counter") af.seat_pref = "table";
    const mdOpts = buildMonthDayOptionsHtml(af.bday_m, af.bday_d);

    const daysArr = (st.data && st.data.days) || [];
    const selDayObj = daysArr.find(function (x) { return x.date === af.visit_date; }) || null;

    return `
      <div class="guide-strip">📞 <b>お名前・電話番号（下4桁OK）</b>を入れると常連様を即検索！当日直前や貸切もそのまま登録できます（LINE通知は消費しません）。</div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin:9px 0 4px;">
        <label class="lbl" style="margin:0;">① お名前 または 電話番号で常連検索＆入力</label>
        <button type="button" class="do-act-btn" id="btnDoAddClear" style="padding:3px 9px;font-size:0.7rem;">✕ クリア</button>
      </div>
      <input type="text" class="txt-in" id="doAddName" maxlength="40" placeholder="お名前（必須・例：坂戸 / さかど）" value="${esc(af.guest_name)}" style="margin-bottom:6px;" />
      <input type="tel" class="txt-in" id="doAddPhone" maxlength="20" placeholder="電話番号（任意・下4桁でも検索OK）" value="${esc(af.phone)}" style="margin-bottom:6px;" />
      <div id="doPhonePickedBox"></div>
      <div id="doPhoneSuggestBox"></div>

      <label class="lbl">② 来店日</label>
      <input type="date" class="txt-in" id="doAddDate" value="${esc(af.visit_date)}" style="margin-bottom:9px;" />

      <label class="lbl">③ 時間帯（この日の残席）</label>
      <div style="display:grid;grid-template-columns:repeat(${Math.min(3, Math.max(1, slots.length))},1fr);gap:6px;margin-bottom:9px;">
        ${slots.map(function (sl) {
          const liveSl = selDayObj && selDayObj.slots
            ? selDayObj.slots.find(function (x) { return x.id === sl.id; })
            : null;
          let remSub = "";
          if (liveSl) {
            if (liveSl.has_charter) remSub = `<div style="font-size:0.63rem;color:#E9D5FF;margin-top:2px;">👑 貸切</div>`;
            else if (liveSl.blocked_by_owner) remSub = `<div style="font-size:0.63rem;color:#FECACA;margin-top:2px;">⛔ 停止中</div>`;
            else if (liveSl.closed) remSub = `<div style="font-size:0.63rem;color:#94A3B8;margin-top:2px;">休枠</div>`;
            else if (liveSl.is_full) remSub = `<div style="font-size:0.63rem;color:#FCA5A5;margin-top:2px;">× 満席</div>`;
            else remSub = `<div style="font-size:0.63rem;color:#A7F3D0;margin-top:2px;">残 卓${liveSl.rem_tables}・カ${liveSl.rem_counter}</div>`;
          }
          return `<button type="button" class="chip-btn ${af.slot_id === sl.id ? "on" : ""}" data-do-add-slot="${esc(sl.id)}" style="line-height:1.2;padding:7px 4px;"><div>${esc(sl.short || sl.label)}</div>${remSub}</button>`;
        }).join("")}
      </div>

      <div class="stepper-row">
        <div>
          <label class="lbl">④ 人数</label>
          <div class="stepper">
            <button type="button" class="step-b" id="doAddMinus">−</button>
            <span class="step-v">${af.party_size}名</span>
            <button type="button" class="step-b" id="doAddPlus">＋</button>
          </div>
        </div>
        <div>
          <label class="lbl">⑤ 席種</label>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px;">
            <button type="button" class="chip-btn ${af.seat_pref === "table" ? "on" : ""}" data-do-add-seat="table" style="padding:8px 2px;font-size:0.72rem;">テーブル</button>
            <button type="button" class="chip-btn ${af.seat_pref === "counter" ? "on" : ""}" data-do-add-seat="counter" ${forceTable ? "disabled" : ""} style="padding:8px 2px;font-size:0.72rem;">カウンター</button>
            <button type="button" class="chip-btn ${af.seat_pref === "charter" ? "on" : ""}" data-do-add-seat="charter" style="padding:8px 2px;font-size:0.72rem;">👑 貸切</button>
          </div>
        </div>
      </div>

      <label class="lbl">⑥ お料理・飲み放題</label>
      <select class="txt-in" id="doAddCourse" style="margin-bottom:6px;">
        ${courses.map(function (c) { return `<option value="${esc(c.id)}" ${c.id === af.course_id ? "selected" : ""}>${esc(c.label)}</option>`; }).join("")}
      </select>
      <select class="txt-in" id="doAddDrink" style="margin-bottom:9px;">
        ${drinks.map(function (dr) { return `<option value="${esc(dr.id)}" ${dr.id === af.drink_id ? "selected" : ""}>${esc(dr.label)}</option>`; }).join("")}
      </select>

      <label class="lbl">⑦ 🎂 お誕生日（任意・常連カルテへ自動保存）</label>
      <div class="do-bday-row" style="margin-bottom:8px;">
        <select class="txt-in" id="doAddBdayM">${mdOpts.mOpts}</select>
        <select class="txt-in" id="doAddBdayD">${mdOpts.dOpts}</select>
      </div>

      <label class="lbl">⑧ 予約メモ（任意）</label>
      <input type="text" class="txt-in" id="doAddMemo" maxlength="150" placeholder="例：18:15〜来店・お子様椅子希望" value="${esc(af.memo)}" style="margin-bottom:11px;" />

      <button type="button" class="btn-send" id="btnDoAddSubmit" ${st.busy ? "disabled" : ""}>${st.busy ? "登録中..." : "📌 電話・店頭予約を登録する"}</button>`;
  }

  function buildConfigPanelHtml() {
    const liveCfg = (st.data && st.data.config) || {};
    const draft = st.cfgDraft || cloneConfig(liveCfg);
    const aiEnabled = Boolean(st.data && st.data.ai_enabled);
    const enOn = Boolean(draft.store && draft.store.show_en_toggle);
    const summaryText = `卓${liveCfg.seats ? liveCfg.seats.table_max_units : 3} / カ${liveCfg.seats ? liveCfg.seats.counter_max_seats : 4}`;

    if (!st.cfgPanelOpen) {
      return `
        <div class="do-mini-box">
          <div class="do-mini-hdr">
            <span style="font-size:0.78rem;font-weight:800;color:#E2E8F0;">⚙️ 店舗設定（基本・休日・席・メニュー）<span style="font-size:0.68rem;color:#94A3B8;margin-left:5px;">${esc(summaryText)}</span></span>
            <button type="button" class="do-act-btn" id="btnDoCfgToggle" style="font-size:0.71rem;padding:4px 9px;">開く</button>
          </div>
        </div>`;
    }

    let innerHtml = "";

    if (st.cfgSubTab === "basic") {
      const s = draft.store;
      innerHtml = `
        <div class="do-mini-fld"><label>店名</label><input type="text" class="do-mini-in" id="cfgStoreName" maxlength="40" value="${esc(s.name)}"/></div>
        ${enOn ? `<div class="do-mini-fld"><label style="color:#7DD3FC;">🌐 店名（英語 / EN・手入力OK）</label><input type="text" class="do-en-in" id="cfgStoreNameEn" maxlength="60" placeholder="e.g. OKINAWA Cafe HALLE" value="${esc(s.name_en)}" style="margin:0;"/></div>` : ""}
        <div class="do-mini-fld"><label>住所・アクセス（控えメールに記載）</label><input type="text" class="do-mini-in" id="cfgStoreAddr" maxlength="120" value="${esc(s.address)}"/></div>
        <div class="do-mini-grid2">
          <div class="do-mini-fld"><label>電話番号</label><input type="tel" class="do-mini-in" id="cfgStoreTel" maxlength="32" value="${esc(s.tel)}"/></div>
          <div class="do-mini-fld"><label>公開メール</label><input type="email" class="do-mini-in" id="cfgStoreEmail" maxlength="120" value="${esc(s.email)}"/></div>
        </div>
        <div class="do-mini-fld"><label>予約通知先メール（空欄なら公開メール宛）</label><input type="email" class="do-mini-in" id="cfgStoreNotify" maxlength="120" value="${esc(s.notify_email)}"/></div>
        <div class="do-mini-grid2">
          <div class="do-mini-fld"><label>公式HP URL</label><input type="url" class="do-mini-in" id="cfgStoreHp" maxlength="240" placeholder="https://..." value="${esc(s.homepage_url)}"/></div>
          <div class="do-mini-fld"><label>公式LINE URL（入力でボタン表示）</label><input type="url" class="do-mini-in" id="cfgStoreLineUrl" maxlength="240" placeholder="https://lin.ee/..." value="${esc(s.line_official_url)}"/></div>
        </div>
        <div class="do-chk-grid">
          <label class="do-chk-lbl"><input type="checkbox" id="cfgShowTel" ${s.show_tel_public ? "checked" : ""}/> 電話ボタン表示</label>
          <label class="do-chk-lbl"><input type="checkbox" id="cfgShowEmail" ${s.show_email_public ? "checked" : ""}/> メールボタン表示</label>
          <label class="do-chk-lbl"><input type="checkbox" id="cfgShowEn" ${s.show_en_toggle ? "checked" : ""}/> 英語切替ボタン表示（インバウンド向け）</label>
        </div>
        ${enOn ? `<div style="margin-top:6px;font-size:0.69rem;color:#7DD3FC;">💡 「🍽️ メニュー」タブで時間帯・メニューの英語表記も編集（またはAI自動翻訳）できます。</div>` : ""}`;
    } else if (st.cfgSubTab === "hours") {
      const closedWds = draft.schedule.closed_weekdays || [];
      const dinWds = draft.schedule.dinner_only_weekdays || [];
      const dayOpts = [
        [0, "当日"], [1, "前日"], [2, "2日前"], [3, "3日前"], [5, "5日前"], [7, "7日前"]
      ];
      const hourOpts = [[24, "終日(23:59まで)"]];
      for (let h = 9; h <= 22; h++) hourOpts.push([h, `${h}:00まで`]);

      innerHtml = `
        <div class="do-chk-grid" style="margin-bottom:6px;">
          <label class="do-chk-lbl"><input type="checkbox" id="cfgEnabled" ${draft.enabled ? "checked" : ""}/> Web予約ON</label>
          <label class="do-chk-lbl"><input type="checkbox" id="cfgHolOpen" ${draft.schedule.holiday_open ? "checked" : ""}/> 祝日の定休日は営業</label>
          <label class="do-chk-lbl"><input type="checkbox" id="cfgHolSub" ${draft.schedule.holiday_substitute_closed ? "checked" : ""}/> 翌日振替休</label>
        </div>

        <div class="do-mini-sec">定休日の曜日（タップでON/OFF）</div>
        <div class="do-wd-row">
          ${WD_JP.map(function (w, i) {
            return `<button type="button" class="do-wd-btn ${closedWds.indexOf(i) >= 0 ? "closed-on" : ""}" data-cfg-closed-wd="${i}">${w}</button>`;
          }).join("")}
        </div>

        <div class="do-mini-sec">夜のみ営業の曜日（昼枠を自動クローズ）</div>
        <div class="do-wd-row">
          ${WD_JP.map(function (w, i) {
            return `<button type="button" class="do-wd-btn ${dinWds.indexOf(i) >= 0 ? "din-on" : ""}" data-cfg-din-wd="${i}">${w}</button>`;
          }).join("")}
        </div>

        <div class="do-mini-sec">🪑 席数・受付ルール（お客様画面の注意事項へ自動反映）</div>
        <div class="do-num-grid">
          <div class="do-num-item"><label>テーブル卓数</label><input type="number" class="do-mini-in" id="cfgTblUnits" min="1" max="30" value="${draft.seats.table_max_units}"/></div>
          <div class="do-num-item"><label>カウンター席数</label><input type="number" class="do-mini-in" id="cfgCntSeats" min="0" max="30" value="${draft.seats.counter_max_seats}"/></div>
          <div class="do-num-item"><label>1卓の定員</label><input type="number" class="do-mini-in" id="cfgTblCap" min="2" max="12" value="${draft.seats.table_unit_capacity}"/></div>
        </div>
        <div class="do-num-grid" style="margin-top:6px;">
          <div class="do-num-item"><label>Web最大人数</label><input type="number" class="do-mini-in" id="cfgMaxParty" min="1" max="30" value="${draft.seats.web_max_party}"/></div>
          <div class="do-num-item"><label>カウンター上限</label><input type="number" class="do-mini-in" id="cfgCntParty" min="1" max="6" value="${draft.seats.counter_max_party}"/></div>
          <div class="do-num-item"><label>何日先まで開放</label><input type="number" class="do-mini-in" id="cfgMaxDays" min="7" max="90" value="${draft.max_days_ahead}"/></div>
        </div>
        <div class="do-num-grid2">
          <div class="do-num-item">
            <label>Web締切日</label>
            <select class="do-mini-in" id="cfgMinDays">
              ${dayOpts.map(function (o) { return `<option value="${o[0]}" ${Number(draft.min_days_before) === o[0] ? "selected" : ""}>${o[1]}</option>`; }).join("")}
            </select>
          </div>
          <div class="do-num-item">
            <label>締切時刻（当日〇〇時まで可）</label>
            <select class="do-mini-in" id="cfgCutoffHour">
              ${hourOpts.map(function (o) { return `<option value="${o[0]}" ${Number(draft.cutoff_hour) === o[0] ? "selected" : ""}>${o[1]}</option>`; }).join("")}
            </select>
          </div>
        </div>
        <div class="do-mini-fld" style="margin-top:6px;">
          <label>📅 オーナー側カレンダーの表示期間（貸切・電話予約用）</label>
          <select class="do-mini-in" id="cfgOwnerDays">
            ${[[90, "3ヶ月先まで（90日）"], [180, "半年先まで（180日・推奨）"], [365, "1年先まで（365日）"]].map(function (o) {
              return `<option value="${o[0]}" ${Number(draft.owner_days_ahead) === o[0] ? "selected" : ""}>${o[1]}</option>`;
            }).join("")}
          </select>
        </div>`;
    } else {
      const enBarHtml = enOn
        ? `<div class="do-en-bar">
             <span>🌐 英語表記（手入力・コピペOK${aiEnabled ? "／空欄はAI自動補完可" : "／「💬ひと言投稿」のAI設定ONで自動翻訳も可"}）</span>
             ${aiEnabled ? `<button type="button" class="do-en-tr-btn" id="btnDoAutoTrEn" ${st.busy ? "disabled" : ""}>${st.busy ? "翻訳中..." : "✨ 空欄をAI自動翻訳"}</button>` : ""}
           </div>`
        : "";

      const slotRows = draft.slots.map(function (sl, idx) {
        const isLunch = sl.period === "lunch";
        return `
          <div class="do-slot-row">
            <input type="text" class="do-mini-in" data-cfg-sl-lbl="${idx}" maxlength="30" placeholder="例：昼 12:00〜14:00" value="${esc(sl.label)}" />
            <button type="button" class="do-p-btn ${isLunch ? "both" : ""}" data-cfg-sl-per="${idx}">${isLunch ? "昼枠" : "夜枠"}</button>
            <button type="button" class="do-x-btn" data-cfg-sl-del="${idx}" ${draft.slots.length <= 1 ? "disabled" : ""}>×</button>
          </div>
          ${enOn ? `<input type="text" class="do-en-in" data-cfg-sl-en="${idx}" maxlength="48" placeholder="EN: e.g. Lunch 12:00-14:00" value="${esc(sl.label_en)}" />` : ""}`;
      }).join("");

      const menuRows = function (kind, arr, phEn) {
        return arr.map(function (it, idx) {
          const isBoth = (it.periods || []).indexOf("lunch") >= 0;
          return `
            <div class="do-menu-row">
              <input type="text" class="do-mini-in" data-cfg-m-lbl="${kind}:${idx}" maxlength="40" placeholder="メニュー名" value="${esc(it.label)}" />
              <input type="number" class="do-mini-in" data-cfg-m-prc="${kind}:${idx}" min="0" max="100000" step="100" value="${Number(it.price || 0)}" />
              <button type="button" class="do-p-btn ${isBoth ? "both" : ""}" data-cfg-m-per="${kind}:${idx}">${isBoth ? "昼・夜" : "夜のみ"}</button>
              <button type="button" class="do-x-btn" data-cfg-m-del="${kind}:${idx}" ${arr.length <= 1 ? "disabled" : ""}>×</button>
            </div>
            ${enOn ? `<input type="text" class="do-en-in" data-cfg-m-en="${kind}:${idx}" maxlength="60" placeholder="${esc(phEn)}" value="${esc(it.label_en)}" />` : ""}`;
        }).join("");
      };

      innerHtml = `
        ${enBarHtml}
        <div class="do-mini-sec" style="display:flex;justify-content:space-between;align-items:center;">
          <span>🕒 予約時間帯（最大4枠）</span>
          ${draft.slots.length < 4 ? `<button type="button" class="do-add-mini" id="btnCfgAddSlot">＋ 枠追加</button>` : ""}
        </div>
        ${slotRows}

        <div class="do-mini-sec" style="display:flex;justify-content:space-between;align-items:center;">
          <span>🍽️ お料理コース（名称 / 円 / 対象）</span>
          ${draft.courses.length < 8 ? `<button type="button" class="do-add-mini" data-cfg-m-add="courses">＋ 追加</button>` : ""}
        </div>
        ${menuRows("courses", draft.courses, "EN: e.g. Seat Only / Okinawan Course ¥3,500")}

        <div class="do-mini-sec" style="display:flex;justify-content:space-between;align-items:center;">
          <span>🍻 飲み放題（名称 / 円 / 対象）</span>
          ${draft.drinks.length < 8 ? `<button type="button" class="do-add-mini" data-cfg-m-add="drinks">＋ 追加</button>` : ""}
        </div>
        ${menuRows("drinks", draft.drinks, "EN: e.g. No All-You-Can-Drink / 2h Drinks ¥2,000")}

        <div class="do-mini-sec">📝 追加の特記事項（任意・締切や席ルールは自動生成）</div>
        <textarea class="do-mini-in" id="cfgNotice" rows="2" maxlength="300" placeholder="例：・貸切（16名様〜）もお気軽にご相談ください。" style="resize:vertical;">${esc(draft.notice_text)}</textarea>
        ${enOn ? `<textarea class="do-en-in" id="cfgNoticeEn" rows="2" maxlength="400" placeholder="EN: e.g. • Private buyouts (16+ guests) available on request." style="resize:vertical;margin-top:4px;">${esc(draft.notice_text_en)}</textarea>` : ""}`;
    }

    return `
      <div class="do-mini-box" style="border-color:rgba(217,90,50,0.55);">
        <div class="do-mini-hdr">
          <span style="font-size:0.8rem;font-weight:800;color:#FDBA74;">⚙️ 店舗設定</span>
          <button type="button" class="do-act-btn" id="btnDoCfgToggle" style="font-size:0.71rem;padding:4px 9px;">閉じる</button>
        </div>
        <div class="do-cfg-tabs">
          <button type="button" class="do-cfg-tab ${st.cfgSubTab === "basic" ? "on" : ""}" data-cfg-sub="basic">🏪 基本</button>
          <button type="button" class="do-cfg-tab ${st.cfgSubTab === "hours" ? "on" : ""}" data-cfg-sub="hours">📅 営業・席</button>
          <button type="button" class="do-cfg-tab ${st.cfgSubTab === "menu" ? "on" : ""}" data-cfg-sub="menu">🍽️ メニュー</button>
        </div>
        ${innerHtml}
        <div class="do-cfg-acts">
          <button type="button" class="btn-send" id="btnDoSaveCfg" style="min-height:40px;padding:8px;font-size:0.82rem;" ${st.busy ? "disabled" : ""}>${st.busy ? "保存中..." : "💾 設定を保存する"}</button>
          <button type="button" class="do-act-btn" id="btnDoResetCfg" style="font-size:0.72rem;" ${st.busy ? "disabled" : ""}>↩ 初期値へ戻す</button>
        </div>
      </div>`;
  }

  function buildLineConfigHtml() {
    const isOn = Boolean(st.data && st.data.line_configured);
    return `
      <div class="do-mini-box line">
        <div class="do-mini-hdr">
          <span style="font-size:0.78rem;font-weight:800;color:${isOn ? "#6EE7B7" : "#FDE68A"};">
            💬 LINE予約通知：${isOn ? "ON（稼働中）" : "未設定（現在Gmail通知のみ）"}
          </span>
          <button type="button" class="do-act-btn" id="btnDoLineToggle" style="font-size:0.71rem;padding:4px 9px;">
            ${st.linePanelOpen ? "閉じる" : "設定"}
          </button>
        </div>
        ${st.linePanelOpen ? `
          <div style="margin-top:8px;font-size:0.72rem;color:#CBD5E1;line-height:1.45;">
            LINE公式アカウント（Messaging API）の長期アクセストークンと、通知先オーナーのユーザーID（Uから始まるID）を保存すると即座にLINE通知が有効になります（空欄保存で解除）。
          </div>
          <label class="lbl" style="margin-top:7px;">チャネルアクセストークン（長期）</label>
          <input type="password" class="do-mini-in" id="doLineToken" placeholder="LINE Developersで発行したトークン" />
          <label class="lbl" style="margin-top:6px;">通知先ユーザーID</label>
          <input type="text" class="do-mini-in" id="doLineUid" placeholder="Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" />
          <button type="button" class="btn-send" id="btnDoSaveLine" style="margin-top:9px;min-height:40px;padding:8px;font-size:0.82rem;">💾 LINE通知設定を保存</button>
        ` : ""}
      </div>`;
  }

  function buildCrmPanelHtml() {
    const totalCust = Object.keys((st.crm && st.crm.customers) || {}).length;
    const syncLbl = st.crmSyncing ? "同期中..." : (st.crmSynced ? "暗号化同期済" : "ローカル読込済");
    if (!st.crmPanelOpen) {
      return `
        <div class="do-mini-box crm">
          <div class="do-mini-hdr">
            <span style="font-size:0.78rem;font-weight:800;color:#FDE68A;">
              📒 常連カルテ（${totalCust}名・${esc(syncLbl)}）
            </span>
            <button type="button" class="do-act-btn" id="btnDoCrmPanelToggle" style="font-size:0.71rem;padding:4px 9px;">管理</button>
          </div>
        </div>`;
    }

    const today = (st.data && st.data.today) || getTodayYmdFallback();
    const list = st.crmSearchQuery.trim()
      ? searchCrmCustomers(st.crm, st.crmSearchQuery)
      : Object.keys(st.crm.customers)
          .map(function (k) { return st.crm.customers[k]; })
          .sort(function (a, b) { return String(b.updated_at || "").localeCompare(String(a.updated_at || "")); })
          .slice(0, 8);

    const rowsHtml = list.length
      ? list.map(function (c) {
          const s = computeVisitStats(c, today, null);
          return `
            <div class="do-crm-hist-item" style="padding:5px 0;">
              <div style="display:flex;justify-content:space-between;gap:6px;font-weight:800;color:#F8FAFC;">
                <span>👤 ${esc(c.name || "未登録")} 様 ${c.birthday ? `<span style="color:#F9A8D4;font-weight:700;">🎂${esc(c.birthday)}</span>` : ""}</span>
                <span style="color:#FDE68A;">通算${s.total}回</span>
              </div>
              <div style="font-size:0.69rem;color:#94A3B8;">
                ${c.phone ? `📞 ${esc(c.phone)}` : "電話なし"}${s.prevDate ? ` ／ 最終:${shortMd(s.prevDate)}` : ""}
              </div>
              ${c.memo ? `<div style="font-size:0.7rem;color:#FEF3C7;">💛 ${esc(c.memo)}</div>` : ""}
            </div>`;
        }).join("")
      : `<div style="font-size:0.73rem;color:#94A3B8;padding:6px 0;">該当する常連様はいません。</div>`;

    return `
      <div class="do-mini-box crm">
        <div class="do-mini-hdr">
          <span style="font-size:0.79rem;font-weight:800;color:#FDE68A;">📒 常連カルテ（${totalCust}名・全端末で暗号化自動同期）</span>
          <button type="button" class="do-act-btn" id="btnDoCrmPanelToggle" style="font-size:0.71rem;padding:4px 9px;">閉じる</button>
        </div>
        <div style="font-size:0.7rem;color:#CBD5E1;line-height:1.45;margin:6px 0 8px;">
          🔒 端末内でAES-256-GCM暗号化してから同期するため、サーバー側では中身を読めません。最終来店から<b>3年</b>経過した記録は自動整理されます。
        </div>
        <input type="text" class="do-mini-in" id="doCrmPanelSearch" placeholder="🔍 名前・電話番号（下4桁OK）で絞り込み" value="${esc(st.crmSearchQuery)}" style="margin-bottom:6px;" />
        <div id="doCrmPanelList">${rowsHtml}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:9px;">
          <button type="button" class="do-act-btn" id="btnDoCrmExport" style="font-size:0.72rem;">📥 バックアップ保存</button>
          <button type="button" class="do-act-btn" id="btnDoCrmImport" style="font-size:0.72rem;">📤 バックアップ復元</button>
        </div>
        <input type="file" id="doCrmImportFile" accept="application/json,.json" style="display:none;" />
        <button type="button" class="do-act-btn cancel" id="btnDoCrmClear" style="width:100%;margin-top:6px;font-size:0.72rem;">🗑️ 常連カルテを全消去（クラウド＋端末）</button>
      </div>`;
  }

  function bindConfigEvents(slot) {
    const toggleBtn = document.getElementById("btnDoCfgToggle");
    if (toggleBtn) {
      toggleBtn.onclick = function () {
        st.cfgPanelOpen = !st.cfgPanelOpen;
        if (st.cfgPanelOpen && st.data && st.data.config) {
          st.cfgDraft = cloneConfig(st.data.config);
        }
        draw();
      };
    }
    if (!st.cfgPanelOpen || !st.cfgDraft) return;
    const d = st.cfgDraft;

    slot.querySelectorAll("[data-cfg-sub]").forEach(function (btn) {
      btn.onclick = function () { st.cfgSubTab = btn.dataset.cfgSub; draw(); };
    });

    const bindVal = function (id, fn) {
      const el = document.getElementById(id);
      if (el) el.oninput = function () { fn(el.value); };
    };
    const bindChk = function (id, fn) {
      const el = document.getElementById(id);
      if (el) el.onchange = function () { fn(el.checked); };
    };
    const bindNum = function (id, fn) {
      const el = document.getElementById(id);
      if (el) el.oninput = function () { fn(Number(el.value || 0)); };
    };
    const bindSelNum = function (id, fn) {
      const el = document.getElementById(id);
      if (el) el.onchange = function () { fn(Number(el.value)); };
    };

    bindVal("cfgStoreName", function (v) { d.store.name = v; });
    bindVal("cfgStoreNameEn", function (v) { d.store.name_en = v; });
    bindVal("cfgStoreAddr", function (v) { d.store.address = v; });
    bindVal("cfgStoreTel", function (v) { d.store.tel = v; });
    bindVal("cfgStoreEmail", function (v) { d.store.email = v; });
    bindVal("cfgStoreNotify", function (v) { d.store.notify_email = v; });
    bindVal("cfgStoreHp", function (v) { d.store.homepage_url = v; });
    bindVal("cfgStoreLineUrl", function (v) { d.store.line_official_url = v; });
    bindChk("cfgShowTel", function (v) { d.store.show_tel_public = v; });
    bindChk("cfgShowEmail", function (v) { d.store.show_email_public = v; });
    bindChk("cfgShowEn", function (v) { d.store.show_en_toggle = v; draw(); });

    bindChk("cfgEnabled", function (v) { d.enabled = v; });
    bindChk("cfgHolOpen", function (v) { d.schedule.holiday_open = v; });
    bindChk("cfgHolSub", function (v) { d.schedule.holiday_substitute_closed = v; });

    slot.querySelectorAll("[data-cfg-closed-wd]").forEach(function (btn) {
      btn.onclick = function () {
        const w = Number(btn.dataset.cfgClosedWd);
        const idx = d.schedule.closed_weekdays.indexOf(w);
        if (idx >= 0) d.schedule.closed_weekdays.splice(idx, 1);
        else d.schedule.closed_weekdays.push(w);
        draw();
      };
    });
    slot.querySelectorAll("[data-cfg-din-wd]").forEach(function (btn) {
      btn.onclick = function () {
        const w = Number(btn.dataset.cfgDinWd);
        const idx = d.schedule.dinner_only_weekdays.indexOf(w);
        if (idx >= 0) d.schedule.dinner_only_weekdays.splice(idx, 1);
        else d.schedule.dinner_only_weekdays.push(w);
        draw();
      };
    });

    bindNum("cfgTblUnits", function (v) { d.seats.table_max_units = v; });
    bindNum("cfgCntSeats", function (v) { d.seats.counter_max_seats = v; });
    bindNum("cfgTblCap", function (v) { d.seats.table_unit_capacity = v; });
    bindNum("cfgMaxParty", function (v) { d.seats.web_max_party = v; });
    bindNum("cfgCntParty", function (v) { d.seats.counter_max_party = v; });
    bindNum("cfgMaxDays", function (v) { d.max_days_ahead = v; });
    bindSelNum("cfgMinDays", function (v) { d.min_days_before = v; });
    bindSelNum("cfgCutoffHour", function (v) { d.cutoff_hour = v; });
    bindSelNum("cfgOwnerDays", function (v) { d.owner_days_ahead = v; });

    slot.querySelectorAll("[data-cfg-sl-lbl]").forEach(function (el) {
      el.oninput = function () {
        const sl = d.slots[Number(el.dataset.cfgSlLbl)];
        if (sl) { sl.label = el.value; sl.short = el.value.split("〜")[0].slice(0, 12); }
      };
    });
    slot.querySelectorAll("[data-cfg-sl-en]").forEach(function (el) {
      el.oninput = function () {
        const sl = d.slots[Number(el.dataset.cfgSlEn)];
        if (sl) sl.label_en = el.value;
      };
    });
    slot.querySelectorAll("[data-cfg-sl-per]").forEach(function (btn) {
      btn.onclick = function () {
        const sl = d.slots[Number(btn.dataset.cfgSlPer)];
        if (sl) { sl.period = sl.period === "lunch" ? "dinner" : "lunch"; draw(); }
      };
    });
    slot.querySelectorAll("[data-cfg-sl-del]").forEach(function (btn) {
      btn.onclick = function () {
        if (d.slots.length > 1) { d.slots.splice(Number(btn.dataset.cfgSlDel), 1); draw(); }
      };
    });
    const addSlBtn = document.getElementById("btnCfgAddSlot");
    if (addSlBtn) {
      addSlBtn.onclick = function () {
        if (d.slots.length < 4) {
          d.slots.push({ id: "slot_" + Date.now().toString(36).slice(-4), label: "", label_en: "", short: "", period: "dinner" });
          draw();
        }
      };
    }

    slot.querySelectorAll("[data-cfg-m-lbl]").forEach(function (el) {
      el.oninput = function () {
        const [k, i] = el.dataset.cfgMLbl.split(":");
        if (d[k] && d[k][Number(i)]) d[k][Number(i)].label = el.value;
      };
    });
    slot.querySelectorAll("[data-cfg-m-en]").forEach(function (el) {
      el.oninput = function () {
        const [k, i] = el.dataset.cfgMEn.split(":");
        if (d[k] && d[k][Number(i)]) d[k][Number(i)].label_en = el.value;
      };
    });
    slot.querySelectorAll("[data-cfg-m-prc]").forEach(function (el) {
      el.oninput = function () {
        const [k, i] = el.dataset.cfgMPrc.split(":");
        if (d[k] && d[k][Number(i)]) d[k][Number(i)].price = Math.max(0, Number(el.value || 0));
      };
    });
    slot.querySelectorAll("[data-cfg-m-per]").forEach(function (btn) {
      btn.onclick = function () {
        const [k, i] = btn.dataset.cfgMPer.split(":");
        const item = d[k] && d[k][Number(i)];
        if (!item) return;
        const hasLunch = (item.periods || []).indexOf("lunch") >= 0;
        item.periods = hasLunch ? ["dinner"] : ["lunch", "dinner"];
        draw();
      };
    });
    slot.querySelectorAll("[data-cfg-m-del]").forEach(function (btn) {
      btn.onclick = function () {
        const [k, i] = btn.dataset.cfgMDel.split(":");
        if (d[k] && d[k].length > 1) { d[k].splice(Number(i), 1); draw(); }
      };
    });
    slot.querySelectorAll("[data-cfg-m-add]").forEach(function (btn) {
      btn.onclick = function () {
        const k = btn.dataset.cfgMAdd;
        if (d[k] && d[k].length < 8) {
          d[k].push({ id: (k === "courses" ? "food_" : "drink_") + Date.now().toString(36).slice(-4), label: "", label_en: "", price: 0, periods: ["dinner"] });
          draw();
        }
      };
    });

    bindVal("cfgNotice", function (v) { d.notice_text = v; });
    bindVal("cfgNoticeEn", function (v) { d.notice_text_en = v; });

    const trBtn = document.getElementById("btnDoAutoTrEn");
    if (trBtn) {
      trBtn.onclick = function () {
        if (st.busy) return;
        st.busy = true;
        draw();
        callApi({ action: "owner_translate_config", config: d })
          .then(function (res) {
            st.busy = false;
            if (res && res.ok && res.translated) {
              const t = res.translated;
              if (t.store && t.store.name_en && !String(d.store.name_en || "").trim()) {
                d.store.name_en = t.store.name_en;
              }
              const mergeList = function (origArr, trArr) {
                if (!Array.isArray(origArr) || !Array.isArray(trArr)) return;
                const byId = {};
                trArr.forEach(function (item) { if (item && item.id) byId[item.id] = item; });
                origArr.forEach(function (item, idx) {
                  if (!item || String(item.label_en || "").trim()) return;
                  const hit = (item.id && byId[item.id]) || trArr[idx];
                  if (hit && hit.label_en) item.label_en = hit.label_en;
                });
              };
              mergeList(d.slots, t.slots);
              mergeList(d.courses, t.courses);
              mergeList(d.drinks, t.drinks);
              if (t.notice_text_en && !String(d.notice_text_en || "").trim()) {
                d.notice_text_en = t.notice_text_en;
              }
              const cnt = Number(res.translated_count || 0);
              toast(
                cnt > 0
                  ? `✨ ${cnt}件をAI自動翻訳しました（確認・微調整して保存してください）`
                  : "ℹ️ 未入力の英語欄はありませんでした",
                false
              );
            } else {
              toast((res && res.error) || "AI自動翻訳に失敗しました", true);
            }
            draw();
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); draw(); });
      };
    }

    const saveBtn = document.getElementById("btnDoSaveCfg");
    if (saveBtn) {
      saveBtn.onclick = function () {
        if (st.busy) return;
        st.busy = true;
        draw();
        callApi({ action: "owner_save_config", config: d })
          .then(function (res) {
            st.busy = false;
            if (res && res.ok) {
              const trCnt = Number(res.auto_translated_count || 0);
              const msg = trCnt > 0
                ? `✅ 店舗設定を保存しました（未入力の英語${trCnt}件もAI補完）`
                : "✅ 店舗設定を保存しました（お客様画面へ即反映）";
              toast(msg, false);
              st.cfgPanelOpen = false;
              loadData(true);
            } else {
              toast((res && res.error) || "保存に失敗しました", true);
              draw();
            }
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); draw(); });
      };
    }

    const resetBtn = document.getElementById("btnDoResetCfg");
    if (resetBtn) {
      resetBtn.onclick = function () {
        if (st.busy) return;
        if (!window.confirm("基本情報・席数・休日・メニューを初期設定へ戻しますか？")) return;
        st.busy = true;
        draw();
        callApi({ action: "owner_save_config", reset: true })
          .then(function (res) {
            st.busy = false;
            if (res && res.ok) {
              toast("↩ 初期設定へ戻しました", false);
              st.cfgPanelOpen = false;
              loadData(true);
            } else {
              toast((res && res.error) || "リセットに失敗しました", true);
              draw();
            }
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); draw(); });
      };
    }
  }

  function bindCrmPanelEvents() {
    const tgl = document.getElementById("btnDoCrmPanelToggle");
    if (tgl) {
      tgl.onclick = function () {
        st.crmPanelOpen = !st.crmPanelOpen;
        draw();
      };
    }
    if (!st.crmPanelOpen) return;

    const sIn = document.getElementById("doCrmPanelSearch");
    if (sIn) {
      sIn.oninput = function () {
        st.crmSearchQuery = sIn.value;
        const listEl = document.getElementById("doCrmPanelList");
        if (!listEl) return;
        const today = (st.data && st.data.today) || getTodayYmdFallback();
        const hits = st.crmSearchQuery.trim()
          ? searchCrmCustomers(st.crm, st.crmSearchQuery)
          : Object.keys(st.crm.customers)
              .map(function (k) { return st.crm.customers[k]; })
              .sort(function (a, b) { return String(b.updated_at || "").localeCompare(String(a.updated_at || "")); })
              .slice(0, 8);
        listEl.innerHTML = hits.length
          ? hits.map(function (c) {
              const s = computeVisitStats(c, today, null);
              return `
                <div class="do-crm-hist-item" style="padding:5px 0;">
                  <div style="display:flex;justify-content:space-between;gap:6px;font-weight:800;color:#F8FAFC;">
                    <span>👤 ${esc(c.name || "未登録")} 様 ${c.birthday ? `<span style="color:#F9A8D4;font-weight:700;">🎂${esc(c.birthday)}</span>` : ""}</span>
                    <span style="color:#FDE68A;">通算${s.total}回</span>
                  </div>
                  <div style="font-size:0.69rem;color:#94A3B8;">
                    ${c.phone ? `📞 ${esc(c.phone)}` : "電話なし"}${s.prevDate ? ` ／ 最終:${shortMd(s.prevDate)}` : ""}
                  </div>
                  ${c.memo ? `<div style="font-size:0.7rem;color:#FEF3C7;">💛 ${esc(c.memo)}</div>` : ""}
                </div>`;
            }).join("")
          : `<div style="font-size:0.73rem;color:#94A3B8;padding:6px 0;">該当する常連様はいません。</div>`;
      };
    }

    const expBtn = document.getElementById("btnDoCrmExport");
    if (expBtn) {
      expBtn.onclick = function () {
        const blob = new Blob([JSON.stringify(st.crm, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `biyori_crm_${st.slug}_${getTodayYmdFallback()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        toast("📥 常連カルテをバックアップ保存しました", false);
      };
    }

    const impBtn = document.getElementById("btnDoCrmImport");
    const impFile = document.getElementById("doCrmImportFile");
    if (impBtn && impFile) {
      impBtn.onclick = function () { impFile.click(); };
      impFile.onchange = function () {
        const f = impFile.files && impFile.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = function () {
          try {
            const parsed = JSON.parse(String(reader.result || ""));
            if (!parsed || !parsed.customers || typeof parsed.customers !== "object") {
              toast("バックアップファイルの形式が正しくありません", true);
              return;
            }
            st.busy = true;
            draw();
            st.crm = mergeCrmStores(st.crm, parsed);
            syncCrmWithCloud((st.data && st.data.bookings) || []).then(function () {
              st.busy = false;
              toast("✅ 常連カルテを復元し全端末へ同期しました", false);
              draw();
            });
          } catch (_) {
            toast("JSONの読み込みに失敗しました", true);
          }
        };
        reader.readAsText(f);
      };
    }

    const clrBtn = document.getElementById("btnDoCrmClear");
    if (clrBtn) {
      clrBtn.onclick = function () {
        if (st.busy) return;
        if (!window.confirm("常連カルテ（クラウドの暗号化データ＋この端末の履歴）をすべて消去しますか？\n※予約一覧自体は消えません。")) return;
        st.busy = true;
        draw();
        callApi({ action: "owner_crm_clear" })
          .then(function () {
            st.busy = false;
            st.crm = emptyCrm();
            saveLocalCrm(st.slug, st.crm);
            toast("🗑️ 常連カルテをすべて消去しました", false);
            draw();
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); draw(); });
      };
    }
  }

  function draw() {
    const slot = document.getElementById("diningOwnerSlot");
    if (!slot) return;

    if (st.loading && !st.data) {
      slot.innerHTML = `<div class="card" style="text-align:center;padding:20px;color:#94A3B8;">予約・席情報を読み込み中...</div>`;
      return;
    }

    const bodyHtml = st.subTab === "blocks"
      ? buildBlocksHtml()
      : (st.subTab === "add" ? buildAddHtml() : buildListHtml());

    slot.innerHTML = `
      <div class="card">
        <div class="do-subtabs">
          <button type="button" class="do-stab ${st.subTab === "list" ? "on" : ""}" data-do-tab="list">📋 予約一覧</button>
          <button type="button" class="do-stab ${st.subTab === "blocks" ? "on" : ""}" data-do-tab="blocks">📅 カレンダー</button>
          <button type="button" class="do-stab ${st.subTab === "add" ? "on" : ""}" data-do-tab="add">📞 電話入力</button>
        </div>
        ${bodyHtml}
      </div>
      ${buildConfigPanelHtml()}
      ${buildLineConfigHtml()}
      ${buildCrmPanelHtml()}`;

    slot.querySelectorAll("[data-do-tab]").forEach(function (btn) {
      btn.onclick = function () { st.subTab = btn.dataset.doTab; draw(); };
    });

    const scBtn = document.getElementById("btnDoShowCanceled");
    if (scBtn) scBtn.onclick = function () { st.showCanceled = !st.showCanceled; draw(); };

    slot.querySelectorAll("[data-do-exp-vis]").forEach(function (btn) {
      btn.onclick = function () {
        const bid = btn.dataset.doExpVis;
        if (st.expandedVisitedIds[bid]) delete st.expandedVisitedIds[bid];
        else st.expandedVisitedIds[bid] = true;
        draw();
      };
    });

    const calPrev = document.getElementById("btnDoCalPrev");
    const calNext = document.getElementById("btnDoCalNext");
    if (calPrev) calPrev.onclick = function () { if (st.calMonthOffset > 0) { st.calMonthOffset -= 1; draw(); } };
    if (calNext) calNext.onclick = function () { st.calMonthOffset += 1; draw(); };

    slot.querySelectorAll("[data-do-cal-date]").forEach(function (btn) {
      btn.onclick = function () {
        st.calSelectedDate = btn.dataset.doCalDate;
        draw();
      };
    });

    const calToAdd = document.getElementById("btnDoCalToAdd");
    if (calToAdd) {
      calToAdd.onclick = function () {
        st.addForm.visit_date = calToAdd.dataset.calAddDate || st.calSelectedDate;
        st.addForm.seat_pref = "table";
        st.subTab = "add";
        draw();
      };
    }

    const calToCharter = document.getElementById("btnDoCalToCharter");
    if (calToCharter) {
      calToCharter.onclick = function () {
        st.addForm.visit_date = calToCharter.dataset.calAddDate || st.calSelectedDate;
        st.addForm.seat_pref = "charter";
        st.subTab = "add";
        draw();
      };
    }

    // 予約カードの常連カルテ開閉＆共有メモ・誕生日保存
    slot.querySelectorAll("[data-do-open-crm]").forEach(function (btn) {
      btn.onclick = function () {
        const bid = btn.dataset.doOpenCrm;
        if (st.openBookingCrmId === bid) {
          st.openBookingCrmId = "";
          draw();
          return;
        }
        const bk = ((st.data && st.data.bookings) || []).find(function (x) { return x.booking_id === bid; });
        const cust = bk ? findCustomerForBooking(st.crm, bk.phone, bk.guest_name) : null;
        st.openBookingCrmId = bid;
        st.editCrmMemo = (cust && cust.memo) ? cust.memo : "";
        const bd = parseBirthdayMd((cust && cust.birthday) || (bk && bk.birthday) || "");
        st.editCrmBdayM = bd.m;
        st.editCrmBdayD = bd.d;
        st.showAllHistBk = false;
        draw();
      };
    });

    const histAllBkBtn = document.getElementById("btnDoHistAllBk");
    if (histAllBkBtn) {
      histAllBkBtn.onclick = function () {
        st.showAllHistBk = !st.showAllHistBk;
        draw();
      };
    }

    const editMemoEl = document.getElementById("doEditCrmMemo");
    const editBmEl = document.getElementById("doEditCrmBm");
    const editBdEl = document.getElementById("doEditCrmBd");
    if (editMemoEl) editMemoEl.oninput = function () { st.editCrmMemo = editMemoEl.value; };
    if (editBmEl) editBmEl.onchange = function () { st.editCrmBdayM = editBmEl.value; };
    if (editBdEl) editBdEl.onchange = function () { st.editCrmBdayD = editBdEl.value; };

    const closeBkCrmBtn = document.getElementById("btnDoCloseBkCrm");
    if (closeBkCrmBtn) closeBkCrmBtn.onclick = function () { st.openBookingCrmId = ""; draw(); };

    const saveBkCrmBtn = document.getElementById("btnDoSaveBkCrm");
    if (saveBkCrmBtn) {
      saveBkCrmBtn.onclick = function () {
        if (st.busy) return;
        const bid = saveBkCrmBtn.dataset.bkId;
        const bk = ((st.data && st.data.bookings) || []).find(function (x) { return x.booking_id === bid; });
        if (!bk) return;
        const key = makeCustomerKey(bk.phone, bk.guest_name);
        if (!key) { toast("顧客を特定できませんでした", true); return; }
        const nowIso = new Date().toISOString();
        const bdayStr = formatBirthdayMd(st.editCrmBdayM, st.editCrmBdayD);
        const memoStr = String(st.editCrmMemo || "").trim().slice(0, 200);

        st.busy = true;
        draw();
        syncCrmWithCloud((st.data && st.data.bookings) || [], function (crmObj) {
          const cur = crmObj.customers[key] || normalizeCustomerRecord({
            key: key, name: bk.guest_name, phone: bk.phone, updated_at: nowIso
          }, key);
          cur.memo = memoStr;
          cur.memo_at = nowIso;
          cur.birthday = bdayStr;
          cur.bday_at = nowIso;
          cur.updated_at = nowIso;
          crmObj.customers[key] = cur;
        }).then(function () {
          st.busy = false;
          st.openBookingCrmId = "";
          toast("✅ 常連カルテを保存し全端末へ同期しました", false);
          draw();
        });
      };
    }

    slot.querySelectorAll("[data-do-st]").forEach(function (btn) {
      btn.onclick = function () {
        if (st.busy) return;
        const bid = btn.dataset.doSt;
        const nextSt = btn.dataset.stVal;
        if (nextSt === "canceled" && !window.confirm("この予約をキャンセルにしますか？")) return;
        st.busy = true;
        callApi({ action: "owner_status", booking_id: bid, status: nextSt })
          .then(function (res) {
            st.busy = false;
            if (res && res.ok) {
              toast(nextSt === "visited" ? "✅ 来店済にしました" : (nextSt === "canceled" ? "❌ キャンセルしました" : "↩ 確定へ戻しました"), false);
              loadData(true);
            } else {
              toast((res && res.error) || "更新に失敗しました", true);
            }
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); });
      };
    });

    slot.querySelectorAll("[data-do-blk]").forEach(function (btn) {
      btn.onclick = function () {
        if (st.busy) return;
        st.busy = true;
        callApi({ action: "owner_toggle_block", date: btn.dataset.doBlk, slot_id: btn.dataset.blkSlot })
          .then(function (res) {
            st.busy = false;
            if (res && res.ok) {
              const msg = res.special_open
                ? "✨ 臨時営業として開放しました！"
                : (res.blocked ? "⛔ 休業・受付停止にしました" : "✅ Web受付を再開しました");
              toast(msg, false);
              loadData(true);
            } else {
              toast((res && res.error) || "変更に失敗しました", true);
            }
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); });
      };
    });

    // 電話入力イベント（名前・電話はIME途切れ防止のため部分更新のみ）
    const adDate = document.getElementById("doAddDate");
    if (adDate) {
      adDate.onchange = function () {
        st.addForm.visit_date = adDate.value;
        draw();
      };
    }
    slot.querySelectorAll("[data-do-add-slot]").forEach(function (b) {
      b.onclick = function () { st.addForm.slot_id = b.dataset.doAddSlot; draw(); };
    });
    slot.querySelectorAll("[data-do-add-seat]").forEach(function (b) {
      b.onclick = function () { if (!b.disabled) { st.addForm.seat_pref = b.dataset.doAddSeat; draw(); } };
    });
    const am = document.getElementById("doAddMinus");
    const ap = document.getElementById("doAddPlus");
    if (am) am.onclick = function () { st.addForm.party_size = Math.max(1, st.addForm.party_size - 1); draw(); };
    if (ap) ap.onclick = function () { st.addForm.party_size = Math.min(30, st.addForm.party_size + 1); draw(); };

    const ac = document.getElementById("doAddCourse");
    const ad = document.getElementById("doAddDrink");
    const an = document.getElementById("doAddName");
    const aph = document.getElementById("doAddPhone");
    const abm = document.getElementById("doAddBdayM");
    const abd = document.getElementById("doAddBdayD");
    const amm = document.getElementById("doAddMemo");
    if (ac) ac.onchange = function () { st.addForm.course_id = ac.value; };
    if (ad) ad.onchange = function () { st.addForm.drink_id = ad.value; };
    if (an) {
      an.oninput = function () {
        st.addForm.guest_name = an.value;
        st.addForm.pickedCustomerKey = "";
        updatePhoneSuggestDom();
      };
    }
    if (aph) {
      aph.oninput = function () {
        st.addForm.phone = aph.value;
        st.addForm.pickedCustomerKey = "";
        updatePhoneSuggestDom();
      };
    }
    if (abm) abm.onchange = function () { st.addForm.bday_m = abm.value; };
    if (abd) abd.onchange = function () { st.addForm.bday_d = abd.value; };
    if (amm) amm.oninput = function () { st.addForm.memo = amm.value; };

    const clrAddBtn = document.getElementById("btnDoAddClear");
    if (clrAddBtn) {
      clrAddBtn.onclick = function () {
        st.addForm.guest_name = "";
        st.addForm.phone = "";
        st.addForm.bday_m = "";
        st.addForm.bday_d = "";
        st.addForm.pickedCustomerKey = "";
        st.phoneCrmOpen = false;
        st.showAllHistPhone = false;
        if (an) an.value = "";
        if (aph) aph.value = "";
        if (abm) abm.value = "";
        if (abd) abd.value = "";
        updatePhoneSuggestDom();
        if (an) an.focus();
      };
    }

    if (st.subTab === "add") {
      updatePhoneSuggestDom();
    }

    const addBtn = document.getElementById("btnDoAddSubmit");
    if (addBtn) {
      addBtn.onclick = function () {
        if (st.busy) return;
        if (!st.addForm.visit_date || !st.addForm.guest_name.trim()) {
          toast("日付とお名前を入力してください", true);
          return;
        }
        const birthdayStr = formatBirthdayMd(st.addForm.bday_m, st.addForm.bday_d);
        st.busy = true;
        draw();
        callApi({
          action: "owner_add",
          visit_date: st.addForm.visit_date,
          slot_id: st.addForm.slot_id,
          party_size: st.addForm.party_size,
          seat_pref: st.addForm.seat_pref,
          course_id: st.addForm.course_id,
          drink_id: st.addForm.drink_id,
          guest_name: st.addForm.guest_name.trim(),
          phone: st.addForm.phone.trim(),
          birthday: birthdayStr,
          memo: st.addForm.memo.trim()
        })
          .then(function (res) {
            st.busy = false;
            if (res && res.ok) {
              toast("✅ 電話・店頭予約を登録しました", false);
              st.addForm.guest_name = "";
              st.addForm.phone = "";
              st.addForm.bday_m = "";
              st.addForm.bday_d = "";
              st.addForm.memo = "";
              st.addForm.pickedCustomerKey = "";
              st.addForm.seat_pref = "table";
              st.subTab = "list";
              loadData(true);
            } else {
              toast((res && res.error) || "登録に失敗しました", true);
              draw();
            }
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); draw(); });
      };
    }

    bindConfigEvents(slot);
    bindCrmPanelEvents();

    const ltBtn = document.getElementById("btnDoLineToggle");
    if (ltBtn) ltBtn.onclick = function () { st.linePanelOpen = !st.linePanelOpen; draw(); };

    const lsBtn = document.getElementById("btnDoSaveLine");
    if (lsBtn) {
      lsBtn.onclick = function () {
        if (st.busy) return;
        const ct = (document.getElementById("doLineToken") || {}).value || "";
        const uid = (document.getElementById("doLineUid") || {}).value || "";
        st.busy = true;
        callApi({ action: "owner_save_line", channel_token: ct, owner_user_id: uid })
          .then(function (res) {
            st.busy = false;
            if (res && res.ok) {
              toast(res.configured ? "✅ LINE通知を有効化しました！" : "LINE通知を解除しました", false);
              st.linePanelOpen = false;
              loadData(true);
            } else {
              toast((res && res.error) || "保存に失敗しました", true);
            }
          })
          .catch(function () { st.busy = false; toast("通信エラー", true); });
      };
    }
  }

  window.BiyoriDiningOwner = {
    mount: function (opts) {
      injectOwnerStyles();
      ctxOpts = opts || {};
      const nextSlug = String(opts.slug || "");
      st.token = String(opts.token || "");
      if (st.slug !== nextSlug) {
        st.slug = nextSlug;
        st.crm = loadLocalCrm(nextSlug);
        st.crmSynced = false;
      }
      draw();
      if (!st.loaded && !st.loading) {
        loadData(true);
      }
    },
    reload: function () {
      return loadData(false);
    }
  };
})();