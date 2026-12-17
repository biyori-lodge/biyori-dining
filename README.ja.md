# biyori for Dining

**街の小さな個人カフェや食堂の灯りを、そっと支える予約と案内の道具。**

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](./LICENSE)
[![Deploy: Cloudflare Pages](https://img.shields.io/badge/Deploy-Cloudflare%20Pages-F38020?logo=cloudflare&logoColor=white)](https://pages.cloudflare.com/)
[![Zero Build](https://img.shields.io/badge/Build-Zero%20Build%20(Static%20HTML%2FJS)-10B981)](#5分で公開できる導入手順cloudflare-pages)
[![Live Demo](https://img.shields.io/badge/Demo-biyori--dining.pages.dev-D95A32)](https://biyori-dining.pages.dev/p/demo/?lang=ja)

[🇬🇧 English README (README.md)](./README.md)

---

## 🌐 ライブデモ

インストール不要・ブラウザからそのままお試しいただけます：

| モード | エリア | デモURL |
| :--- | :--- | :--- |
| **お客様スマホ PWA** | 日本フルスペック（鎌倉の食堂カフェ・気象庁警報＆祝日対応） | [日本語デモを開く](https://biyori-dining.pages.dev/p/demo/?lang=ja) / [English](https://biyori-dining.pages.dev/p/demo/?lang=en) |
| **お客様スマホ PWA** | 海外オートミニマル（ポートランドの小さなビストロ） | [海外デモを開く](https://biyori-dining.pages.dev/p/demo-global/?lang=en) |
| **物語・哲学ページ** | プロジェクトの奥付・本家との繋がり | [Aboutページを見る](https://biyori-dining.pages.dev/about/?lang=ja) / [English](https://biyori-dining.pages.dev/about/?lang=en) |

---

## 📸 スクリーンショット

<!-- デプロイ後に docs/ へスクショ画像を配置すると自動表示されます -->
<table>
  <tr>
    <th width="33%">日本店舗デモ（お客様スマホ）</th>
    <th width="33%">海外店舗デモ（ポートランド）</th>
    <th width="33%">店主管理画面＆E2EE常連カルテ</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/mobile-jp.png" alt="日本モバイルデモ" width="260" /></td>
    <td align="center"><img src="docs/mobile-global.png" alt="海外モバイルデモ" width="260" /></td>
    <td align="center"><img src="docs/owner-demo.png" alt="オーナー画面デモ" width="260" /></td>
  </tr>
</table>

---

## biyori for Dining が生まれた理由

雪山の小さな個人宿の灯りを守るために生まれた [**biyori**](https://github.com/biyori-lodge/biyori) の思想を、暮らしのすぐそばにある小さなカフェや食堂のために仕立て直した姉妹版です。

街の小さなお店は、お腹を満たすだけの場所ではなく、気負わず立ち寄れる **「日常の第2のダイニング」** です。けれど現場では、仕込みの手を止める電話予約や、1名ごとの送客手数料、星評価やSNS更新のプレッシャーが、一人の店主の肩に重くのしかかっています。

**biyori for Dining** は、お店の黒板の横にそっと置ける小さな道具を目指して作りました。

- **ホストとゲストは対等、仕組みは黒子。** 広告も、星評価も、クーポン合戦も、会員登録も、**送客手数料もゼロ**です。
- **書かない日は消える、ふらっと足が向く「ひと言」。** 忙しい日は書かなくて大丈夫。投稿がない日は枠ごと静かに消えるため義務感を生みません。仕込みの合間に10秒だけ書かれた店主の肉声に触れたとき、お客さまはふらっと足が向きます。
- **固定費ほぼ0円で、何年も続けられる軽さ。** ビルド不要の純HTML/CSS/JS＋Cloudflare Pages / KV。商用利用OKな MET Norway 気象プロキシを標準搭載し、AI機能は**デフォルトOFF**にしています。

---

## 主な機能と2つの画面

店舗JSON（`sites/<slug>.json`）を1枚置くだけで動き、日々の営業ルールやメニュー変更も店主のスマホからそのまま反映できます。

| パス | 役割 | 主な機能 |
| :--- | :--- | :--- |
| **`/p/{slug}/`** | **お客様スマホ用 PWA** | テーブル・カウンター席予約カレンダー、締切前オンラインキャンセル、店主のひと言、普段は1行に折りたたまれた天気予報（MET Norway）、お店へ＆端末内保存の1タップ帰宅ルート、公式LINEリンク、オフラインQR共有。 |
| **`/owner/{slug}/?k={token}`** | **店主の店舗管理＆10秒ひと言** | ログイン画面不要・専用QRをホーム画面に置くだけ。予約一覧＆コース別仕込み数集計、1タップ臨時休業・臨時営業切替、電話予約・貸切登録、**ゼロ知識E2EE常連カルテ同期**、スマホ完結の店舗設定、1タップ空席速報。 |
| **`/about/`** | **物語・哲学ページ** | 画面最下部の `Powered by biyori` から静かに開く奥付ページ。 |

### 厨房の現場にやさしい設計

- **サーバー側で中身を読めない「E2EE常連カルテ」（複数端末同期）：** 接客メモ・お誕生日・来店回数は、**スマホのブラウザ内で AES-256-GCM 暗号化**してから Cloudflare KV へ同期します。電話予約の下4桁サジェストや「通算〇回目・もうすぐお誕生日」バッジが複数スタッフのスマホ間で自動共有され、最終来店から3年経過した記録は自動整理されます（JSONバックアップ・復元・全消去対応）。
- **1タップで「臨時休業 ⇔ 臨時営業」：** オーナーカレンダーで日付や枠をタップするだけで、急な休業も、定休日の特別営業も即座にお客様画面へ反映されます。
- **日本／海外の自動最適化：** 日本国内の座標では気象庁の警報・注意報と日本の祝日を自動表示し、海外の座標では不要な日本向け表示をそっと省きます。国際電話番号（`+`付き・7〜15桁）にも対応しています。

---

## 5分で公開できる導入手順（Cloudflare Pages）

Node.js のビルド環境は不要です。

### 1. リポジトリをフォークして Cloudflare Pages へ接続

1. このリポジトリを GitHub でフォークします。
2. Cloudflare ダッシュボードから **Workers & Pages → 作成 → Pages → Git に接続** を選び、フォークしたリポジトリを指定します。
3. ビルド設定：
   - **フレームワーク プリセット:** `なし (None)`
   - **ビルド コマンド:** *（空欄）*
   - **ビルド出力ディレクトリ:** `/` *（または空欄）*
4. デプロイを実行します。

### 2. Cloudflare KV と暗号化キーを設定（必須）

1. Cloudflare ダッシュボードで KV Namespace を1つ作成します（例：`BIYORI_DINING_KV`）。
2. Pages プロジェクトの **設定 → バインディング → 追加 → KV Namespace** で以下を設定します：
   - **変数名（Variable name）:** `PENSION_NOTES` *（コード参照名のためこのまま指定してください）*
   - **KV Namespace:** 先ほど作成した Namespace を選択
3. **設定 → 変数とシークレット → 追加** から、32文字以上のランダムな秘密文字列を登録します：
   - **`BOOKING_ENC_KEY`** *（必須：予約時の個人情報や店舗別トークンを AES-256-GCM で暗号化保存するために使用）*
4. 設定を反映するため一度再デプロイし、`/p/demo/` または `/p/demo-global/` を開いて動作を確認します。

### 3. 自分のお店の設定ファイルを追加（`sites/<slug>.json`）

`sites/demo.json`（日本向け）または `sites/demo-global.json`（海外向け）をコピーして `sites/<店舗ID>.json` を作成・編集します。

- **専用アイコン（任意）：** 正方形 `512x512` の PNG を `sites/<slug>.png`（お客様用）・`sites/<slug>_owner.png`（店主用）に置くと自動適用されます。未配置の場合は標準アイコン（`/icon-512.png`）が使われます。
- **スマホからのリアルタイム設定変更：** デプロイ後は `/owner/<slug>/` の「⚙️ 店舗設定」から、店名・定休日・席数・時間帯・コース・飲み放題・英語表記をJSON編集なしでいつでも変更できます。

### 4. オーナー専用画面（`/owner/<slug>/`）の鍵を設定

1. 16文字以上のランダムな秘密トークンと、その SHA-256 ハッシュ値を生成します：
   ```bash
   python -c "import secrets, hashlib; t=secrets.token_urlsafe(18); print('Token:', t); print('SHA-256:', hashlib.sha256(t.encode()).hexdigest())"
   ```
2. **SHA-256 ハッシュ値の方だけ**を `sites/<slug>.json` の `"owner_token_hash"` に貼り付けて GitHub へ push します（*生のトークンは絶対にコミットしないでください*）。
3. 店主のスマホで `/owner/<slug>/?k=<秘密トークン>` を開き、**「ホーム画面に追加」** します。
4. スタッフと共有する際は、オーナー画面最下部の **「🔑 スタッフ共有用QR」** からその場で読み取らせられます（端末内で100%オフライン生成するため、秘密URLが外部サーバーへ送られることはありません）。

### 5. オプション連携（すべて任意）

無料枠のまま基本機能はすべて動きます。必要な機能だけ後から追加してください。

| 環境変数 | 必須 | 説明 |
| :--- | :---: | :--- |
| `BOOKING_ENC_KEY` | **必須** | 予約PII・店舗別トークン暗号化用のランダム秘密鍵（32文字以上）。 |
| `RESEND_API_KEY` | 任意 | [Resend](https://resend.com/) 経由でお客様への予約控えメール・店主への新着メール通知を有効化。 |
| `RESEND_FROM_EMAIL` | 任意 | Resend で認証済みの送信元メールアドレス（例：`booking@example.com`）。 |
| `TURNSTILE_SITE_KEY` | 任意 | お客様の予約フォームに Cloudflare Turnstile（ボット対策）を表示。 |
| `TURNSTILE_SECRET_KEY` | 任意 | `TURNSTILE_SITE_KEY` と対になるシークレットキー。 |
| `OWNER_TOKENS` | 任意 | `owner_token_hash` の代わりに環境変数でトークン管理したい場合のJSONマップ（例：`{"demo":"your-token"}`）。 |
| `GEMINI_MODEL_NAME` | 任意 | オーナー画面でAIをONにした際の利用モデル上書き（既定：`gemini-3.5-flash-lite`）。 |

- **LINE予約通知（任意）：** オーナー画面内の「💬 LINE予約通知」から、店舗ごとの Messaging API トークンとユーザーIDを暗号化登録できます。
- **AI下書き＆自動英訳（初期OFF・BYOK）：** 必要な店舗だけ、オーナー画面の「🤖 AI設定」からご自身の Gemini API キーを登録してONにできます。

---

## プライバシーとセキュリティ

- **追跡ゼロ：** アクセス解析（Google Analytics等）・広告・Cookie・会員登録は一切ありません。
- **ゼロ知識 E2EE 常連カルテ：** ブラウザ内の WebCrypto（AES-256-GCM）で暗号化してから同期するため、サーバー管理者でも顧客メモの中身は読めません。
- **予約PIIの暗号化＆14日自動消滅：** 予約時にお預かりした氏名・連絡先は KV 上で AES-256-GCM 暗号化され、**来店日から14日後に自動削除**されます。
- **完全オフラインQR生成：** お客様共有QRも、鍵付きのスタッフ共有QRもすべて純JSで端末内生成し、外部QRサービスへURLを送信しません。
- **帰宅先・前回入力は端末内のみ：** お客様の自宅ルートや入力補助データはスマホの `localStorage` にだけ保存されます。
- **検索エンジン非公開：** 既定で `X-Robots-Tag: noindex, nofollow` を返し、小さなお店を検索スパムから守ります。

---

## データ出典

- 気象予報（商用利用可・エッジキャッシュ経由）：[MET Norway Weather API](https://api.met.no/)
- 気象警報・注意報（日本国内）：気象庁（JMA）
- 日本の祝日データ：[Holidays JP API](https://holidays-jp.github.io/)

---

## 姉妹プロジェクト（原点）

- 🏔️ [**biyori**](https://github.com/biyori-lodge/biyori) — 雪山の小さな個人宿のための、天気と案内の道具（本家リポジトリ）。

---

## ライセンスと免責事項

**GNU Affero General Public License v3.0 (AGPL-3.0)** で公開しています（詳細は [LICENSE](./LICENSE) をご覧ください）。

**免責事項：** 本ソフトウェアは完全無料・無保証（**AS-IS**）で提供されます。小さな個人店への感謝から個人の余暇で生まれた道具のため、個別の導入代行や動作サポートは行っておりません。あなたの大切な行きつけのお店のために、どうぞ自由にフォーク・改変してお役立てください。