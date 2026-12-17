# biyori for Dining

**A quiet, commission-free booking & daily board for small independent cafes and diners.**

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](./LICENSE)
[![Deploy: Cloudflare Pages](https://img.shields.io/badge/Deploy-Cloudflare%20Pages-F38020?logo=cloudflare&logoColor=white)](https://pages.cloudflare.com/)
[![Zero Build](https://img.shields.io/badge/Build-Zero%20Build%20(Static%20HTML%2FJS)-10B981)](#5-minute-deployment-cloudflare-pages)
[![Live Demo](https://img.shields.io/badge/Demo-biyori--dining.pages.dev-D95A32)](https://biyori-dining.pages.dev/p/demo/?lang=en)

[🇯🇵 日本語版 README はこちら (README.ja.md)](./README.ja.md)

---

## 🌐 Live Demo

Try it directly in your browser — no installation or sign-up required:

| Mode | Region | Demo Link |
| :--- | :--- | :--- |
| **Guest Mobile PWA** | Japan Full-Spec (Kamakura Cafe, JMA Warnings + Holidays) | [Open JP Demo](https://biyori-dining.pages.dev/p/demo/?lang=en) / [日本語](https://biyori-dining.pages.dev/p/demo/?lang=ja) |
| **Guest Mobile PWA** | Global Auto-Minimal (Portland Bistro) | [Open Global Demo](https://biyori-dining.pages.dev/p/demo-global/?lang=en) |
| **Colophon / Story** | Philosophy & Sister Relationship | [Read About Page](https://biyori-dining.pages.dev/about/?lang=en) / [日本語](https://biyori-dining.pages.dev/about/?lang=ja) |

---

## 📸 Screenshots

<!-- Place screenshots in docs/ after deployment to display them automatically -->
<table>
  <tr>
    <th width="33%">Japan Storefront (Mobile)</th>
    <th width="33%">Global Storefront (Portland)</th>
    <th width="33%">Owner Board &amp; E2EE CRM</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/mobile-jp.png" alt="Japan Mobile Demo" width="260" /></td>
    <td align="center"><img src="docs/mobile-global.png" alt="Global Mobile Demo" width="260" /></td>
    <td align="center"><img src="docs/owner-demo.png" alt="Owner Board Demo" width="260" /></td>
  </tr>
</table>

---

## Why biyori for Dining?

Born as a sister edition to [**biyori**](https://github.com/biyori-lodge/biyori) — originally built to help small family-run mountain lodges stay open — **biyori for Dining** brings the same subtractive design to independent neighborhood cafes, bistros, and diners.

A beloved local spot is more than a place to eat; it is an **everyday second dining room**. Yet behind the counter, solo owners quietly carry ringing phones during prep, per-seat portal commissions, and the exhaustion of star ratings and social media algorithms.

**biyori for Dining** is a small, quiet tool designed to sit beside the shop's chalkboard:

- **Hosts and guests as equals; technology stays backstage.** No ads, no star ratings, no coupon wars, no user accounts, and **zero commission per seat**.
- **A chalkboard note that vanishes on busy days.** If an owner is too busy to post, the note box disappears completely — zero guilt, zero stale feeds. When they do post a 10-second update, regulars naturally feel drawn to drop by.
- **Built to run for years at near-zero cost.** Pure static HTML/CSS/JS + Cloudflare Pages Functions & KV. No build pipeline, commercial-friendly weather via MET Norway, and AI features stay **OFF by default**.

---

## Features & Views

A single JSON file (`sites/<slug>.json`) powers the entire storefront — and owners can fine-tune hours, seats, slots, and menus straight from their phone:

| Path | Role | Highlights |
| :--- | :--- | :--- |
| **`/p/{slug}/`** | **Guest Mobile PWA** | Table & counter booking calendar, instant online cancellation (before cutoff), today's host note, 1-line folded local weather (MET Norway), 1-tap directions to the shop & back home (saved on-device only), official LINE link, and offline QR sharing. |
| **`/owner/{slug}/?k={token}`** | **Owner Board & 10-Sec Note** | No login screens — bookmark a private QR once. Manage bookings, prep totals by course, 1-tap special open/closed days, phone/walk-in & private buyout (`charter`) entry, **zero-knowledge E2EE regular guest notes**, live store settings, and 1-tap seat-availability flashes. |
| **`/about/`** | **Colophon / Story** | Minimal project philosophy page linked quietly from `Powered by biyori`. |

### Thoughtful Details for Real Kitchens

- **Zero-Knowledge E2EE Regular Guest Notes (Multi-Device Sync):** Owner-side customer notes, birthdays, and visit counts are encrypted **inside the browser using AES-256-GCM** (key derived from the owner's private token) before syncing to Cloudflare KV. The server stores opaque ciphertext only and cannot read it. Inactive records auto-prune after 3 years, with 1-tap JSON backup/restore.
- **1-Tap Special Open / Temporary Closure:** Tap any date or time slot on the owner calendar to temporarily close a busy service — or open a regular holiday for a special event.
- **Automatic Regional Adaptation:** Inside Japan, JMA weather warnings and Japanese public holidays activate automatically. Outside Japan, they step aside cleanly and international phone numbers (`+` country codes, 7–15 digits) work out of the box.

---

## 5-Minute Deployment (Cloudflare Pages)

No Node.js build pipeline is needed.

### 1. Fork & Connect to Cloudflare Pages

1. Fork this repository on GitHub.
2. In the Cloudflare Dashboard, go to **Workers & Pages → Create → Pages → Connect to Git** and select your forked repository.
3. Build settings:
   - **Framework preset:** `None`
   - **Build command:** *(leave empty)*
   - **Build output directory:** `/` *(or leave empty)*
4. Deploy.

### 2. Bind Cloudflare KV & Encryption Secret (Required)

1. Create a KV namespace in Cloudflare Dashboard (e.g., `BIYORI_DINING_KV`).
2. Go to your Pages project → **Settings → Bindings → Add → KV namespace**:
   - **Variable name:** `PENSION_NOTES` *(keep this exact binding name)*
   - **KV namespace:** select the namespace you created
3. Go to **Settings → Variables and Secrets → Add** and set a strong random secret (32+ chars):
   - **`BOOKING_ENC_KEY`** *(Required — encrypts temporary booking PII at rest with AES-256-GCM)*
4. Redeploy once so the binding and secret take effect. Open `/p/demo/` or `/p/demo-global/` to verify.

### 3. Add Your Shop (`sites/<slug>.json`)

Duplicate `sites/demo.json` (Japan) or `sites/demo-global.json` (Worldwide) to `sites/<your-slug>.json` and customize:

```json
{
  "business_type": "dining",
  "name": "Neighborhood Cafe Biyori",
  "name_en": "Neighborhood Cafe Biyori",
  "app_short_name": "Cafe Biyori",
  "area_name": "Portland, OR",
  "area_name_en": "Portland, OR",
  "address": "123 Maple St, Portland, OR",
  "lat": 45.5231,
  "lon": -122.6765,
  "tel": "",
  "email": "",
  "homepage_url": "[https://example.com](https://example.com)",
  "note_title": "Owner's Note",
  "note_title_en": "Owner's Note",
  "owner_token_hash": "",
  "mobile_options": {
    "ja_show_tel": false,
    "show_qr_card": true,
    "show_en_toggle": true
  },
  "jma_area": {},
  "dining_info": {
    "enabled": true,
    "auto_confirm": true,
    "min_days_before": 1,
    "cutoff_hour": 24,
    "max_days_ahead": 30,
    "seats": {
      "counter_max_seats": 6,
      "counter_max_party": 2,
      "table_max_units": 4,
      "table_unit_capacity": 4,
      "web_max_party": 8
    }
  }
}
```

- **Custom PWA icons (optional):** Place square `512x512` PNGs at `sites/<slug>.png` (guests) and `sites/<slug>_owner.png` (owner). Otherwise `biyori for Dining` falls back to `/icon-512.png`.
- **Edit live from your phone:** Once deployed, store info, closed weekdays, seats, time slots, and courses can also be updated directly inside `/owner/<slug>/` without touching JSON again.

### 4. Set Up Owner Access (`/owner/<slug>/`)

1. Generate a random secret token (at least 16 characters) and compute its SHA-256 hex digest:
   ```bash
   python -c "import secrets, hashlib; t=secrets.token_urlsafe(18); print('Token:', t); print('SHA-256:', hashlib.sha256(t.encode()).hexdigest())"
   ```
2. Paste the **SHA-256 hash** into `"owner_token_hash"` in `sites/<slug>.json` and push to GitHub *(never commit the raw secret token)*.
3. Open `/owner/<slug>/?k=<your-secret-token>` on the owner's smartphone and tap **Add to Home Screen**.
4. To share access with trusted staff, open **Staff QR** at the bottom of the owner board — the QR is rendered 100% locally in the browser and never sent to any external service.

### 5. Optional Integrations (All Strictly Optional)

`biyori for Dining` works cleanly out of the box with zero paid APIs. Add these only if needed:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `BOOKING_ENC_KEY` | **Yes** | Random 32+ char secret for AES-256-GCM encryption of temporary booking PII & encrypted per-store keys. |
| `RESEND_API_KEY` | No | Sends confirmation emails to guests and new-booking alerts to the owner via [Resend](https://resend.com/). |
| `RESEND_FROM_EMAIL` | No | Verified sender address used with Resend (e.g., `booking@yourdomain.com`). |
| `TURNSTILE_SITE_KEY` | No | Enables Cloudflare Turnstile bot protection on the guest booking form. |
| `TURNSTILE_SECRET_KEY` | No | Secret key paired with `TURNSTILE_SITE_KEY`. |
| `OWNER_TOKENS` | No | Optional JSON map (e.g., `{"demo":"your-token"}`) to manage owner tokens via env vars instead of `owner_token_hash`. |
| `GEMINI_MODEL_NAME` | No | Overrides default Gemini model (`gemini-3.5-flash-lite`) when an owner enables BYOK AI in the owner UI. |

- **LINE Booking Notifications (Optional):** Owners can enter their own LINE Messaging API Channel Access Token & User ID inside `/owner/<slug>/` (stored encrypted in KV via `BOOKING_ENC_KEY`).
- **BYOK AI Drafts & Auto-Translation (OFF by Default):** Owners can optionally register their own Gemini API key inside `/owner/<slug>/` to enable 3-option note drafts and Japanese→English menu/note translation.

---

## Privacy & Security

- **Zero tracking:** No Google Analytics, no ad pixels, no cookies, no user accounts.
- **Zero-knowledge E2EE regular guest notes:** Encrypted client-side with WebCrypto AES-256-GCM using a key derived from the owner token; the edge server never sees plaintext customer memos.
- **Short-lived encrypted booking PII:** Guest contact details are encrypted with AES-256-GCM at rest in KV and automatically expire **14 days after the visit date**.
- **100% offline QR generation:** Both guest share QRs and private staff-onboarding QRs are generated locally in pure JavaScript — secret URLs never leave the device.
- **On-device guest convenience:** Saved "Route Home" destinations and guest autofill details stay strictly inside the guest's own `localStorage`.
- **Search-engine opt-out:** All storefront pages send `X-Robots-Tag: noindex, nofollow` by default.

---

## Data Credits

- Weather Forecast (Commercial-friendly, edge-cached proxy): [MET Norway Weather API](https://api.met.no/)
- Japan Weather Warnings: Japan Meteorological Agency (JMA)
- Japan Public Holidays: [Holidays JP API](https://holidays-jp.github.io/)

---

## Sister Project

- 🏔️ [**biyori**](https://github.com/biyori-lodge/biyori) — The original quiet weather & info companion for small independent mountain lodges.

---

## License & Disclaimer

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see the [LICENSE](./LICENSE) file for details.

**Disclaimer:** This software is provided completely free and **AS-IS**, without warranty of any kind. Because this is a personal project born out of gratitude for small independent shops, individual installation assistance or technical support is not provided. Feel free to fork and adapt it for your favorite neighborhood spot.