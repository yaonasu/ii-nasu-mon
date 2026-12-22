# 第三者ライセンス（Third-Party Licenses）

対象アプリ：なす問（汎用版）（開発元：八百茄子）  
最終確認日：2026年12月22日

本アプリの本番配布物（`dist/`）に含まれる第三者ライブラリ、外部読み込みフォント、および画像・アイコン素材について、確認済みのバージョン・著作権表示・ライセンス情報を記載します。

本アプリ本体（独自ソースコード等）の利用条件は `TERMS.md`（GitHub Pages 公開時は `TERMS.txt`）を参照してください。各第三者著作物については、それぞれのライセンスが優先されます。

---

## 1. 本番配布物（`dist/`）に含まれるライブラリ

以下はビルド後のブラウザ実行用ファイル（`dist/assets/*.js`, `dist/assets/*.css`, `dist/workbox-*.js`）に実際に含まれる直接依存・間接依存パッケージです。バージョンおよびライセンス全文は `node_modules` 内の `package.json` および `LICENSE` ファイルから直接確認しています。

| パッケージ名 | バージョン | ライセンス | 用途 |
| --- | --- | --- | --- |
| `react` | `19.3.1` | MIT | UIライブラリ |
| `react-dom` | `19.3.1` | MIT | DOMレンダリング |
| `scheduler` | `0.28.0` | MIT | `react-dom` の間接依存（スケジューラ） |
| `lucide-react` | `0.546.0` | ISC（一部 Feather 由来 MIT） | UIアイコン |
| `tailwindcss` | `4.3.5` | MIT | CSS生成（`dist/assets/*.css` に出力） |
| `workbox-window` | `7.4.1` | MIT | Service Worker 登録補助 |
| `workbox-core` | `7.4.1`（※） | MIT | Workbox 共通処理 |
| `workbox-precaching` | `7.4.1`（※） | MIT | 事前キャッシュ |
| `workbox-routing` | `7.4.1`（※） | MIT | ルーティング |
| `workbox-strategies` | `7.4.1`（※） | MIT | キャッシュ戦略 |
| `workbox-expiration` | `7.4.1`（※） | MIT | キャッシュ期限管理 |
| `workbox-cacheable-response` | `7.4.1`（※） | MIT | キャッシュ対象判定 |
| `idb` | `7.1.1` | ISC | `workbox-expiration` の間接依存（IndexedDBラッパー） |

※`workbox-*` のインストール済みパッケージバージョンは `7.4.1` です。生成された `dist/workbox-*.js` 内に埋め込まれたモジュール識別子には `7.4.0` と出力されます。

---

### react (19.3.1) / react-dom (19.3.1) / scheduler (0.28.0)

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### lucide-react (0.546.0)

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2023 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2025.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The MIT License (MIT) (for portions derived from Feather)

Copyright (c) 2013-2023 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### tailwindcss (4.3.5)

```text
MIT License

Copyright (c) Tailwind Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### workbox-window / workbox-core / workbox-precaching / workbox-routing / workbox-strategies / workbox-expiration / workbox-cacheable-response (7.4.1 / bundle id: 7.4.0)

```text
Copyright 2018 Google LLC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### idb (7.1.1)

```text
ISC License (ISC)

Copyright (c) 2016, Jake Archibald <jaffathecake@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

---

## 2. 開発・ビルド・プレビュー専用依存（`dist/` 非同梱）

以下は開発・ビルド・テスト・ローカル／プレビュー用サーバーでのみ使用され、GitHub Pages 向けの静的配布物（`dist/`）には含まれません。

| パッケージ名 | バージョン | ライセンス | 用途 |
| --- | --- | --- | --- |
| `vite` | `8.3.8` | MIT | ビルドツール |
| `@vitejs/plugin-react` | `6.3.0` | MIT | Vite React プラグイン |
| `@tailwindcss/vite` | `4.3.5` | MIT | Vite Tailwind CSS プラグイン |
| `vite-plugin-pwa` | `2.0.0` | MIT | PWA マニフェスト・SW 生成 |
| `workbox-build` | `7.4.1` | MIT | Service Worker ビルド生成 |
| `vitest` | `5.1.1` | MIT | 単体テストランナー |
| `typescript` | `7.0.2` | Apache-2.0 | 型チェック |
| `tsx` | `4.23.15` | MIT | 開発サーバー実行（`server.ts`） |
| `express` | `4.22.3` | MIT | プレビュー／ローカル用サーバー（`server.ts`） |
| `fake-indexeddb` | `6.2.9` | Apache-2.0 | テスト用 IndexedDB モック |
| `@types/express` | `4.17.25` | MIT | TypeScript 型定義 |
| `@types/node` | `22.20.5` | MIT | TypeScript 型定義 |
| `@types/react` | `19.3.0` | MIT | TypeScript 型定義 |
| `@types/react-dom` | `19.3.0` | MIT | TypeScript 型定義 |

---

## 3. 外部読み込みフォント（ローカル未同梱）

`index.html` から Google Fonts CDN 経由で読み込んでいます。フォントファイル本体は本リポジトリおよび `dist/` には同梱していません。

| フォント名 | 提供元 | ライセンス | 確認状況 |
| --- | --- | --- | --- |
| `Noto Sans JP` | Google Fonts（Google / Adobe 共同開発） | SIL Open Font License 1.1 (OFL-1.1) | 公開ライセンス種別を確認済み。最新の著作権表記・OFL全文・予約フォント名は公式リポジトリを参照してください。 |
| `Zen Maru Gothic` | Google Fonts | SIL Open Font License 1.1 (OFL-1.1) | 公開ライセンス種別を確認済み。最新の著作権表記・OFL全文・予約フォント名は公式リポジトリを参照してください。 |

---

## 4. 画像・PWAアイコン素材（`public/`）

以下の画像ファイルは本アプリに同梱されています。既存のファイル内容・サイズは変更していません。

| ファイルパス | サイズ / MD5 | 用途 | 出所・利用条件 |
| --- | --- | --- | --- |
| `public/assets/aistudio/image_49c0ae57.png` | 804×451 / `ad095970974a523a2b0d66ad7ee0e808` | トップ画面メインビジュアル | 利用者添付画像。生成ツール・元素材の権利関係および公開／再配布条件の詳細はワークスペース内情報だけでは特定できないため、**未確認**（利用者にて確認推奨）。 |
| `public/assets/aistudio/___91ac5eb5.png` | 1024×1024 / `1fb4e717ceacab2e66bac67430d86e10` | ヘッダー用アプリアイコン | 出所（AI生成・外部素材・自作の別）および利用条件はワークスペース内情報だけでは特定できないため、**未確認**（利用者にて確認推奨）。 |
| `public/apple-touch-icon.png` | 180×180 / `5ee9a3faa03c08a2cd27c87209503158` | iOS ホーム画面アイコン | 同上（**未確認**・利用者にて確認推奨）。 |
| `public/pwa-192x192.png` | 192×192 / `1f43636328d915e691a4136df8df12af` | PWA アイコン (192px) | 同上（**未確認**・利用者にて確認推奨）。 |
| `public/pwa-512x512.png` | 512×512 / `b4e3c85e7d25b2e66874185d75a9d15e` | PWA アイコン (512px) | 同上（**未確認**・利用者にて確認推奨）。 |
| `public/pwa-maskable-512x512.png` | 512×512 / `b4e3c85e7d25b2e66874185d75a9d15e` | PWA Maskable アイコン（`pwa-512x512.png` と同一バイナリ） | 同上（**未確認**・利用者にて確認推奨）。 |
