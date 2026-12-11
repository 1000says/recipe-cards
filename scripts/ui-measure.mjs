// 画面の見やすさを、描画した後の値で測る（ui3 の比較用・docs/ui3-proposal.md）。
// 手元の Google Chrome（ヘッドレス）を DevTools プロトコルで動かす。依存パッケージなし。
//
// 使い方:
//   node scripts/ui-measure.mjs <名前>=<URL>[@<リンクの正規表現>] ... [--width 360] [--out tests/ui3]
//   URL が https://recipe-cards.alook-gws.workers.dev/ で始まり --local を付けたときは、
//   手元の src/worker.js の応答を返す（未デプロイの版を測る）。
//   @<正規表現> を付けると、開いたページの中で正規表現に合う最初のリンクへ進んでから測る
//   （トップページからレシピの 1 ページへ進む用）。
// 出力: <out>/measure-<幅>[-dark][-<tag>].json と、各ページのスクリーンショット <out>/<名前>-<幅>[-dark].png
// 測るもの（どれも画面に描かれた要素だけ・文字数で重み付け）:
//   文字の大きさの中央値と 14px 未満の割合／本文の行間（文字の大きさとの比）／
//   文字と実際の背景のコントラスト（WCAG の式・4.5:1 未満の割合と最小値）／
//   当たり（操作部品）の大きさ 44px・24px 未満の数／最初の 1 画面に入る文字数と操作部品の数／
//   上下に固定された帯が画面を覆う割合／本文の左右の余白／メニューの置き場所。

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ORIGIN = "https://recipe-cards.alook-gws.workers.dev";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const width = Number(opt("--width", "360"));
const height = Number(opt("--height", "740"));
const scheme = opt("--scheme", "light");
const out = join(ROOT, opt("--out", "tests/ui3"));
const local = args.includes("--local");
const targets = args
  .filter((a) => !a.startsWith("--") && /^[\w-]+=/.test(a))
  .map((a) => {
    const [name, rest] = [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)];
    const at = rest.indexOf("@");
    return at > 0 ? { name, url: rest.slice(0, at), follow: rest.slice(at + 1) } : { name, url: rest };
  });
if (!targets.length) {
  console.error("測るページを <名前>=<URL> で渡す");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

// プロキシ（サンドボックスの外向きの経路）。資格情報は Fetch.authRequired で返し、表示しない。
const proxyEnv = process.env.HTTPS_PROXY || process.env.https_proxy || "";
let proxy = null;
if (proxyEnv) {
  const u = new URL(proxyEnv);
  proxy = { server: `${u.hostname}:${u.port}`, user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) };
}

const worker = local ? (await import("../src/worker.js")).default : null;

// ---- CDP（パイプ） ------------------------------------------------------
const profile = mkdtempSync(join(tmpdir(), "rc-measure-"));
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "--lang=ja-JP",
    ...(proxy ? [`--proxy-server=http://${proxy.server}`] : []),
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
);
const toChrome = chrome.stdio[3];
const fromChrome = chrome.stdio[4];
let seq = 0;
const pending = new Map();
const listeners = new Set();
let buf = Buffer.alloc(0);
fromChrome.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let i;
  while ((i = buf.indexOf(0)) >= 0) {
    const msg = JSON.parse(buf.subarray(0, i).toString("utf8"));
    buf = buf.subarray(i + 1);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else for (const l of listeners) l(msg);
  }
});
function send(method, params = {}, sessionId) {
  const id = ++seq;
  toChrome.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open() {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  listeners.add(async (m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === "Fetch.authRequired") {
      await send(
        "Fetch.continueWithAuth",
        { requestId: m.params.requestId, authChallengeResponse: proxy ? { response: "ProvideCredentials", username: proxy.user, password: proxy.pass } : { response: "CancelAuth" } },
        sessionId,
      ).catch(() => {});
    } else if (m.method === "Fetch.requestPaused") {
      const { requestId, request } = m.params;
      if (worker && request.url.startsWith(`${ORIGIN}/`)) {
        try {
          const res = await worker.fetch(new Request(request.url, { method: request.method }));
          const body = Buffer.from(await res.arrayBuffer()).toString("base64");
          const responseHeaders = [...res.headers].map(([name, value]) => ({ name, value }));
          await send("Fetch.fulfillRequest", { requestId, responseCode: res.status, responseHeaders, body }, sessionId);
        } catch {
          await send("Fetch.failRequest", { requestId, errorReason: "Failed" }, sessionId).catch(() => {});
        }
      } else await send("Fetch.continueRequest", { requestId }, sessionId).catch(() => {});
    }
  });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }], handleAuthRequests: true }, sessionId);
  await send("Emulation.setUserAgentOverride", { userAgent: UA, acceptLanguage: "ja-JP,ja" }, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }, sessionId);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sessionId);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, sessionId);
  return { targetId, sessionId };
}
async function evaluate(sessionId, expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function go(sessionId, url) {
  await send("Page.navigate", { url }, sessionId);
  // 読み込みの終わり＋遅れて出る部品（同意の帯・広告）を待つ
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const st = await evaluate(sessionId, "document.readyState").catch(() => "");
    if (st === "complete" && i >= 6) break;
  }
  await sleep(1500);
}

