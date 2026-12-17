// functions/api/weather.js
// 商用利用対応 気象予報プロキシ（MET Norway Locationforecast 2.0 + エッジキャッシュ）
// 既存の index.html / monitor.html と互換性のある daily / hourly JSON を返却する

const MET_NO_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact";
const MET_NO_UA = "BiyoriLodge/1.0 (https://github.com/biyori-lodge/biyori)";

const pad2 = (n) => String(n).padStart(2, "0");

function getUtcOffsetSeconds(lat, lon) {
  if (lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154) return 9 * 3600;
  return Math.round(lon / 15) * 3600;
}

function formatLocalParts(utcMs, offsetSec) {
  const d = new Date(utcMs + offsetSec * 1000);
  const y = d.getUTCFullYear();
  const mo = pad2(d.getUTCMonth() + 1);
  const da = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  return {
    ymd: `${y}-${mo}-${da}`,
    isoHour: `${y}-${mo}-${da}T${hh}:00`,
    hour: d.getUTCHours(),
    year: y,
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function calcSunriseSunsetLocal(lat, lon, year, month, day, offsetSec) {
  const dayStart = Date.UTC(year, month - 1, day);
  const yearStart = Date.UTC(year, 0, 1);
  const nDay = Math.floor((dayStart - yearStart) / 86400000) + 1;
  const lngHour = lon / 15.0;
  const latRad = (lat * Math.PI) / 180.0;
  const zenithCos = Math.cos((90.833 * Math.PI) / 180.0);
  const ymd = `${year}-${pad2(month)}-${pad2(day)}`;

  const solve = (isSunrise) => {
    const t = nDay + ((isSunrise ? 6.0 : 18.0) - lngHour) / 24.0;
    const mDeg = 0.9856 * t - 3.289;
    const mRad = (mDeg * Math.PI) / 180.0;
    let lDeg = (mDeg + 1.916 * Math.sin(mRad) + 0.02 * Math.sin(2 * mRad) + 282.634) % 360;
    if (lDeg < 0) lDeg += 360;
    const lRad = (lDeg * Math.PI) / 180.0;

    let raDeg = (Math.atan(0.91764 * Math.tan(lRad)) * 180) / Math.PI;
    raDeg = ((raDeg % 360) + 360) % 360;
    const lQuad = Math.floor(lDeg / 90) * 90;
    const raQuad = Math.floor(raDeg / 90) * 90;
    const raHours = (raDeg + (lQuad - raQuad)) / 15.0;

    const sinDec = 0.39782 * Math.sin(lRad);
    const cosDec = Math.cos(Math.asin(Math.max(-1, Math.min(1, sinDec))));
    const cosH = (zenithCos - sinDec * Math.sin(latRad)) / (cosDec * Math.cos(latRad));
    if (cosH > 1 || cosH < -1) return "";

    const hDeg = (Math.acos(cosH) * 180) / Math.PI;
    const hHours = (isSunrise ? 360 - hDeg : hDeg) / 15.0;
    const localT = hHours + raHours - 0.06571 * t - 6.622;
    let utHours = (localT - lngHour) % 24;
    if (utHours < 0) utHours += 24;
    let locHours = (utHours + offsetSec / 3600) % 24;
    if (locHours < 0) locHours += 24;
    const totalMin = Math.round(locHours * 60) % (24 * 60);
    return `${ymd}T${pad2(Math.floor(totalMin / 60))}:${pad2(totalMin % 60)}`;
  };

  try {
    return [solve(true), solve(false)];
  } catch (_) {
    return ["", ""];
  }
}

function metSymbolToWmo(symbolCode) {
  const base = String(symbolCode || "").trim().toLowerCase().replace(/_(day|night|polartwilight)$/, "");
  if (!base) return 3;
  if (base === "clearsky") return 0;
  if (base === "fair") return 1;
  if (base === "partlycloudy") return 2;
  if (base === "cloudy") return 3;
  if (base === "fog") return 45;
  if (base.includes("thunder")) return base.includes("heavy") ? 99 : 95;
  if (base.includes("snow") && !base.includes("sleet")) {
    if (base.includes("showers")) return base.includes("heavy") ? 86 : 85;
    if (base.includes("heavy")) return 75;
    if (base.includes("light")) return 71;
    return 73;
  }
  if (base.includes("sleet")) return base.includes("heavy") ? 73 : 71;
  if (base.includes("rain")) {
    if (base.includes("showers")) {
      if (base.includes("heavy")) return 82;
      if (base.includes("light")) return 80;
      return 81;
    }
    if (base.includes("heavy")) return 65;
    if (base.includes("light")) return 61;
    return 63;
  }
  return 3;
}

function estimateSnowCm(precipMm, tempC, symbolCode) {
  if (!(precipMm > 0)) return 0;
  const s = String(symbolCode || "").toLowerCase();
  const isSnow = s.includes("snow");
  const isSleet = s.includes("sleet");
  if (!isSnow && !isSleet && tempC > 0.5) return 0;
  const slr = isSleet || tempC >= 0 ? 0.6 : tempC >= -3 ? 1.0 : 1.3;
  return Math.round(precipMm * slr * 100) / 100;
}

function vectorMeanDeg(degs) {
  const valid = degs.filter((d) => Number.isFinite(d) && d >= 0 && d <= 360);
  if (!valid.length) return 0;
  let s = 0, c = 0;
  for (const d of valid) {
    const r = (d * Math.PI) / 180;
    s += Math.sin(r);
    c += Math.cos(r);
  }
  if (Math.abs(s) < 1e-9 && Math.abs(c) < 1e-9) return valid[0];
  return Math.round((((Math.atan2(s, c) * 180) / Math.PI + 360) % 360) * 10) / 10;
}

function pickDailyWmo(wmos) {
  if (!wmos.length) return 3;
  const sev = {
    99: 100, 96: 95, 95: 90, 75: 85, 86: 82, 73: 75, 85: 70, 71: 65, 77: 62,
    67: 80, 65: 78, 82: 76, 66: 72, 63: 60, 81: 58, 61: 50, 80: 48,
    57: 55, 56: 52, 55: 45, 53: 40, 51: 35, 48: 42, 45: 30, 3: 20, 2: 15, 1: 10, 0: 5,
  };
  const daytime = wmos.filter((x) => x.hour >= 9 && x.hour <= 18).map((x) => x.wmo);
  const pool = daytime.length ? daytime : wmos.map((x) => x.wmo);
  const wet = pool.filter((c) => (sev[c] || 0) >= 48);
  if (wet.length) return wet.reduce((a, b) => ((sev[b] || 0) > (sev[a] || 0) ? b : a), wet[0]);
  const cnt = new Map();
  for (const c of pool) cnt.set(c, (cnt.get(c) || 0) + 1);
  let best = pool[0], bestN = -1;
  for (const [c, n] of cnt.entries()) {
    if (n > bestN || (n === bestN && (sev[c] || 0) < (sev[best] || 0))) {
      best = c;
      bestN = n;
    }
  }
  return best;
}

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const lat = Number(reqUrl.searchParams.get("lat"));
  const lon = Number(reqUrl.searchParams.get("lon"));
  const eleRaw = reqUrl.searchParams.get("ele");
  const ele = eleRaw !== null && eleRaw !== "" && Number.isFinite(Number(eleRaw)) ? Math.round(Number(eleRaw)) : 0;

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return new Response(JSON.stringify({ error: "invalid_coords" }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const latR = Number(lat.toFixed(4));
  const lonR = Number(lon.toFixed(4));
  const cacheUrl = new URL(reqUrl.origin + "/api/weather");
  cacheUrl.searchParams.set("lat", String(latR));
  cacheUrl.searchParams.set("lon", String(lonR));
  cacheUrl.searchParams.set("ele", String(ele));
  const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });

  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  } catch (_) {}

  let metUrl = `${MET_NO_URL}?lat=${latR}&lon=${lonR}`;
  if (ele !== 0) metUrl += `&altitude=${ele}`;

  let metData = null;
  try {
    const res = await fetch(metUrl, {
      headers: { "User-Agent": MET_NO_UA, Accept: "application/json" },
      cf: { cacheTtl: 1800, cacheEverything: true },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    metData = await res.json();
  } catch (e) {
    return new Response(JSON.stringify({ error: "upstream_failed", detail: String(e) }), {
      status: 502,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const series = metData?.properties?.timeseries;
  if (!Array.isArray(series) || !series.length) {
    return new Response(JSON.stringify({ error: "empty_timeseries" }), {
      status: 502,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const offsetSec = getUtcOffsetSeconds(latR, lonR);
  const steps = [];
  for (const item of series) {
    const ms = Date.parse(item?.time);
    if (Number.isNaN(ms)) continue;
    const loc = formatLocalParts(ms, offsetSec);
    const dataObj = item.data || {};
    const inst = dataObj.instant?.details || {};
    const n1 = dataObj.next_1_hours;
    const n6 = dataObj.next_6_hours;
    const n12 = dataObj.next_12_hours;
    const sym = n1?.summary?.symbol_code || n6?.summary?.symbol_code || n12?.summary?.symbol_code || "";
    const temp = Number(inst.air_temperature ?? 0);
    const windDir = Number(inst.wind_from_direction ?? 0);
    const windSpd = Number(inst.wind_speed ?? 0);
    const hum = Number(inst.relative_humidity ?? 0);
    const wmo = metSymbolToWmo(sym);

    let pStep = 0, sStep = 0, stepKind = "0h";
    if (n1) {
      pStep = Number(n1.details?.precipitation_amount ?? 0);
      sStep = estimateSnowCm(pStep, temp, sym);
      stepKind = "1h";
    } else if (n6) {
      pStep = Number(n6.details?.precipitation_amount ?? 0);
      sStep = estimateSnowCm(pStep, temp, sym);
      stepKind = "6h";
    }

    steps.push({
      ms, ...loc, wmo, temp, windDir, windSpd, hum, pStep, sStep, stepKind,
      tMax6: n6?.details?.air_temperature_max,
      tMin6: n6?.details?.air_temperature_min,
    });
  }

  const hourly = {
    time: [],
    temperature_2m: [],
    precipitation: [],
    snowfall: [],
    precipitation_probability: [],
    weather_code: [],
  };

  const buckets = new Map();
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    hourly.time.push(s.isoHour);
    hourly.temperature_2m.push(Math.round(s.temp * 10) / 10);
    hourly.precipitation.push(Math.round(s.pStep * 100) / 100);
    hourly.snowfall.push(Math.round(s.sStep * 100) / 100);
    hourly.precipitation_probability.push(null);
    hourly.weather_code.push(s.wmo);

    if (!buckets.has(s.ymd)) {
      buckets.set(s.ymd, {
        year: s.year, month: s.month, day: s.day,
        temps: [], precip: 0, snow: 0, windDirs: [], windSpds: [], hums: [], wmos: [],
      });
    }
    const b = buckets.get(s.ymd);
    b.temps.push(s.temp);
    if (Number.isFinite(Number(s.tMax6))) b.temps.push(Number(s.tMax6));
    if (Number.isFinite(Number(s.tMin6))) b.temps.push(Number(s.tMin6));

    if (s.stepKind === "1h") {
      b.precip += s.pStep;
      b.snow += s.sStep;
    } else if (s.stepKind === "6h") {
      const prevMs = i > 0 ? steps[i - 1].ms : null;
      if (prevMs === null || s.ms - prevMs >= 5 * 3600000) {
        b.precip += s.pStep;
        b.snow += s.sStep;
      }
    }
    b.windDirs.push(s.windDir);
    b.windSpds.push(s.windSpd);
    b.hums.push(s.hum);
    b.wmos.push({ hour: s.hour, wmo: s.wmo });
  }

  const todayYmd = formatLocalParts(Date.now(), offsetSec).ymd;
  const daily = {
    time: [],
    weather_code: [],
    temperature_2m_max: [],
    temperature_2m_min: [],
    precipitation_sum: [],
    snowfall_sum: [],
    precipitation_probability_max: [],
    wind_speed_10m_max: [],
    wind_direction_10m_dominant: [],
    relative_humidity_2m_mean: [],
    sunrise: [],
    sunset: [],
  };

  for (const ymd of Array.from(buckets.keys()).sort()) {
    if (ymd < todayYmd) continue;
    const b = buckets.get(ymd);
    if (!b.temps.length) continue;
    const [sr, ss] = calcSunriseSunsetLocal(latR, lonR, b.year, b.month, b.day, offsetSec);
    const meanHum = b.hums.length ? b.hums.reduce((a, v) => a + v, 0) / b.hums.length : 0;

    daily.time.push(ymd);
    daily.weather_code.push(pickDailyWmo(b.wmos));
    daily.temperature_2m_max.push(Math.round(Math.max(...b.temps) * 10) / 10);
    daily.temperature_2m_min.push(Math.round(Math.min(...b.temps) * 10) / 10);
    daily.precipitation_sum.push(Math.round(b.precip * 10) / 10);
    daily.snowfall_sum.push(Math.round(b.snow * 10) / 10);
    daily.precipitation_probability_max.push(null);
    daily.wind_speed_10m_max.push(Math.round((b.windSpds.length ? Math.max(...b.windSpds) : 0) * 10) / 10);
    daily.wind_direction_10m_dominant.push(vectorMeanDeg(b.windDirs));
    daily.relative_humidity_2m_mean.push(Math.round(meanHum));
    daily.sunrise.push(sr);
    daily.sunset.push(ss);
  }

  const response = new Response(
    JSON.stringify({
      source: "met.no",
      utc_offset_seconds: offsetSec,
      hourly,
      daily,
    }),
    {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=1800",
      },
    }
  );

  try {
    context.waitUntil(caches.default.put(cacheKey, response.clone()));
  } catch (_) {}

  return response;
}