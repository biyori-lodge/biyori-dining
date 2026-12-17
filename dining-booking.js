// dining-booking.js
// 飲食店向け お客様スマホ予約UI（英語時間帯・メニュー・特記事項反映／ゲスト情報自動保存／任意誕生日／臨時営業タグ対応）
(function () {
  "use strict";

  const WD_MAP = {
    ja: ["日", "月", "火", "水", "木", "金", "土"],
    en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  };
  const MY_KEY_PREFIX = "biyori_dn_my_v1_";
  const PROFILE_KEY = "biyori_dn_guest_profile_v1";

  const TXT = {
    ja: {
      loading: "🍽️ 予約カレンダーを読み込み中...",
      loadErr: "予約枠の読み込みに失敗しました。",
      netErr: "通信エラーのため予約枠を読み込めませんでした。",
      retry: "🔄 再読み込み",
      cardTitle: "🍽️ お席のオンライン予約",
      prevM: "◀ 前月",
      nextM: "翌月 ▶",
      monthFmt: (y, m) => `${y}年${m}月`,
      legendBase: "🟢〇 空きあり ／ 🟡△ 残りわずか ／ × 満席 ／ 休 定休・休業",
      closedMark: "休",
      openMark: "〇",
      tagSpecial: "臨時営業",
      tagLunchOnly: "昼のみ",
      tagDinnerOnly: "夜のみ",
      tagHolOpen: "祝営業",
      tapGuide: "👆 カレンダーの <b>「〇」「△」</b> の日付をタップして、お席をご予約ください。",
      myTitle: (n) => `📌 このスマホからのご予約（${n}件）`,
      stPending: "仮受付",
      stConfirmed: "予約確定",
      refNo: "受付番号",
      cancelBtn: "この予約をキャンセルする",
      sameDayCancelNote: "※締切後・当日の変更キャンセルはお手数ですがお電話でご連絡ください",
      cancelConfirm: (d, sl) => `${d} ${sl} のご予約をキャンセルしますか？`,
      canceling: "キャンセル中...",
      cancelFail: "キャンセルできませんでした。お電話でご連絡ください。",
      commErr: "通信エラーが発生しました。",
      doneConfirmed: "🎉 ご予約が確定しました！",
      donePending: "🎉 仮予約を受け付けました！",
      estTotalDone: (v) => `目安合計：¥${v.toLocaleString()}（税込・現地精算）`,
      bookAnother: "別の日程を予約する",
      formTitle: (d) => `📝 ${d} のご予約`,
      step1: "① 時間帯を選ぶ",
      slotBoth: "テーブル〇・カウンター〇",
      slotTable: "テーブル〇",
      slotCounterOnly: (m) => `カウンターのみ(1〜${m}名)`,
      slotFull: "満席",
      slotClosed: "受付外",
      step2: (m) => `② ご人数（Webは1〜${m}名様まで）`,
      guestsUnit: (n) => `${n} 名様`,
      step3: "③ お席のご希望",
      fixedTable: (u) => `🪑 テーブル席（${u}卓）でのご案内となります`,
      fixedTableSub: (m) => `※${m + 1}名様以上はテーブル席限定です`,
      seatTable: "🪑 テーブル",
      seatCounter: "🍸 カウンター",
      seatAny: "どちらでも",
      seatFullTag: "(満)",
      seatWarn: (n, tel) => `⚠️ この時間帯は ${n}名様のお席が満席です。別の時間帯か、お電話${tel ? `（${tel}）` : ""}にてご相談ください。`,
      step4: "④ お料理（事前コースまたはお席のみ）",
      step5: "⑤ 飲み放題オプション",
      estTotal: (v, n) => `💰 目安合計：¥${v.toLocaleString()}（${n}名様・税込・現地精算）`,
      seatOnlyEst: "💰 お席のみ予約（当日メニューよりご注文ください）",
      lunchSeatOnly: "🍽️ ランチはお席のみのご予約となります（当日ご注文ください）",
      savedNotice: "💾 前回の入力内容を自動入力しました（スマホ内のみ保存）",
      clearProfile: "消去",
      lblName: "お名前（必須）",
      phName: "例：山田 太郎",
      lblPhone: "お電話番号（必須・当日連絡用）",
      phPhone: "例：090-1234-5678",
      lblEmail: "メールアドレス（任意・入力すると控えメールが届きます）",
      phEmail: "例：example@gmail.com",
      lblBday: "お誕生日（任意・生まれ年不要）",
      bdayMonthNone: "月（任意）",
      bdayDayNone: "日（任意）",
      bdayMonthFmt: (m) => `${m}月`,
      bdayDayFmt: (d) => `${d}日`,
      lblMemo: "ご要望・アレルギー等（任意）",
      phMemo: "例：お子様椅子希望、アレルギーあり 等",
      tsDone: "✅ 人間確認が完了しました",
      errName: "お名前を入力してください。",
      errPhone: "ご連絡可能な電話番号（7〜15桁）を入力してください。",
      errTs: "ボット対策の確認（チェックボックス）を完了してください。",
      submitting: "送信中...",
      submitConfirm: "🍽️ この内容で予約を確定する",
      submitPending: "🍽️ この内容で仮予約を送る",
      submitFail: "予約を登録できませんでした。",
      submitNetErr: "通信エラーが発生しました。もう一度お試しください。"
    },
    en: {
      loading: "🍽️ Loading reservation calendar...",
      loadErr: "Could not load availability.",
      netErr: "Network error while loading availability.",
      retry: "🔄 Retry",
      cardTitle: "🍽️ Table Reservation",
      prevM: "◀ Prev",
      nextM: "Next ▶",
      monthFmt: (y, m) => `${y}-${String(m).padStart(2, "0")}`,
      legendBase: "🟢○ Open ／ 🟡△ Few left ／ × Full ／ Off Closed",
      closedMark: "Off",
      openMark: "○",
      tagSpecial: "Special",
      tagLunchOnly: "Lunch",
      tagDinnerOnly: "Dinner",
      tagHolOpen: "Hol.Open",
      tapGuide: "👆 Tap any <b>○</b> or <b>△</b> date on the calendar to reserve a table.",
      myTitle: (n) => `📌 Your Reservations on This Phone (${n})`,
      stPending: "Pending",
      stConfirmed: "Confirmed",
      refNo: "Ref",
      cancelBtn: "Cancel this reservation",
      sameDayCancelNote: "* Past online cutoff — please call the restaurant for changes or cancellations.",
      cancelConfirm: (d, sl) => `Cancel your reservation for ${d} (${sl})?`,
      canceling: "Canceling...",
      cancelFail: "Could not cancel online. Please call the restaurant.",
      commErr: "Network error occurred.",
      doneConfirmed: "🎉 Reservation Confirmed!",
      donePending: "🎉 Reservation Request Received!",
      estTotalDone: (v) => `Est. Total: ¥${v.toLocaleString()} (Tax incl., pay at store)`,
      bookAnother: "Make another reservation",
      formTitle: (d) => `📝 Reserve for ${d}`,
      step1: "1. Choose Time Slot",
      slotBoth: "Table ○ / Counter ○",
      slotTable: "Table ○",
      slotCounterOnly: (m) => `Counter only (1-${m})`,
      slotFull: "Full",
      slotClosed: "Closed",
      step2: (m) => `2. Party Size (Online: 1–${m} guests)`,
      guestsUnit: (n) => `${n} guest${n > 1 ? "s" : ""}`,
      step3: "3. Seating Preference",
      fixedTable: (u) => `🪑 Table seating (${u} table${u > 1 ? "s" : ""})`,
      fixedTableSub: (m) => `* Parties of ${m + 1}+ are seated at tables`,
      seatTable: "🪑 Table",
      seatCounter: "🍸 Counter",
      seatAny: "Any",
      seatFullTag: " (Full)",
      seatWarn: (n, tel) => `⚠️ No seats available for ${n} guests in this slot. Please try another time or call${tel ? ` (${tel})` : ""}.`,
      step4: "4. Food / Course",
      step5: "5. Drink Plan",
      estTotal: (v, n) => `💰 Est. Total: ¥${v.toLocaleString()} (${n} guests, tax incl.)`,
      seatOnlyEst: "💰 Seat only (order from the menu at the restaurant)",
      lunchSeatOnly: "🍽️ Lunch is seat-only reservation (order on arrival)",
      savedNotice: "💾 Auto-filled from your saved info (stored on this phone only)",
      clearProfile: "Clear",
      lblName: "Name (Required)",
      phName: "e.g. Taro Yamada",
      lblPhone: "Phone Number (Required)",
      phPhone: "e.g. +1-503-555-0199 / 090-1234-5678",
      lblEmail: "Email (Optional — for confirmation copy)",
      phEmail: "e.g. example@gmail.com",
      lblBday: "Birthday (Optional — month & day only)",
      bdayMonthNone: "Month (Opt.)",
      bdayDayNone: "Day (Opt.)",
      bdayMonthFmt: (m) => `M${m}`,
      bdayDayFmt: (d) => `D${d}`,
      lblMemo: "Requests / Allergies (Optional)",
      phMemo: "e.g. High chair, food allergies, etc.",
      tsDone: "✅ Verification complete",
      errName: "Please enter your name.",
      errPhone: "Please enter a valid phone number (7-15 digits).",
      errTs: "Please complete the verification checkbox.",
      submitting: "Submitting...",
      submitConfirm: "🍽️ Confirm Reservation",
      submitPending: "🍽️ Send Reservation Request",
      submitFail: "Could not complete your reservation.",
      submitNetErr: "Network error. Please try again."
    }
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function lsGet(k, fb) {
    try {
      const v = localStorage.getItem(k);
      return v === null ? fb : v;
    } catch (_) {
      return fb;
    }
  }

  function lsSet(k, v) {
    try { localStorage.setItem(k, v); } catch (_) {}
  }

  function lsDel(k) {
    try { localStorage.removeItem(k); } catch (_) {}
  }

  function loadGuestProfile() {
    try {
      const raw = lsGet(PROFILE_KEY, "");
      if (!raw) return null;
      const p = JSON.parse(raw);
      return (p && typeof p === "object") ? p : null;
    } catch (_) {
      return null;
    }
  }

  function saveGuestProfile(obj) {
    lsSet(PROFILE_KEY, JSON.stringify({
      guestName: String(obj.guestName || "").trim(),
      phone: String(obj.phone || "").trim(),
      email: String(obj.email || "").trim(),
      bdayMonth: String(obj.bdayMonth || ""),
      bdayDay: String(obj.bdayDay || "")
    }));
  }

  function getMyBookings(slug) {
    try {
      const raw = lsGet(MY_KEY_PREFIX + slug, "[]");
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveMyBookings(slug, arr) {
    lsSet(MY_KEY_PREFIX + slug, JSON.stringify((arr || []).slice(0, 20)));
  }

  function getLang() {
    return st.lang === "en" ? "en" : "ja";
  }

  function T() {
    return TXT[getLang()] || TXT.ja;
  }

  // 英語表示時は登録済みの英語ラベルを優先し、未設定時のみ日本語へフォールバック
  function pickItemLabel(item) {
    if (!item) return "";
    if (getLang() === "en" && String(item.label_en || "").trim()) {
      return String(item.label_en).trim();
    }
    return String(item.label || "");
  }

  function pickBookingText(b, jaKey, enKey) {
    if (!b) return "";
    if (getLang() === "en" && String(b[enKey] || "").trim()) {
      return String(b[enKey]).trim();
    }
    return String(b[jaKey] || "");
  }

  function pickBookingSeatLabel(b) {
    if (!b) return "";
    if (getLang() === "en") {
      return b.seat_type === "counter" ? "Counter" : "Table";
    }
    return String(b.seat_label || "");
  }

  function hasSelectedDrink(b) {
    const jaVal = String((b && b.drink_name) || "");
    const enVal = String((b && b.drink_name_en) || "");
    if (!jaVal && !enVal) return false;
    if (/飲み放題なし/.test(jaVal)) return false;
    if (getLang() === "en" && /no all-you-can-drink/i.test(enVal)) return false;
    return true;
  }

  function shortMd(ymd) {
    const p = String(ymd || "").split("-").map(Number);
    if (p.length !== 3) return ymd;
    const wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
    const wds = WD_MAP[getLang()] || WD_MAP.ja;
    return `${p[1]}/${p[2]}(${wds[wd]})`;
  }

  function formatCutoffLabel(minDays, cutoffHour) {
    const d = Number(minDays ?? 1);
    const h = Number(cutoffHour ?? 24);
    if (getLang() === "en") {
      if (d <= 0) return h < 24 ? `Same day by ${h}:00` : "Same-day OK";
      if (d === 1) return h < 24 ? `1 day prior by ${h}:00` : "1 day prior";
      return h < 24 ? `${d}d prior by ${h}:00` : `${d} days prior`;
    }
    if (d <= 0) return h < 24 ? `当日${h}時まで` : "当日予約OK";
    if (d === 1) return h < 24 ? `前日${h}時まで` : "前日まで";
    return h < 24 ? `${d}日前の${h}時まで` : `${d}日前まで`;
  }

  function formatAheadLabel(maxDays) {
    const n = Number(maxDays ?? 30);
    if (getLang() === "en") {
      if (n === 30 || n === 31) return "up to 1 mo ahead";
      if (n === 60 || n === 61) return "up to 2 mos ahead";
      if (n === 90) return "up to 3 mos ahead";
      return `up to ${n}d ahead`;
    }
    if (n === 30 || n === 31) return "1ヶ月先まで";
    if (n === 60 || n === 61) return "2ヶ月先まで";
    if (n === 90) return "3ヶ月先まで";
    return `${n}日先まで`;
  }

  function buildAutoNoticeText(cfg, store) {
    const isEn = getLang() === "en";
    const minDays = Number(cfg.min_days_before ?? 1);
    const cutoffHour = Number(cfg.cutoff_hour ?? 24);
    const maxDays = Number(cfg.max_days_ahead ?? 30);
    const seats = cfg.seats || {};
    const cntSeats = Number(seats.counter_max_seats ?? 0);
    const cntParty = Number(seats.counter_max_party ?? 2);
    const maxParty = Number(seats.web_max_party ?? 8);
    const tel = String((store && store.tel) || "").trim();

    const cutoffLbl = formatCutoffLabel(minDays, cutoffHour);
    const aheadLbl = formatAheadLabel(maxDays);
    const lines = [];

    if (isEn) {
      lines.push(`• Online booking & cancellation: ${cutoffLbl} (${aheadLbl}).`);
      lines.push(`• By phone${tel ? ` (${tel})` : ""}: same-day last-minute tables, groups of ${maxParty + 1}+, and post-cutoff changes welcome.`);
      if (cntSeats > 0) lines.push(`• Parties of ${cntParty + 1}+ are seated at tables.`);

      const extraEn = String(cfg.notice_text_en || "").trim();
      if (extraEn) {
        extraEn
          .split("\n")
          .map(function (l) { return l.trim(); })
          .filter(Boolean)
          .forEach(function (l) {
            lines.push(/^[•・\-*]/.test(l) ? l : `• ${l}`);
          });
      }
    } else {
      const telPart = tel ? `（${tel}）` : "";
      if (minDays <= 0 && cutoffHour >= 24) {
        lines.push(`・Web予約は当日（各枠開始前まで）・${aheadLbl}受付中です。`);
      } else {
        lines.push(`・Web予約・Webキャンセルは${cutoffLbl}（${aheadLbl}）受付中です。`);
      }
      lines.push(`・お電話${telPart}なら当日直前まで空き状況をご案内できます（${maxParty + 1}名様以上や締切後の変更・キャンセルもお気軽にどうぞ）。`);
      if (cntSeats > 0) {
        lines.push(`・${cntParty + 1}名様以上はテーブル席でのご案内となります。`);
      }

      const extraRaw = String(cfg.notice_text || "").trim();
      if (extraRaw) {
        extraRaw
          .split("\n")
          .map(function (l) { return l.trim(); })
          .filter(function (l) {
            if (!l) return false;
            if (/^[・•\-]?\s*Web予約は/.test(l)) return false;
            if (/^[・•\-]?\s*\d+名様以上は.*テーブル席/.test(l)) return false;
            if (/^[・•\-]?\s*(当日予約や|直前予約や)\d+名様以上.*電話/.test(l)) return false;
            return true;
          })
          .forEach(function (l) { lines.push(l); });
      }
    }

    return lines.join("\n");
  }

  function buildScheduleLegend(sch) {
    if (!sch) return "";
    const isEn = getLang() === "en";
    const wds = WD_MAP[getLang()] || WD_MAP.ja;
    const parts = [];
    const closedWds = Array.isArray(sch.closed_weekdays) ? sch.closed_weekdays : [];
    const dinWds = Array.isArray(sch.dinner_only_weekdays) ? sch.dinner_only_weekdays : [];
    if (closedWds.length) {
      const wStr = closedWds.map(function (w) { return wds[w] || ""; }).filter(Boolean).join(isEn ? "/" : "・");
      if (wStr) {
        parts.push(isEn ? `Closed ${wStr}` : `${wStr}曜定休${sch.holiday_open ? "・祝日営業" : ""}`);
      }
    }
    if (dinWds.length) {
      const dStr = dinWds.map(function (w) { return wds[w] || ""; }).filter(Boolean).join(isEn ? "/" : "・");
      if (dStr) {
        parts.push(isEn ? `${dStr}: Dinner only` : `${dStr}曜は夜のみ`);
      }
    }
    return parts.length ? (isEn ? ` (${parts.join(" / ")})` : `（${parts.join("／")}）`) : "";
  }

  function injectStyles() {
    if (document.getElementById("biyori-dining-css")) return;
    const style = document.createElement("style");
    style.id = "biyori-dining-css";
    style.textContent = `
      .dn-card {
        border: 1px solid rgba(217, 90, 50, 0.55) !important;
        background: linear-gradient(180deg, rgba(23, 35, 55, 0.94) 0%, rgba(15, 23, 42, 0.96) 100%) !important;
      }
      .dn-hdr {
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
        margin-bottom: 8px; flex-wrap: wrap;
      }
      .dn-title { font-size: 0.96rem; font-weight: 800; color: #F7F5EF; display: flex; align-items: center; gap: 6px; }
      .dn-badge {
        font-size: 0.67rem; font-weight: 800; padding: 2px 8px; border-radius: 999px;
        background: rgba(217, 90, 50, 0.25); color: #FDBA74; border: 1px solid rgba(217, 90, 50, 0.6);
      }
      .dn-notice {
        background: rgba(247, 245, 239, 0.07); border: 1px solid rgba(148, 163, 184, 0.26);
        border-radius: 8px; padding: 8px 10px; font-size: 0.74rem; color: #E2E8F0;
        line-height: 1.5; white-space: pre-wrap; margin-bottom: 10px;
      }
      .dn-my-wrap {
        background: rgba(6, 78, 59, 0.36); border: 1px solid rgba(52, 211, 153, 0.5);
        border-radius: 10px; padding: 9px 10px; margin-bottom: 10px;
      }
      .dn-my-hdr { font-size: 0.76rem; font-weight: 800; color: #A7F3D0; margin-bottom: 6px; }
      .dn-my-item {
        background: rgba(15, 23, 42, 0.78); border: 1px solid rgba(148, 163, 184, 0.28);
        border-radius: 8px; padding: 8px 9px; margin-bottom: 6px; font-size: 0.78rem; line-height: 1.45;
      }
      .dn-my-item:last-child { margin-bottom: 0; }
      .dn-my-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-weight: 800; color: #F8FAFC; }
      .dn-my-sub { font-size: 0.72rem; color: #CBD5E1; margin-top: 2px; }
      .dn-my-cancel {
        margin-top: 6px; padding: 5px 10px; border-radius: 7px; font-size: 0.72rem; font-weight: 700;
        border: 1px solid rgba(248, 113, 113, 0.55); background: rgba(127, 29, 29, 0.45);
        color: #FECACA; cursor: pointer;
      }
      .dn-nav { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 6px; }
      .dn-nav-btn {
        padding: 7px 11px; border-radius: 8px; border: 1px solid #475569;
        background: #0F172A; color: #E2E8F0; font-size: 0.76rem; font-weight: 800; cursor: pointer;
      }
      .dn-nav-btn:disabled { opacity: 0.35; cursor: not-allowed; }
      .dn-month-lbl { font-size: 0.92rem; font-weight: 800; color: #F7F5EF; }
      .dn-legend { font-size: 0.69rem; color: #CBD5E1; margin-bottom: 6px; line-height: 1.45; }
      .dn-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
      .dn-wd { text-align: center; font-size: 0.7rem; font-weight: 800; color: #94A3B8; padding: 2px 0; }
      .dn-wd.sun { color: #FCA5A5; }
      .dn-wd.sat { color: #93C5FD; }
      .dn-cell {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        min-height: 46px; border-radius: 8px; border: 1px solid #1E293B;
        background: rgba(15, 23, 42, 0.5); padding: 3px 1px; line-height: 1.15;
        color: #E2E8F0; touch-action: manipulation;
      }
      .dn-cell.empty { background: transparent; border-color: transparent; }
      .dn-cell.off { background: rgba(15, 23, 42, 0.28); color: #475569; }
      .dn-cell.closed { background: rgba(51, 65, 85, 0.32); color: #64748B; }
      .dn-cell.full { background: rgba(127, 29, 29, 0.25); color: #94A3B8; }
      .dn-cell.open { background: rgba(16, 185, 129, 0.14); border-color: rgba(52, 211, 153, 0.42); cursor: pointer; }
      .dn-cell.few { background: rgba(245, 158, 11, 0.16); border-color: rgba(251, 191, 36, 0.48); cursor: pointer; }
      .dn-cell.sel {
        background: rgba(217, 90, 50, 0.38) !important;
        border-color: #FB923C !important;
        box-shadow: 0 0 0 1px #FB923C inset;
      }
      .dn-d { font-size: 0.72rem; font-weight: 700; }
      .dn-d.sun { color: #FCA5A5; }
      .dn-d.sat { color: #93C5FD; }
      .dn-mk { font-size: 0.84rem; font-weight: 900; margin-top: 2px; }
      .dn-mk.open { color: #34D399; }
      .dn-mk.few { color: #FBBF24; }
      .dn-mk.closed { color: #64748B; font-size: 0.68rem; }
      .dn-mk.full { color: #94A3B8; font-size: 0.76rem; }
      .dn-subtag { font-size: 0.56rem; color: #FDE68A; margin-top: 1px; font-weight: 700; }

      .dn-form {
        margin-top: 10px; padding: 12px; border-radius: 10px;
        background: rgba(15, 23, 42, 0.92); border: 1px solid rgba(217, 90, 50, 0.55);
      }
      .dn-form-title { font-size: 0.88rem; font-weight: 800; color: #FDE68A; margin-bottom: 8px; }
      .dn-lbl { display: block; font-size: 0.74rem; font-weight: 700; color: #CBD5E1; margin: 9px 0 4px; }
      .dn-slots { display: grid; grid-template-columns: 1fr; gap: 6px; }
      .dn-slot-btn {
        display: flex; justify-content: space-between; align-items: center; gap: 8px;
        width: 100%; padding: 10px 11px; border-radius: 9px; text-align: left;
        border: 1px solid #475569; background: #0B1120; color: #F8FAFC;
        font-size: 0.82rem; font-weight: 800; cursor: pointer; touch-action: manipulation;
      }
      .dn-slot-btn.on { background: rgba(217, 90, 50, 0.3); border-color: #FB923C; color: #FFFFFF; }
      .dn-slot-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .dn-slot-sub { font-size: 0.71rem; font-weight: 700; color: #A7F3D0; white-space: nowrap; }
      .dn-slot-btn:disabled .dn-slot-sub { color: #94A3B8; }

      .dn-stepper {
        display: flex; align-items: center; justify-content: space-between; max-width: 220px;
        background: #0B1120; border: 1px solid #475569; border-radius: 9px; padding: 4px 6px;
      }
      .dn-sb {
        width: 38px; height: 38px; border-radius: 7px; border: 0;
        background: #1E293B; color: #F8FAFC; font-size: 1.1rem; font-weight: 800; cursor: pointer;
      }
      .dn-sv { font-size: 0.96rem; font-weight: 800; color: #F8FAFC; }

      .dn-seat-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .dn-bday-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; max-width: 260px; }
      .dn-prof-bar {
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
        margin-top: 9px; padding: 6px 9px; border-radius: 8px;
        background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(52, 211, 153, 0.4);
        font-size: 0.71rem; color: #A7F3D0; font-weight: 700;
      }
      .dn-prof-clr {
        background: transparent; border: 1px solid rgba(248, 113, 113, 0.55); color: #FCA5A5;
        border-radius: 6px; padding: 2px 7px; font-size: 0.68rem; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .dn-chip {
        padding: 9px 5px; border-radius: 8px; border: 1px solid #475569;
        background: #0B1120; color: #CBD5E1; font-size: 0.76rem; font-weight: 800;
        cursor: pointer; text-align: center; touch-action: manipulation;
      }
      .dn-chip.on { background: #D95A32; border-color: #FB923C; color: #FFFFFF; }
      .dn-chip:disabled { opacity: 0.4; cursor: not-allowed; }
      .dn-fixed-seat {
        padding: 8px 10px; border-radius: 8px; font-size: 0.78rem; font-weight: 700;
        background: rgba(2, 132, 199, 0.18); border: 1px solid rgba(56, 189, 248, 0.45); color: #E0F2FE;
      }
      .dn-warn-inline {
        margin-top: 6px; padding: 8px 10px; border-radius: 8px; font-size: 0.76rem; font-weight: 700;
        background: rgba(127, 29, 29, 0.45); border: 1px solid rgba(248, 113, 113, 0.55); color: #FECACA;
      }
      .dn-sel, .dn-in, .dn-ta {
        width: 100%; padding: 10px 11px; border-radius: 9px;
        border: 1px solid #475569; background: #0B1120; color: #FFFFFF;
        font-size: 0.94rem; font-family: inherit;
      }
      .dn-ta { min-height: 62px; resize: vertical; }
      .dn-sel:focus, .dn-in:focus, .dn-ta:focus { outline: none; border-color: #FB923C; }
      .dn-est {
        margin-top: 9px; padding: 8px 10px; border-radius: 8px;
        background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(251, 191, 36, 0.45);
        font-size: 0.82rem; font-weight: 800; color: #FDE68A;
      }
      .dn-submit {
        margin-top: 11px; width: 100%; padding: 13px 12px; min-height: 48px;
        border-radius: 10px; border: 0; font-size: 0.94rem; font-weight: 800;
        background: linear-gradient(135deg, #D95A32, #EA580C); color: #FFFFFF;
        cursor: pointer; touch-action: manipulation;
      }
      .dn-submit:disabled { opacity: 0.5; cursor: not-allowed; }
      .dn-done {
        margin-top: 10px; padding: 12px; border-radius: 10px;
        background: rgba(6, 78, 59, 0.52); border: 1px solid #34D399;
        color: #ECFDF5; font-size: 0.82rem; line-height: 1.55;
      }
      .dn-err-msg {
        margin-top: 8px; padding: 8px 10px; border-radius: 8px;
        background: rgba(127, 29, 29, 0.65); border: 1px solid #F87171;
        color: #FECACA; font-size: 0.78rem; font-weight: 700;
      }
    `;
    document.head.appendChild(style);
  }

  let tsScriptPromise = null;
  function ensureTurnstileLoaded() {
    if (window.turnstile) return Promise.resolve(true);
    if (tsScriptPromise) return tsScriptPromise;
    tsScriptPromise = new Promise(function (resolve) {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.defer = true;
      s.onload = function () { resolve(Boolean(window.turnstile)); };
      s.onerror = function () { resolve(false); };
      document.head.appendChild(s);
    });
    return tsScriptPromise;
  }

  const savedProf = loadGuestProfile();

  const st = {
    slug: "",
    lang: "ja",
    loaded: false,
    loading: false,
    error: "",
    data: null,
    monthOffset: 0,
    visitDate: "",
    slotId: "",
    partySize: 2,
    seatPref: "table",
    courseId: "seat_only",
    drinkId: "drink_none",
    guestName: savedProf ? String(savedProf.guestName || "") : "",
    phone: savedProf ? String(savedProf.phone || "") : "",
    email: savedProf ? String(savedProf.email || "") : "",
    bdayMonth: savedProf ? String(savedProf.bdayMonth || "") : "",
    bdayDay: savedProf ? String(savedProf.bdayDay || "") : "",
    hasSavedProfile: Boolean(savedProf && (savedProf.guestName || savedProf.phone || savedProf.email)),
    memo: "",
    tsToken: "",
    submitting: false,
    submitError: "",
    lastSuccess: null
  };

  let activeMountOpts = null;

  function resetCache() {
    st.loaded = false;
    st.loading = false;
  }

  function fetchData(force) {
    if (!activeMountOpts) return;
    if (!force && (st.loaded || st.loading)) return;
    st.loading = true;
    st.error = "";
    draw();

    const url = `/api/dining?id=${encodeURIComponent(st.slug)}${force ? `&_t=${Date.now()}` : ""}`;
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (res) {
        st.loading = false;
        st.loaded = true;
        if (res && res.ok) {
          st.data = res;
        } else {
          st.error = (res && res.error) || T().loadErr;
        }
        draw();
      })
      .catch(function () {
        st.loading = false;
        st.loaded = true;
        st.error = T().netErr;
        draw();
      });
  }

  function mountTurnstileIfNeeded() {
    const siteKey = st.data && st.data.turnstile_site_key;
    const box = document.getElementById("dnTurnstileBox");
    if (!siteKey || !box || st.tsToken) return;
    ensureTurnstileLoaded().then(function (ok) {
      if (!ok || !window.turnstile) return;
      const curBox = document.getElementById("dnTurnstileBox");
      if (!curBox || curBox.dataset.rendered === "1") return;
      curBox.dataset.rendered = "1";
      window.turnstile.render(curBox, {
        sitekey: siteKey,
        theme: "dark",
        callback: function (tok) {
          st.tsToken = tok;
          const statusEl = document.getElementById("dnTsStatus");
          if (statusEl) statusEl.textContent = T().tsDone;
        },
        "expired-callback": function () {
          st.tsToken = "";
        }
      });
    });
  }

  function buildMyBookingsHtml() {
    const tx = T();
    const today = (st.data && st.data.today) || "";
    const cfg = (st.data && st.data.config) || {};
    const storeTel = String((st.data && st.data.store && st.data.store.tel) || "").trim();
    const storeTelHref = storeTel.replace(/[^0-9+]/g, "");
    const minDays = Number(cfg.min_days_before ?? 1);
    const cutoffHour = Number(cfg.cutoff_hour ?? 24);
    const curHourJst = new Date(Date.now() + 9 * 3600 * 1000).getUTCHours();

    const calcDiffDays = function (ymdA, ymdB) {
      const a = String(ymdA || "").split("-").map(Number);
      const b = String(ymdB || "").split("-").map(Number);
      if (a.length !== 3 || b.length !== 3) return 99;
      return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
    };

    const list = getMyBookings(st.slug).filter(function (b) {
      return b && b.status !== "canceled" && (!today || String(b.visit_date || "") >= today);
    });
    if (!list.length) return "";
    const itemsHtml = list.map(function (b) {
      const diffD = today ? calcDiffDays(today, b.visit_date) : 99;
      const canCancel = Boolean(
        diffD > 0 &&
        diffD >= minDays &&
        !(diffD === minDays && cutoffHour < 24 && curHourJst >= cutoffHour)
      );
      const totalStr = Number(b.estimated_total || 0) > 0
        ? ` ／ ¥${Number(b.estimated_total).toLocaleString()}`
        : "";
      const slotDisp = pickBookingText(b, "slot_label", "slot_label_en");
      const courseDisp = pickBookingText(b, "course_name", "course_name_en");
      const drinkDisp = pickBookingText(b, "drink_name", "drink_name_en");
      const drinkPart = hasSelectedDrink(b) ? ` ＋ ${esc(drinkDisp)}` : "";
      const seatDisp = pickBookingSeatLabel(b);
      return `
        <div class="dn-my-item">
          <div class="dn-my-top">
            <span>📅 ${esc(shortMd(b.visit_date))} ${esc(slotDisp)}</span>
            <span style="color:#6EE7B7;font-size:0.72rem;">${b.status === "pending" ? tx.stPending : tx.stConfirmed}</span>
          </div>
          <div class="dn-my-sub">👥 ${tx.guestsUnit(b.party_size)}（${esc(seatDisp)}） ／ ${esc(courseDisp)}${drinkPart}${esc(totalStr)}</div>
          <div class="dn-my-sub" style="color:#94A3B8;">${esc(tx.refNo)}: ${esc(b.booking_id)}</div>
          ${canCancel
            ? `<button type="button" class="dn-my-cancel" data-dn-cancel="${esc(b.booking_id)}">${esc(tx.cancelBtn)}</button>`
            : `<div class="dn-my-sub" style="color:#FDE68A;margin-top:4px;">${esc(tx.sameDayCancelNote)}</div>${storeTelHref ? `<a class="dn-my-cancel" style="display:inline-block;text-decoration:none;border-color:#38BDF8;background:rgba(2,132,199,0.28);color:#E0F2FE;margin-top:4px;" href="tel:${esc(storeTelHref)}">📞 ${esc(storeTel)}</a>` : ""}`}
        </div>`;
    }).join("");

    return `
      <div class="dn-my-wrap">
        <div class="dn-my-hdr">${esc(tx.myTitle(list.length))}</div>
        ${itemsHtml}
      </div>`;
  }


  function draw() {
    const slot = document.getElementById("diningCardSlot");
    if (!slot) return;
    const tx = T();
    const isEn = getLang() === "en";
    const wds = WD_MAP[getLang()] || WD_MAP.ja;

    if (st.loading && !st.data) {
      slot.innerHTML = `<div class="card dn-card"><div style="padding:18px;text-align:center;color:#CBD5E1;font-size:0.84rem;">${esc(tx.loading)}</div></div>`;
      return;
    }
    if (st.error && !st.data) {
      slot.innerHTML = `<div class="card dn-card"><div style="padding:14px;text-align:center;color:#FECACA;font-size:0.82rem;">${esc(st.error)}<br><button type="button" class="dn-nav-btn" id="btnDnRetry" style="margin-top:8px;">${esc(tx.retry)}</button></div></div>`;
      const rb = document.getElementById("btnDnRetry");
      if (rb) rb.onclick = function () { fetchData(true); };
      return;
    }
    if (!st.data || !st.data.enabled) {
      slot.innerHTML = "";
      return;
    }

    const d = st.data;
    const cfg = d.config || {};
    const seats = cfg.seats || {};
    const baseParts = String(d.today || "").split("-").map(Number);
    const viewDate = new Date(Date.UTC(baseParts[0], baseParts[1] - 1 + st.monthOffset, 1));
    const vy = viewDate.getUTCFullYear();
    const vm = viewDate.getUTCMonth() + 1;
    const firstWd = viewDate.getUTCDay();
    const daysInMonth = new Date(Date.UTC(vy, vm, 0)).getUTCDate();

    const endParts = String(d.range_end || d.today).split("-").map(Number);
    const maxOffset = Math.max(0, (endParts[0] - baseParts[0]) * 12 + (endParts[1] - baseParts[1]));

    let cellsHtml = wds.map(function (w, wi) {
      return `<div class="dn-wd ${wi === 0 ? "sun" : (wi === 6 ? "sat" : "")}">${esc(w)}</div>`;
    }).join("");
    for (let b = 0; b < firstWd; b++) cellsHtml += `<div class="dn-cell empty"></div>`;

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const ymd = `${vy}-${String(vm).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
      const info = d.days && d.days[ymd];
      const wd = (firstWd + dayNum - 1) % 7;
      const isHol = Boolean(info && info.holiday);
      const dCls = (wd === 0 || isHol) ? "sun" : (wd === 6 ? "sat" : "");
      const isSel = st.visitDate === ymd;

      if (!info || info.status === "cutoff") {
        cellsHtml += `<div class="dn-cell off"><span class="dn-d ${dCls}">${dayNum}</span><span class="dn-mk">−</span></div>`;
      } else if (info.status === "closed") {
        cellsHtml += `<div class="dn-cell closed"><span class="dn-d ${dCls}">${dayNum}</span><span class="dn-mk closed">${esc(tx.closedMark)}</span></div>`;
      } else if (info.status === "full") {
        cellsHtml += `<div class="dn-cell full"><span class="dn-d ${dCls}">${dayNum}</span><span class="dn-mk full">×</span></div>`;
      } else {
        const mk = info.status === "few" ? "△" : tx.openMark;
        const slArr = Array.isArray(info.slots) ? info.slots : [];
        const hasLunch = slArr.some(function (s) { return s.period === "lunch" && s.bookable; });
        const hasDinner = slArr.some(function (s) { return s.period === "dinner" && s.bookable; });
        let subTag = "";
        if (info.special_open) {
          subTag = `<span class="dn-subtag">${esc(tx.tagSpecial)}</span>`;
        } else if (hasLunch && !hasDinner) {
          subTag = `<span class="dn-subtag" style="color:#7DD3FC;">${esc(tx.tagLunchOnly)}</span>`;
        } else if (!hasLunch && hasDinner) {
          subTag = `<span class="dn-subtag">${esc(tx.tagDinnerOnly)}</span>`;
        } else if (info.holiday_open_flag) {
          subTag = `<span class="dn-subtag">${esc(tx.tagHolOpen)}</span>`;
        }
        cellsHtml += `
          <button type="button" class="dn-cell ${info.status}${isSel ? " sel" : ""}" data-dn-date="${ymd}">
            <span class="dn-d ${dCls}">${dayNum}</span>
            <span class="dn-mk ${info.status}">${esc(mk)}</span>
            ${subTag}
          </button>`;
      }
    }

    let formHtml = "";
    if (st.lastSuccess) {
      const s = st.lastSuccess;
      const slotDisp = pickBookingText(s, "slot_label", "slot_label_en");
      const courseDisp = pickBookingText(s, "course_name", "course_name_en");
      const drinkDisp = pickBookingText(s, "drink_name", "drink_name_en");
      const drinkPart = hasSelectedDrink(s) ? ` ＋ ${esc(drinkDisp)}` : "";
      const seatDisp = pickBookingSeatLabel(s);
      formHtml = `
        <div class="dn-done" id="dnSuccessBox">
          <div style="font-size:0.95rem;font-weight:900;color:#6EE7B7;margin-bottom:5px;">${esc(s.status === "confirmed" ? tx.doneConfirmed : tx.donePending)}</div>
          <div>📅 <b>${esc(shortMd(s.visit_date))} ${esc(slotDisp)}</b></div>
          <div>👥 ${esc(tx.guestsUnit(s.party_size))}（${esc(seatDisp)}）</div>
          <div>🍽️ ${esc(courseDisp)}${drinkPart}</div>
          ${Number(s.estimated_total || 0) > 0 ? `<div style="color:#FDE68A;font-weight:800;margin-top:3px;">${esc(tx.estTotalDone(Number(s.estimated_total)))}</div>` : ""}
          <div style="font-size:0.72rem;color:#A7F3D0;margin-top:5px;">${esc(tx.refNo)}：${esc(s.booking_id)}</div>
          <button type="button" class="dn-nav-btn" id="btnDnAnother" style="margin-top:9px;width:100%;">${esc(tx.bookAnother)}</button>
        </div>`;
    } else if (!st.visitDate) {
      formHtml = `<div style="margin-top:9px;padding:8px 10px;border-radius:8px;background:rgba(217,90,50,0.16);border:1px solid rgba(251,146,60,0.4);font-size:0.77rem;color:#FFEDD5;line-height:1.45;">${tx.tapGuide}</div>`;
    } else {
      const dayObj = d.days && d.days[st.visitDate];
      const daySlots = (dayObj && dayObj.slots) || [];
      let activeSlot = daySlots.find(function (sl) { return sl.id === st.slotId && sl.bookable; });
      if (!activeSlot) {
        activeSlot = daySlots.find(function (sl) { return sl.bookable; }) || null;
        st.slotId = activeSlot ? activeSlot.id : "";
      }

      const slotsHtml = daySlots.map(function (sl) {
        const isOn = activeSlot && activeSlot.id === sl.id;
        const subTxt = sl.bookable
          ? (sl.rem_tables > 0 && sl.rem_counter > 0
            ? tx.slotBoth
            : (sl.rem_tables > 0 ? tx.slotTable : tx.slotCounterOnly(Number(seats.counter_max_party || 2))))
          : (sl.is_full ? tx.slotFull : (isEn ? tx.slotClosed : (sl.reason || tx.slotClosed)));
        return `
          <button type="button" class="dn-slot-btn${isOn ? " on" : ""}" data-dn-slot="${esc(sl.id)}" ${sl.bookable ? "" : "disabled"}>
            <span>${esc(pickItemLabel(sl))}</span>
            <span class="dn-slot-sub">${esc(subTxt)}</span>
          </button>`;
      }).join("");

      const maxParty = Number(seats.web_max_party || 8);
      const maxCounterParty = Number(seats.counter_max_party || 2);
      const hasCounterSeats = Number(seats.counter_max_seats || 0) > 0;
      const unitCap = Number(seats.table_unit_capacity || 4);
      const neededTables = Math.ceil(st.partySize / unitCap);
      const forceTable = !hasCounterSeats || st.partySize > maxCounterParty;

      const canTable = Boolean(activeSlot && activeSlot.rem_tables >= neededTables);
      const canCounter = Boolean(!forceTable && activeSlot && activeSlot.rem_counter >= st.partySize);

      if (forceTable) {
        st.seatPref = "table";
      } else if (st.seatPref === "counter" && !canCounter && canTable) {
        st.seatPref = "table";
      } else if (st.seatPref === "table" && !canTable && canCounter) {
        st.seatPref = "counter";
      }

      const seatInvalid = !activeSlot || (st.seatPref === "table" && !canTable) || (st.seatPref === "counter" && !canCounter) || (st.seatPref === "any" && !canTable && !canCounter);

      const seatUiHtml = forceTable
        ? `<div class="dn-fixed-seat">${esc(tx.fixedTable(neededTables))}${hasCounterSeats ? `<br><span style="font-size:0.7rem;color:#BAE6FD;">${esc(tx.fixedTableSub(maxCounterParty))}</span>` : ""}</div>`
        : `<div class="dn-seat-row">
             <button type="button" class="dn-chip${st.seatPref === "table" ? " on" : ""}" data-dn-seat="table" ${canTable ? "" : "disabled"}>${esc(tx.seatTable)}${canTable ? "" : esc(tx.seatFullTag)}</button>
             <button type="button" class="dn-chip${st.seatPref === "counter" ? " on" : ""}" data-dn-seat="counter" ${canCounter ? "" : "disabled"}>${esc(tx.seatCounter)}${canCounter ? "" : esc(tx.seatFullTag)}</button>
             <button type="button" class="dn-chip${st.seatPref === "any" ? " on" : ""}" data-dn-seat="any" ${(canTable || canCounter) ? "" : "disabled"}>${esc(tx.seatAny)}</button>
           </div>`;

      const seatWarnHtml = seatInvalid
        ? `<div class="dn-warn-inline">${esc(tx.seatWarn(st.partySize, d.store && d.store.tel || ""))}</div>`
        : "";

      const period = activeSlot ? activeSlot.period : "dinner";
      const availCourses = (cfg.courses || []).filter(function (c) { return !c.periods || c.periods.indexOf(period) >= 0; });
      const availDrinks = (cfg.drinks || []).filter(function (dr) { return !dr.periods || dr.periods.indexOf(period) >= 0; });

      if (!availCourses.some(function (c) { return c.id === st.courseId; })) {
        st.courseId = availCourses[0] ? availCourses[0].id : "seat_only";
      }
      if (!availDrinks.some(function (dr) { return dr.id === st.drinkId; })) {
        st.drinkId = availDrinks[0] ? availDrinks[0].id : "drink_none";
      }

      const curCourse = availCourses.find(function (c) { return c.id === st.courseId; }) || { price: 0 };
      const curDrink = availDrinks.find(function (dr) { return dr.id === st.drinkId; }) || { price: 0 };
      const estTotal = (Number(curCourse.price || 0) + Number(curDrink.price || 0)) * st.partySize;

      const menuBlockHtml = (availCourses.length > 1 || availDrinks.length > 1)
        ? `
          <label class="dn-lbl">${esc(tx.step4)}</label>
          <select class="dn-sel" id="dnCourseSel">
            ${availCourses.map(function (c) { return `<option value="${esc(c.id)}" ${c.id === st.courseId ? "selected" : ""}>${esc(pickItemLabel(c))}</option>`; }).join("")}
          </select>
          ${availDrinks.length > 1 ? `
            <label class="dn-lbl">${esc(tx.step5)}</label>
            <select class="dn-sel" id="dnDrinkSel">
              ${availDrinks.map(function (dr) { return `<option value="${esc(dr.id)}" ${dr.id === st.drinkId ? "selected" : ""}>${esc(pickItemLabel(dr))}</option>`; }).join("")}
            </select>` : ""}
          <div class="dn-est">${esc(estTotal > 0 ? tx.estTotal(estTotal, st.partySize) : tx.seatOnlyEst)}</div>`
        : `<div class="dn-est">${esc(tx.lunchSeatOnly)}</div>`;

      const monthOpts = [`<option value="">${esc(tx.bdayMonthNone)}</option>`];
      for (let m = 1; m <= 12; m++) {
        monthOpts.push(`<option value="${m}" ${String(st.bdayMonth) === String(m) ? "selected" : ""}>${esc(tx.bdayMonthFmt(m))}</option>`);
      }
      const dayOpts = [`<option value="">${esc(tx.bdayDayNone)}</option>`];
      for (let da = 1; da <= 31; da++) {
        dayOpts.push(`<option value="${da}" ${String(st.bdayDay) === String(da) ? "selected" : ""}>${esc(tx.bdayDayFmt(da))}</option>`);
      }

      const profBarHtml = st.hasSavedProfile
        ? `<div class="dn-prof-bar"><span>${esc(tx.savedNotice)}</span><button type="button" class="dn-prof-clr" id="btnDnClearProf">${esc(tx.clearProfile)}</button></div>`
        : "";

      const tsBlockHtml = d.turnstile_site_key
        ? (st.tsToken
            ? `<div id="dnTsStatus" style="margin-top:9px;font-size:0.74rem;color:#6EE7B7;font-weight:700;">${esc(tx.tsDone)}</div>`
            : `<div style="margin-top:9px;"><div id="dnTurnstileBox"></div><div id="dnTsStatus" style="font-size:0.71rem;color:#94A3B8;margin-top:3px;"></div></div>`)
        : "";

      formHtml = `
        <div class="dn-form" id="dnFormBox">
          <div class="dn-form-title">${esc(tx.formTitle(shortMd(st.visitDate)))}</div>
          <label class="dn-lbl">${esc(tx.step1)}</label>
          <div class="dn-slots">${slotsHtml}</div>

          <label class="dn-lbl">${esc(tx.step2(maxParty))}</label>
          <div class="dn-stepper">
            <button type="button" class="dn-sb" id="dnPartyMinus">−</button>
            <span class="dn-sv">${esc(tx.guestsUnit(st.partySize))}</span>
            <button type="button" class="dn-sb" id="dnPartyPlus">＋</button>
          </div>

          <label class="dn-lbl">${esc(tx.step3)}</label>
          ${seatUiHtml}
          ${seatWarnHtml}

          ${menuBlockHtml}
          ${profBarHtml}

          <label class="dn-lbl">${esc(tx.lblName)}</label>
          <input type="text" class="dn-in" id="dnGuestName" maxlength="40" placeholder="${esc(tx.phName)}" value="${esc(st.guestName)}" />

          <label class="dn-lbl">${esc(tx.lblPhone)}</label>
          <input type="tel" class="dn-in" id="dnPhone" maxlength="20" placeholder="${esc(tx.phPhone)}" value="${esc(st.phone)}" />

          <label class="dn-lbl">${esc(tx.lblEmail)}</label>
          <input type="email" class="dn-in" id="dnEmail" maxlength="120" placeholder="${esc(tx.phEmail)}" value="${esc(st.email)}" />

          <label class="dn-lbl">🎂 ${esc(tx.lblBday)}</label>
          <div class="dn-bday-row">
            <select class="dn-sel" id="dnBdayM">${monthOpts.join("")}</select>
            <select class="dn-sel" id="dnBdayD">${dayOpts.join("")}</select>
          </div>

          <label class="dn-lbl">${esc(tx.lblMemo)}</label>
          <textarea class="dn-ta" id="dnMemo" maxlength="200" placeholder="${esc(tx.phMemo)}">${esc(st.memo)}</textarea>

          ${tsBlockHtml}
          ${st.submitError ? `<div class="dn-err-msg">⚠️ ${esc(st.submitError)}</div>` : ""}

          <button type="button" class="dn-submit" id="btnDnSubmit" ${(st.submitting || seatInvalid) ? "disabled" : ""}>
            ${esc(st.submitting ? tx.submitting : (d.auto_confirm ? tx.submitConfirm : tx.submitPending))}
          </button>
        </div>`;
    }

    const badgeText = isEn
      ? `${formatCutoffLabel(cfg.min_days_before, cfg.cutoff_hour)} · ${formatAheadLabel(cfg.max_days_ahead)}`
      : `${formatCutoffLabel(cfg.min_days_before, cfg.cutoff_hour)}・${formatAheadLabel(cfg.max_days_ahead)}受付`;
    const autoNotice = buildAutoNoticeText(cfg, d.store);
    const schLegend = buildScheduleLegend(cfg.schedule);

    slot.innerHTML = `
      <div class="card dn-card" id="diningCard">
        <div class="dn-hdr">
          <span class="dn-title">${esc(tx.cardTitle)}</span>
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <span class="dn-badge">${esc(badgeText)}</span>
            <button type="button" class="btn-av-reload" id="btnDnReload" ${st.loading ? "disabled" : ""}>${st.loading ? "⏳" : "🔄"}</button>
          </span>
        </div>
        ${autoNotice ? `<div class="dn-notice">${esc(autoNotice)}</div>` : ""}
        ${buildMyBookingsHtml()}
        <div class="dn-nav">
          <button type="button" class="dn-nav-btn" id="dnPrevM" ${st.monthOffset <= 0 ? "disabled" : ""}>${esc(tx.prevM)}</button>
          <span class="dn-month-lbl">${esc(tx.monthFmt(vy, vm))}</span>
          <button type="button" class="dn-nav-btn" id="dnNextM" ${st.monthOffset >= maxOffset ? "disabled" : ""}>${esc(tx.nextM)}</button>
        </div>
        <div class="dn-legend">${esc(tx.legendBase)}${esc(schLegend)}</div>
        <div class="dn-grid">${cellsHtml}</div>
        ${formHtml}
      </div>`;

    const rBtn = document.getElementById("btnDnReload");
    if (rBtn) rBtn.onclick = function () { fetchData(true); };

    const pBtn = document.getElementById("dnPrevM");
    const nBtn = document.getElementById("dnNextM");
    if (pBtn) pBtn.onclick = function () { if (st.monthOffset > 0) { st.monthOffset -= 1; draw(); } };
    if (nBtn) nBtn.onclick = function () { if (st.monthOffset < maxOffset) { st.monthOffset += 1; draw(); } };

    slot.querySelectorAll("[data-dn-date]").forEach(function (el) {
      el.onclick = function () {
        st.visitDate = el.dataset.dnDate;
        st.slotId = "";
        st.lastSuccess = null;
        st.submitError = "";
        draw();
        setTimeout(function () {
          document.getElementById("dnFormBox")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 40);
      };
    });

    slot.querySelectorAll("[data-dn-slot]").forEach(function (el) {
      el.onclick = function () {
        if (el.disabled) return;
        st.slotId = el.dataset.dnSlot;
        st.submitError = "";
        draw();
      };
    });

    const pm = document.getElementById("dnPartyMinus");
    const pp = document.getElementById("dnPartyPlus");
    const maxP = Number((st.data.config && st.data.config.seats && st.data.config.seats.web_max_party) || 8);
    if (pm) pm.onclick = function () { st.partySize = Math.max(1, st.partySize - 1); draw(); };
    if (pp) pp.onclick = function () { st.partySize = Math.min(maxP, st.partySize + 1); draw(); };

    slot.querySelectorAll("[data-dn-seat]").forEach(function (el) {
      el.onclick = function () {
        if (el.disabled) return;
        st.seatPref = el.dataset.dnSeat;
        draw();
      };
    });

    const cSel = document.getElementById("dnCourseSel");
    if (cSel) cSel.onchange = function () { st.courseId = cSel.value; draw(); };
    const dSel = document.getElementById("dnDrinkSel");
    if (dSel) dSel.onchange = function () { st.drinkId = dSel.value; draw(); };

    const clrProfBtn = document.getElementById("btnDnClearProf");
    if (clrProfBtn) {
      clrProfBtn.onclick = function () {
        lsDel(PROFILE_KEY);
        st.guestName = "";
        st.phone = "";
        st.email = "";
        st.bdayMonth = "";
        st.bdayDay = "";
        st.hasSavedProfile = false;
        draw();
      };
    }

    const gn = document.getElementById("dnGuestName");
    const ph = document.getElementById("dnPhone");
    const em = document.getElementById("dnEmail");
    const bm = document.getElementById("dnBdayM");
    const bd = document.getElementById("dnBdayD");
    const mm = document.getElementById("dnMemo");
    if (gn) gn.oninput = function () { st.guestName = gn.value; };
    if (ph) ph.oninput = function () { st.phone = ph.value; };
    if (em) em.oninput = function () { st.email = em.value; };
    if (bm) bm.onchange = function () { st.bdayMonth = bm.value; };
    if (bd) bd.onchange = function () { st.bdayDay = bd.value; };
    if (mm) mm.oninput = function () { st.memo = mm.value; };

    const anotherBtn = document.getElementById("btnDnAnother");
    if (anotherBtn) {
      anotherBtn.onclick = function () {
        st.lastSuccess = null;
        st.visitDate = "";
        st.slotId = "";
        st.tsToken = "";
        draw();
      };
    }

    slot.querySelectorAll("[data-dn-cancel]").forEach(function (btn) {
      btn.onclick = function () {
        const bid = btn.dataset.dnCancel;
        const list = getMyBookings(st.slug);
        const rec = list.find(function (x) { return x.booking_id === bid; });
        if (!rec || !rec.cancel_token) return;
        const slotDisp = pickBookingText(rec, "slot_label", "slot_label_en");
        if (!window.confirm(tx.cancelConfirm(shortMd(rec.visit_date), slotDisp))) return;
        btn.disabled = true;
        btn.textContent = tx.canceling;
        fetch("/api/dining", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: st.slug,
            action: "guest_cancel",
            booking_id: bid,
            cancel_token: rec.cancel_token
          })
        })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res && res.ok) {
              const next = getMyBookings(st.slug).filter(function (x) { return x.booking_id !== bid; });
              saveMyBookings(st.slug, next);
              fetchData(true);
            } else {
              window.alert((res && res.error) || tx.cancelFail);
              draw();
            }
          })
          .catch(function () {
            window.alert(tx.commErr);
            draw();
          });
      };
    });

    const submitBtn = document.getElementById("btnDnSubmit");
    if (submitBtn) {
      submitBtn.onclick = function () {
        if (st.submitting) return;
        st.submitError = "";
        if (!st.guestName.trim()) {
          st.submitError = tx.errName;
          draw();
          return;
        }
        const pLen = st.phone.replace(/\D/g, "").length;
        if (pLen < 7 || pLen > 15) {
          st.submitError = tx.errPhone;
          draw();
          return;
        }
        if (st.data.turnstile_site_key && !st.tsToken) {
          st.submitError = tx.errTs;
          draw();
          return;
        }

        const birthdayStr = st.bdayMonth
          ? (st.bdayDay ? `${st.bdayMonth}月${st.bdayDay}日` : `${st.bdayMonth}月`)
          : "";

        st.submitting = true;
        draw();

        fetch("/api/dining", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: st.slug,
            action: "book",
            visit_date: st.visitDate,
            slot_id: st.slotId,
            party_size: st.partySize,
            seat_pref: st.seatPref,
            course_id: st.courseId,
            drink_id: st.drinkId,
            guest_name: st.guestName.trim(),
            phone: st.phone.trim(),
            email: st.email.trim(),
            birthday: birthdayStr,
            memo: st.memo.trim(),
            turnstile_token: st.tsToken
          })
        })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            st.submitting = false;
            if (res && res.ok && res.booking) {
              saveGuestProfile({
                guestName: st.guestName,
                phone: st.phone,
                email: st.email,
                bdayMonth: st.bdayMonth,
                bdayDay: st.bdayDay
              });
              st.hasSavedProfile = true;
              const cur = getMyBookings(st.slug);
              saveMyBookings(st.slug, [res.booking].concat(cur));
              st.lastSuccess = res.booking;
              st.memo = "";
              st.tsToken = "";
              fetchData(true);
            } else {
              st.submitError = (res && res.error) || tx.submitFail;
              st.tsToken = "";
              draw();
            }
          })
          .catch(function () {
            st.submitting = false;
            st.submitError = tx.submitNetErr;
            draw();
          });
      };
    }

    mountTurnstileIfNeeded();
  }

  window.BiyoriDining = {
    mount: function (opts) {
      injectStyles();
      activeMountOpts = opts || {};
      const nextSlug = String(opts.slug || "");
      st.lang = opts.lang === "en" ? "en" : "ja";
      if (st.slug !== nextSlug) {
        st.slug = nextSlug;
        st.loaded = false;
        st.loading = false;
        st.data = null;
        st.monthOffset = 0;
        st.visitDate = "";
        st.slotId = "";
        st.lastSuccess = null;
      }
      draw();
      if (!st.loaded && !st.loading) {
        fetchData(false);
      }
    },
    resetCache: resetCache
  };
})();