// ---- 画面の中で測る（この関数の本文をページへ送る） ------------------------
function measureInPage() {
  const W = innerWidth, H = innerHeight;
  const rgba = (c) => {
    const m = c && c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const bgCache = new Map();
  // 要素の実際の背景（祖先の背景色を重ねる。背景画像があれば「不明」）
  function bgOf(el) {
    if (bgCache.has(el)) return bgCache.get(el);
    const layers = [];
    let unknown = false;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== "none" && !/gradient/.test(cs.backgroundImage)) unknown = true;
      const c = rgba(cs.backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    if (matchMedia("(prefers-color-scheme: dark)").matches && !layers.some((l) => l.a >= 1)) base = { r: 18, g: 18, b: 18, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    const v = { c: base, unknown };
    bgCache.set(el, v);
    return v;
  }
  const visible = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    }
    return true;
  };
  const texts = [];
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n; (n = tw.nextNode()); ) {
    const s = n.nodeValue.replace(/\s+/g, "");
    if (!s) continue;
    const el = n.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName)) continue;
    if (el.closest("dialog:not([open]),[aria-hidden=true]")) continue;
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    const r0 = rects[0];
    if (r0.right < 0 || r0.left > W) continue;
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize);
    const lh = cs.lineHeight === "normal" ? fs * 1.2 : parseFloat(cs.lineHeight);
    const fg = rgba(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    const bg = bgOf(el);
    const fgc = over(fg, bg.c);
    const weight = parseInt(cs.fontWeight, 10) || 400;
    const large = fs >= 24 || (fs >= 18.66 && weight >= 700);
    const docTop = r0.top + scrollY;
    texts.push({ chars: s.length, fs, lh: lh / fs, cr: ratio(fgc, bg.c), unknown: bg.unknown, large, top: docTop, inFirst: r0.top < H && r0.bottom > 0, left: r0.left, right: W - Math.max(...rects.map((r) => r.right)), block: s.length >= 20, sample: s.slice(0, 16), fixed: !!el.closest("header,footer,nav") });
  }
  const sum = (a, f) => a.reduce((x, t) => x + f(t), 0);
  const wmedian = (arr, key) => {
    const a = [...arr].sort((p, q) => p[key] - q[key]);
    const tot = sum(a, (t) => t.chars);
    let acc = 0;
    for (const t of a) if ((acc += t.chars) >= tot / 2) return t[key];
    return null;
  };
  const known = texts.filter((t) => !t.unknown);
  const fail = known.filter((t) => t.cr < (t.large ? 3 : 4.5));
  const totalChars = sum(texts, (t) => t.chars);
  const bodyTexts = texts.filter((t) => t.block);
  // 操作部品
  const ctlSel = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=switch],[role=link]";
  const ctls = [...document.querySelectorAll(ctlSel)].filter((e) => {
    if (e.closest("dialog:not([open])")) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && visible(e) && r.right > 0 && r.left < W;
  });
  const inline = (e) => getComputedStyle(e).display === "inline" && e.parentElement && /^(P|LI|SPAN|TD|DD)$/.test(e.parentElement.tagName) && (e.parentElement.textContent || "").trim().length > (e.textContent || "").trim().length + 4;
  const sized = ctls.map((e) => {
    const r = e.getBoundingClientRect();
    return { w: r.width, h: r.height, top: r.top + scrollY, inline: inline(e), label: (e.getAttribute("aria-label") || e.textContent || e.value || "").trim().replace(/\s+/g, " ").slice(0, 20) };
  });
  const nonInline = sized.filter((s) => !s.inline);
  // 上下に固定された帯（position: fixed / sticky で、画面の上端か下端に貼り付くもの）
  const bands = [];
  for (const e of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(e);
    if (cs.position !== "fixed" && cs.position !== "sticky") continue;
    if (!visible(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width < W * 0.6 || r.height < 20 || r.height > H * 0.6) continue;
    if (r.top <= 2 && r.bottom > 0) bands.push({ edge: "top", h: Math.round(r.bottom), pos: cs.position, links: e.querySelectorAll("a[href],button").length });
    else if (r.bottom >= H - 2 && r.top < H) bands.push({ edge: "bottom", h: Math.round(H - r.top), pos: cs.position, links: e.querySelectorAll("a[href],button").length });
  }
  // 入れ子の重複を除き、端ごとに最も高い帯だけ
  const topBand = Math.max(0, ...bands.filter((b) => b.edge === "top").map((b) => b.h));
  const botBand = Math.max(0, ...bands.filter((b) => b.edge === "bottom").map((b) => b.h));
  const botNav = bands.filter((b) => b.edge === "bottom").reduce((m, b) => Math.max(m, b.links), 0);
  // メニュー（☰）らしい部品の位置
  const menuBtn = ctls.find((e) => /メニュー|menu|ナビ/i.test((e.getAttribute("aria-label") || "") + (e.textContent || "").slice(0, 12)) && e.getBoundingClientRect().top < H);
  let menu = null;
  if (menuBtn) {
    const r = menuBtn.getBoundingClientRect();
    menu = { x: r.left + r.width / 2 < W / 2 ? "左" : "右", y: r.top < H / 2 ? "上" : "下", w: Math.round(r.width), h: Math.round(r.height), label: (menuBtn.getAttribute("aria-label") || menuBtn.textContent || "").trim().slice(0, 20) };
  }
  const leftPad = wmedian(bodyTexts.filter((t) => !t.fixed), "left");
  const rightPad = wmedian(bodyTexts.filter((t) => !t.fixed), "right");
  const first = texts.filter((t) => t.inFirst);
  const pct = (a, b) => (b ? Math.round((a * 1000) / b) / 10 : null);
  const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
  return {
    url: location.href,
    title: document.title.slice(0, 60),
    viewport: `${W}x${H}`,
    pageHeight: document.documentElement.scrollHeight,
    chars: totalChars,
    fontMedian: r2(wmedian(texts, "fs")),
    bodyFontMedian: r2(wmedian(bodyTexts, "fs")),
    fontMin: r2(Math.min(...texts.map((t) => t.fs))),
    under14: pct(sum(texts.filter((t) => t.fs < 14), (t) => t.chars), totalChars),
    under12: pct(sum(texts.filter((t) => t.fs < 12), (t) => t.chars), totalChars),
    lineHeightBody: r2(wmedian(bodyTexts, "lh")),
    contrastFail: pct(sum(fail, (t) => t.chars), sum(known, (t) => t.chars)),
    contrastMin: r2(Math.min(...known.map((t) => t.cr))),
    contrastMedian: r2(wmedian(known, "cr")),
    contrastUnknown: pct(sum(texts.filter((t) => t.unknown), (t) => t.chars), totalChars),
    contrastFailSamples: fail.slice(0, 6).map((t) => `${t.sample}（${r2(t.cr)}）`),
    controls: nonInline.length,
    under44: nonInline.filter((s) => Math.min(s.w, s.h) < 44).length,
    under24: nonInline.filter((s) => Math.min(s.w, s.h) < 24).length,
    under44Samples: nonInline.filter((s) => Math.min(s.w, s.h) < 44).slice(0, 6).map((s) => `${s.label || "(名前なし)"} ${Math.round(s.w)}×${Math.round(s.h)}`),
    firstChars: sum(first, (t) => t.chars),
    firstControls: sized.filter((s) => s.top - scrollY < H).length,
    topBand,
    bottomBand: botBand,
    bandCover: pct(topBand + botBand, H),
    bottomNavLinks: botNav,
    leftPad: r2(leftPad),
    rightPad: r2(rightPad),
    menu,
  };
}

