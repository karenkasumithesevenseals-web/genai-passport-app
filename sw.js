/**
 * sw.js … サービスワーカー（アプリの裏で動く小さなプログラム）
 *
 * 役割: アプリのファイルを端末に保存（キャッシュ）しておき、電波がなくても開けるようにする。
 *
 *   ネットにつながる → サーバーから最新のファイルを取って表示し、保存分も新しくする
 *   つながらない     → 保存しておいたファイルで表示する
 *
 * 更新のしかた: ファイルを変えて公開するときは、CACHE_NAME の番号を1つ上げる
 *   （古い保存分が消えて、新しいファイルが iPhone などに届く）。
 * このファイルは index.html から登録される。
 */
const CACHE_NAME = "genai-passport-cache-v1";

// 同じ住所（github.io）に別のアプリもあるので、消すのは自分の名前で始まる保存分だけ
const CACHE_PREFIX = "genai-passport-cache-";

// 電波がなくても使えるよう保存しておくファイルの一覧。
// ファイルを足したら、ここにも書き足す（run-sw-check.js が、足りない・ないファイルを見つける）
const CACHE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./logic.js",
  "./manifest.json",
  "./data/questions-ch1.js",
  "./data/questions-ch2.js",
  "./data/questions-ch3.js",
  "./data/questions-ch4.js",
  "./data/questions-ch5.js",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/apple-touch-icon.png"
];

// install（はじめて登録されたとき・新しい版になったとき）:
// 上の一覧のファイルをまとめて保存する。skipWaiting() で新しい版をすぐ使い始める
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CACHE_ASSETS)));
  self.skipWaiting();
});

// activate（新しい版が動き始めたとき）:
// このアプリの古い保存分を消す。clients.claim() で開いている画面もすぐ切り替える
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name)))
    )
  );
  self.clients.claim();
});

// ネットワーク優先。取れたら保存も新しくし、つながらないときだけ保存分を使う。
// 別のサイトへの通信と、取ってくる以外の通信は、何もせず素通しにする。
// no-cache は「ブラウザの一時保存を使わず、サーバーに問い合わせ直す」指定
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  if (new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
