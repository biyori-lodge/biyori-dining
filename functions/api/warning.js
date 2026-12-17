// functions/api/warning.js
// 気象庁 令和8年(r8)形式の防災気象情報（警報・危険警報・特別警報・注意報）対応

const JMA_WARNING_CODE_MAP = {
  // レベル5 特別警報
  "32": ["暴風雪特別警報", "special"],
  "33": ["大雨特別警報", "special"],
  "35": ["暴風特別警報", "special"],
  "36": ["大雪特別警報", "special"],
  "37": ["波浪特別警報", "special"],
  "38": ["高潮特別警報", "special"],
  "39": ["土砂災害特別警報", "special"],
  // レベル4 危険警報（令和8年新設）
  "43": ["大雨危険警報", "danger"],
  "48": ["高潮危険警報", "danger"],
  "49": ["土砂災害危険警報", "danger"],
  // レベル3 警報
  "02": ["暴風雪警報", "warning"],
  "03": ["大雨警報", "warning"],
  "04": ["洪水警報", "warning"],
  "05": ["暴風警報", "warning"],
  "06": ["大雪警報", "warning"],
  "07": ["波浪警報", "warning"],
  "08": ["高潮警報", "warning"],
  "09": ["土砂災害警報", "warning"],
  // レベル2 注意報
  "10": ["大雨注意報", "advisory"],
  "12": ["大雪注意報", "advisory"],
  "13": ["風雪注意報", "advisory"],
  "14": ["雷注意報", "advisory"],
  "15": ["強風注意報", "advisory"],
  "16": ["波浪注意報", "advisory"],
  "17": ["融雪注意報", "advisory"],
  "18": ["洪水注意報", "advisory"],
  "19": ["高潮注意報", "advisory"],
  "20": ["濃霧注意報", "advisory"],
  "21": ["乾燥注意報", "advisory"],
  "22": ["なだれ注意報", "advisory"],
  "23": ["低温注意報", "advisory"],
  "24": ["霜注意報", "advisory"],
  "25": ["着氷注意報", "advisory"],
  "26": ["着雪注意報", "advisory"],
  "27": ["その他の注意報", "advisory"],
  "29": ["土砂災害注意報", "advisory"],
};

const LEVEL_RANK = { none: 0, advisory: 1, warning: 2, danger: 3, special: 4 };
const INACTIVE_STATUSES = new Set(["", "解除", "発表警報・注意報はなし"]);

function getJstHm() {
  const jst = new Date(Date.now() + 9 * 3600 * 1000);
  const hh = String(jst.getUTCHours()).padStart(2, "0");
  const mm = String(jst.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const officeCode = String(url.searchParams.get("office") || "").trim();
  const cityCode = String(url.searchParams.get("city") || "").trim();
  const cityName = String(url.searchParams.get("name") || "").trim();

  const res = {
    ok: false,
    city_name: cityName,
    office_code: officeCode,
    city_code: cityCode,
    level: "none",
    items: [],
    report_hm: "",
    checked_hm: "",
  };

  const jsonResp = (body, maxAge = 300) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${maxAge}`,
      },
    });

  if (!/^\d{6}$/.test(officeCode) || !/^\d{7}$/.test(cityCode)) {
    return jsonResp(res, 60);
  }

  const officeCandidates = [officeCode];
  if (!officeCode.endsWith("0000")) {
    officeCandidates.push(`${officeCode.slice(0, 2)}0000`);
    if (officeCode.startsWith("46")) {
      officeCandidates.push("460100");
    }
  }

  let payload = null;
  for (const oc of officeCandidates) {
    try {
      const r = await fetch(
        `https://www.jma.go.jp/bosai/warning/data/r8/${oc}.json`,
        {
          headers: { "User-Agent": "Mozilla/5.0 (Biyori-Warning/2.0)" },
          cf: { cacheTtl: 300, cacheEverything: true },
        }
      );
      if (!r.ok) continue;
      const data = await r.json();
      if (Array.isArray(data) && data.length > 0) {
        payload = data;
        break;
      }
    } catch (_) {
      continue;
    }
  }

  if (!Array.isArray(payload)) {
    return jsonResp(res, 60);
  }

  res.ok = true;
  res.checked_hm = getJstHm();

  const activeItems = [];
  const seenCodes = new Set();
  let latestReportIso = "";

  for (const report of payload) {
    if (!report || typeof report !== "object") continue;
    const repDt = String(report.reportDatetime || "").trim();
    if (repDt && repDt > latestReportIso) {
      latestReportIso = repDt;
    }

    const warnObj =
      report.warning && typeof report.warning === "object"
        ? report.warning
        : report;
    const c20Items = Array.isArray(warnObj.class20Items)
      ? warnObj.class20Items
      : [];

    for (const area of c20Items) {
      if (!area || typeof area !== "object") continue;
      if (String(area.areaCode || "").trim() !== cityCode) continue;

      const kinds = Array.isArray(area.kinds) ? area.kinds : [];
      for (const k of kinds) {
        if (!k || typeof k !== "object") continue;
        const status = String(k.status || "").trim();
        const rawCode = String(k.code || "").trim();
        if (!rawCode || INACTIVE_STATUSES.has(status)) continue;

        const wCode = rawCode.padStart(2, "0");
        if (
          wCode === "00" ||
          seenCodes.has(wCode) ||
          !JMA_WARNING_CODE_MAP[wCode]
        ) {
          continue;
        }
        seenCodes.add(wCode);
        const [wName, wLevel] = JMA_WARNING_CODE_MAP[wCode];
        activeItems.push({ code: wCode, name: wName, level: wLevel });
        if (LEVEL_RANK[wLevel] > LEVEL_RANK[res.level]) {
          res.level = wLevel;
        }
      }
    }
  }

  const mDt = latestReportIso.match(/(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
  if (mDt) {
    res.report_hm = `${Number(mDt[2])}/${Number(mDt[3])} ${mDt[4]}`;
  }

  activeItems.sort(
    (a, b) =>
      (LEVEL_RANK[b.level] - LEVEL_RANK[a.level]) ||
      a.code.localeCompare(b.code)
  );
  res.items = activeItems;

  return jsonResp(res, 300);
}