const results = [];
try {
  for (const t of targets) {
    const { targetId, sessionId } = await open();
    let row = { name: t.name, width, scheme };
    try {
      await go(sessionId, t.url);
      if (t.follow) {
        const href = await evaluate(sessionId, `(() => { const re = new RegExp(${JSON.stringify(t.follow)}); const a = [...document.querySelectorAll('a[href]')].find(a => re.test(a.href)); return a ? a.href : null })()`);
        if (!href) throw new Error(`リンクが見つからない: ${t.follow}`);
        await go(sessionId, href);
      }
      Object.assign(row, await evaluate(sessionId, `(${measureInPage.toString()})()`));
      const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(join(out, `${t.name}-${width}${scheme === "dark" ? "-dark" : ""}.png`), Buffer.from(shot.data, "base64"));
    } catch (e) {
      row.error = e.message;
    }
    results.push(row);
    console.log(JSON.stringify(row));
    await send("Target.closeTarget", { targetId }).catch(() => {});
  }
} finally {
  chrome.kill();
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
const file = join(out, `measure-${width}${scheme === "dark" ? "-dark" : ""}${opt("--tag", "") ? `-${opt("--tag", "")}` : ""}.json`);
writeFileSync(file, JSON.stringify(results, null, 2));
if (!existsSync(file)) process.exit(1);
console.error(`→ ${file}`);
