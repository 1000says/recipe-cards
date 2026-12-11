// 実画面テスト: 手元の Google Chrome（ヘッドレス）を DevTools プロトコルで操作する。
// 本番と同じ URL（https://recipe-cards.alook-gws.workers.dev/...）への要求を横取りし、
// src/worker.js の応答（CSP などのヘッダ込み）をそのまま返す＝ネットワークにも Cloudflare にも出ない。
// 依存パッケージなし。ポートも開かない（--remote-debugging-pipe）。
// 使い方: npm run test:browser（スクリーンショットは tests/screens/ に出る）

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ORIGIN = "https://recipe-cards.alook-gws.workers.dev";
const CHROME =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SCREENS = join(ROOT, "tests", "screens");

const { PAGES } = await import("../src/pages.generated.js");
const worker = (await import("../src/worker.js")).default;
// 料理カード（recipes/）と献立ページ（menus/）を分ける
const recipes = Object.fromEntries(
  Object.keys(PAGES)
    .filter((s) => existsSync(join(ROOT, "recipes", `${s}.json`)))
    .map((s) => [s, JSON.parse(readFileSync(join(ROOT, "recipes", `${s}.json`), "utf8"))]),
);
const menus = Object.fromEntries(
  Object.keys(PAGES)
    .filter((s) => existsSync(join(ROOT, "menus", `${s}.json`)))
    .map((s) => [s, JSON.parse(readFileSync(join(ROOT, "menus", `${s}.json`), "utf8"))]),
);

if (!existsSync(CHROME)) {
  console.error(`Chrome が見つからない: ${CHROME}（CHROME_PATH で指定できる）`);
  process.exit(3);
}

// ---- CDP（パイプ） ------------------------------------------------------
const profile = mkdtempSync(join(tmpdir(), "rc-chrome-"));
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
      msg.error ? reject(new Error(`${msg.error.message}`)) : resolve(msg.result);
    } else {
      for (const l of listeners) l(msg);
    }
  }
});
function send(method, params = {}, sessionId) {
  const id = ++seq;
  toChrome.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function waitEvent(method, sessionId, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      listeners.delete(l);
      reject(new Error(`timeout: ${method}`));
    }, timeout);
    const l = (m) => {
      if (m.method === method && m.sessionId === sessionId) {
        clearTimeout(t);
        listeners.delete(l);
        resolve(m.params);
      }
    };
    listeners.add(l);
  });
}

// ---- テストの枠 -----------------------------------------------------------
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function openPage(scheme, width = 390, height = 844) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const errors = [];
  listeners.add((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.text);
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error") errors.push(m.params.entry.text);
    if (m.method === "Fetch.requestPaused") fulfill(sessionId, m.params);
  });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Log.enable", {}, sessionId);
  await send("Fetch.enable", { patterns: [{ urlPattern: `${ORIGIN}/*` }] }, sessionId);
  await send(
    "Emulation.setDeviceMetricsOverride",
    { width, height, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sessionId);
  await send(
    "Emulation.setEmulatedMedia",
    { features: [{ name: "prefers-color-scheme", value: scheme }] },
    sessionId,
  );
  return { targetId, sessionId, errors };
}

async function fulfill(sessionId, { requestId, request }) {
  try {
    const res = await worker.fetch(new Request(request.url, { method: request.method }));
    const body = Buffer.from(await res.arrayBuffer()).toString("base64");
    const responseHeaders = [...res.headers].map(([name, value]) => ({ name, value }));
    await send("Fetch.fulfillRequest", { requestId, responseCode: res.status, responseHeaders, body }, sessionId);
  } catch (e) {
    await send("Fetch.failRequest", { requestId, errorReason: "Failed" }, sessionId).catch(() => {});
  }
}

async function nav(p, path) {
  const loaded = waitEvent("Page.loadEventFired", p.sessionId);
  await send("Page.navigate", { url: `${ORIGIN}${path}` }, p.sessionId);
  await loaded;
  await sleep(150);
}
async function ev(p, expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, p.sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}
async function shot(p, name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, p.sessionId);
  writeFileSync(join(SCREENS, `${name}.png`), Buffer.from(data, "base64"));
}
async function click(p, selector) {
  const box = await ev(
    p,
    `(()=>{const e=document.querySelector(${JSON.stringify(selector)});const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const h=document.elementFromPoint(x,y);
      const lab=e.closest('label');return {x,y,ok:!!h&&(h===e||e.contains(h)||h.contains(e)||(lab&&lab.contains(h))),hit:h?h.tagName+'.'+h.className:'none'}})()`,
  );
  // 押す位置の最前面がその要素でなければ、覆われている（押せない）
  if (!box.ok) throw new Error(`クリックが ${selector} に届かない（最前面: ${box.hit}・y=${Math.round(box.y)}）`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 }, p.sessionId);
  }
}
const curIdx = `Math.round(deck.scrollLeft/deck.clientWidth)`;
const onDot = `[...document.querySelectorAll('.dot')].findIndex(d=>d.classList.contains('on'))`;

// ---- 本体 ----------------------------------------------------------------
async function run() {
  mkdirSync(SCREENS, { recursive: true });
  const fmt = (v) => `${Math.round(v * 10) / 10}g`;
  const BG = { light: "rgb(255, 250, 244)", dark: "rgb(23, 20, 15)" };

  for (const scheme of ["light", "dark"]) {
    const p = await openPage(scheme);

    // 一覧
    await nav(p, "/");
    const links = await ev(p, `[...document.querySelectorAll('a')].map(a=>a.getAttribute('href'))`);
    check(`[${scheme}] 一覧に全ページのリンク`, Object.keys(PAGES).every((s) => links.includes(`/${s}`)), links.join(" "));
    check(`[${scheme}] 一覧の背景色`, (await ev(p, `getComputedStyle(document.body).backgroundColor`)) === BG[scheme]);
    await shot(p, `index-${scheme}`);
    await click(p, `a[href="/${Object.keys(PAGES)[0]}"]`);
    await waitEvent("Page.loadEventFired", p.sessionId).catch(() => {});
    await sleep(200);
    check(`[${scheme}] 一覧のリンクからカードへ移動`, (await ev(p, "location.pathname")) === `/${Object.keys(PAGES)[0]}`);

    for (const [slug, r] of Object.entries(recipes)) {
      const tag = `[${scheme}] ${slug}`;
      await nav(p, `/${slug}`);
      const total = 4 + r.steps.length;
      check(`${tag} 背景色（${scheme}）`, (await ev(p, `getComputedStyle(document.body).backgroundColor`)) === BG[scheme]);
      check(`${tag} 画面数 ${total}・ドット ${total}`,
        (await ev(p, `document.querySelectorAll('.slide').length`)) === total &&
        (await ev(p, `document.querySelectorAll('.dot').length`)) === total);
      check(`${tag} scroll-snap`, (await ev(p, `getComputedStyle(deck).scrollSnapType`)).startsWith("x mandatory"));
      check(`${tag} 1 画面＝画面幅`, await ev(p, `[...document.querySelectorAll('.slide')].every(s=>Math.abs(s.getBoundingClientRect().width-innerWidth)<1)`));
      check(`${tag} 下処理と手順が別の画面`, await ev(p,
        `(()=>{const ks=[...document.querySelectorAll('.slide .kicker')].map(k=>k.textContent);return ks[2]==='下処理'&&ks[3].startsWith('作り方 1')})()`));
      await shot(p, `${slug}-${scheme}-0-cover`);

      // 人数連動（＋ 2 回 → 4 人分＝2 倍）
      const base = r.servings;
      await click(p, "#inc");
      await click(p, "#inc");
      const four = await ev(p, `[...document.querySelectorAll('[data-g]')].map(e=>e.textContent)`);
      const expect4 = r.ingredients.map((i) => fmt((i.amount * (base + 2)) / base));
      check(`${tag} 人数 ${base + 2} 人分でグラムが連動`, JSON.stringify(four) === JSON.stringify(expect4), four.join(","));
      const hasGrams = [...r.prep, ...r.steps, r.point].some((t) => /\d+(?:\.\d+)?g/.test(t));
      check(`${tag} 本文にグラムがあれば人数を変えたとき注記が出る（無ければ出さない）`,
        hasGrams ? (await ev(p, `document.getElementById('note').hidden`)) === false : (await ev(p, `document.getElementById('note')===null`)));
      check(`${tag} 材料見出しの人数も連動`, (await ev(p, `document.getElementById('sv2').textContent`)) === `${base + 2}人分`);
      // 下限 1 人（− を多めに押す）
      for (let k = 0; k < 10; k++) await click(p, "#dec");
      const one = await ev(p, `[...document.querySelectorAll('[data-g]')].map(e=>e.textContent)`);
      const expect1 = r.ingredients.map((i) => fmt(i.amount / base));
      check(`${tag} 1 人分で下限・グラムが連動`,
        JSON.stringify(one) === JSON.stringify(expect1) && (await ev(p, `document.getElementById('dec').getAttribute('aria-disabled')==='true'`)), one.join(","));
      // 上限 8 人
      for (let k = 0; k < 10; k++) await click(p, "#inc");
      const eight = await ev(p, `[...document.querySelectorAll('[data-g]')].map(e=>e.textContent)`);
      check(`${tag} 8 人分で上限・グラムが連動`,
        JSON.stringify(eight) === JSON.stringify(r.ingredients.map((i) => fmt((i.amount * 8) / base))) &&
        (await ev(p, `document.getElementById('inc').getAttribute('aria-disabled')==='true'`)), eight.join(","));
      for (let k = 0; k < 6; k++) await click(p, "#dec"); // 2 人分へ戻す
      check(`${tag} 基準の人数では注記が消える`, await ev(p, `!document.getElementById('note')||document.getElementById('note').hidden`));

      // スワイプ（タッチの横スクロール 1 画面分）→ 2 画面目にスナップ
      await send("Input.synthesizeScrollGesture",
        { x: 300, y: 600, xDistance: -260, yDistance: 0, gestureSourceType: "touch", speed: 1200 }, p.sessionId);
      await sleep(900);
      check(`${tag} スワイプで次の画面へスナップ`,
        (await ev(p, curIdx)) === 1 && (await ev(p, `deck.scrollLeft % deck.clientWidth`)) === 0 && (await ev(p, onDot)) === 1,
        `index=${await ev(p, curIdx)}`);
      await shot(p, `${slug}-${scheme}-1-ingredients`);
      // 「次へ」ボタン
      await click(p, "#next");
      await sleep(900);
      check(`${tag} 次へボタン`, (await ev(p, curIdx)) === 2 && (await ev(p, onDot)) === 2);
      await click(p, "#prev");
      await sleep(900);
      check(`${tag} 前へボタン`, (await ev(p, curIdx)) === 1);
      // 最後の画面で次へが無効
      await ev(p, `deck.scrollLeft=deck.scrollWidth`);
      await sleep(400);
      check(`${tag} 最後の画面で次へが無効`, (await ev(p, `document.getElementById('next').getAttribute('aria-disabled')==='true'`)) && (await ev(p, curIdx)) === total - 1);
      await ev(p, `document.getElementById('next').focus()`);
      await click(p, "#next");
      await sleep(300);
      check(`${tag} 端で押してもフォーカスが残る`,
        (await ev(p, `document.activeElement.id`)) === "next" && (await ev(p, curIdx)) === total - 1);
      check(`${tag} 画面の移動を読み上げ領域へ書く`, (await ev(p, `document.getElementById('live').textContent`)) === `${total} / ${total} 仕上げ`);
      await shot(p, `${slug}-${scheme}-last`);
      await ev(p, `deck.scrollLeft=deck.clientWidth*3`);
      await sleep(300);
      await shot(p, `${slug}-${scheme}-3-step1`);
    }

    // 献立ページ（docs/menu-pages.md）
    for (const [slug, m] of Object.entries(menus)) {
      const tag = `[${scheme}] ${slug}`;
      await nav(p, `/${slug}`);
      await ev(p, `localStorage.clear()`);
      await nav(p, `/${slug}`);
      const steps = m.dishes.reduce((a, d) => a + recipes[d.recipe].prep.length + recipes[d.recipe].steps.length, 0);
      check(`${tag} 背景色（${scheme}）`, (await ev(p, `getComputedStyle(document.body).backgroundColor`)) === BG[scheme]);
      check(`${tag} 横はみ出し・縮小表示なし`, await ev(p, `(visualViewport.scale===1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth)`),
        await ev(p, `'scale='+visualViewport.scale+' sw='+document.documentElement.scrollWidth+' cw='+document.documentElement.clientWidth+' '+[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>document.documentElement.clientWidth+1).slice(0,4).map(e=>e.tagName+'.'+e.className+'='+Math.round(e.getBoundingClientRect().right)).join(' ')`));
      check(`${tag} 料理 ${m.dishes.length} 品の一覧とリンク`, JSON.stringify(await ev(p, `[...document.querySelectorAll('.dishes a')].map(a=>a.getAttribute('href'))`)) ===
        JSON.stringify(m.dishes.map((d) => `/${d.recipe}`)));
      check(`${tag} 段取りが既定で開き、材料のタブは閉じている`,
        (await ev(p, `!document.getElementById('panel-steps').hidden && document.getElementById('panel-ings').hidden && document.getElementById('tab-steps').getAttribute('aria-selected')==='true'`)));
      check(`${tag} 段取りの行 ${steps}・最初の行が「次」`,
        (await ev(p, `document.querySelectorAll('.row').length`)) === steps && (await ev(p, `document.querySelector('.row').classList.contains('next')`)));
      check(`${tag} 期限が近い在庫の表示`, (await ev(p, `!!document.getElementById('soon') && document.getElementById('soon').textContent.includes('期限 今日')`)) ===
        (m.stock ?? []).some((x) => x.expires_on === m.date));
      await shot(p, `${slug}-${scheme}-0-top`);
      // チェック → 次の行へ・進み・保存・最初から
      await ev(p, `document.getElementById('r1').scrollIntoView({block:'center'})`);
      await click(p, "#r1 .chk input");
      await sleep(100);
      check(`${tag} チェックで済になり「次」が 2 行目へ`,
        (await ev(p, `document.getElementById('r1').classList.contains('done') && document.getElementById('r2').classList.contains('next')`)) &&
        (await ev(p, `document.getElementById('prog').textContent`)) === `済 1 / ${steps}`);
      await ev(p, `document.getElementById('r2').scrollIntoView({block:'center'})`);
      await click(p, "#r2 .chk input");
      await sleep(100);
      const saved = await ev(p, `localStorage.getItem('rc-menu:${slug}')`);
      await nav(p, `/${slug}`);
      check(`${tag} 済は読み込み直しても残る`, (await ev(p, `document.getElementById('prog').textContent`)) === `済 2 / ${steps}` &&
        (await ev(p, `document.getElementById('r3').classList.contains('next')`)), `${saved} ${await ev(p, `document.getElementById('prog').textContent`)}`);
      check(`${tag} 読み込み直すと「次」の行まで送る`, await ev(p, `(()=>{const r=document.getElementById('r3').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()`));
      await shot(p, `${slug}-${scheme}-1-steps`);
      await ev(p, `scrollTo(0,0)`);
      await click(p, "#reset");
      check(`${tag} 「最初から」で済を消す`, (await ev(p, `document.getElementById('prog').textContent`)) === `済 0 / ${steps}` &&
        (await ev(p, `localStorage.getItem('rc-menu:${slug}')`)) === "[]");
      // 行の下の材料（人数を反映）
      await ev(p, `document.querySelector('#r1 details').open=true`);
      check(`${tag} 行の下で材料が開く`, await ev(p, `document.querySelector('#r1 details table').getBoundingClientRect().height>0`));
      // 人数の連動（＋ 2 回）
      await click(p, "#inc");
      await click(p, "#inc");
      const k = (m.servings + 2) / m.servings;
      const r1dish = recipes[(await ev(p, `document.getElementById('r1').dataset.i`)).split(":")[0]];
      const got = await ev(p, `[...document.querySelectorAll('#r1 details [data-g]')].map(e=>e.textContent)`);
      check(`${tag} 人数 ${m.servings + 2} 人分で行の下の材料が連動`,
        JSON.stringify(got) === JSON.stringify(r1dish.ingredients.map((i) => fmt(((i.amount * m.servings) / r1dish.servings) * k))), got.join(","));
      check(`${tag} 人数の表示が全部そろう`, (await ev(p, `[...document.querySelectorAll('.sv')].every(e=>e.textContent==='${m.servings + 2}人分')`)));
      // タブ: 材料と在庫
      await click(p, "#tab-ings");
      check(`${tag} 材料と在庫のタブに切り替わる`,
        (await ev(p, `document.getElementById('panel-steps').hidden && !document.getElementById('panel-ings').hidden && document.getElementById('tab-ings').getAttribute('aria-selected')==='true'`)));
      const sums = await ev(p, `[...document.querySelectorAll('#panel-ings tr')].map(tr=>tr.querySelector('td').firstChild.textContent+'='+tr.querySelector('td.g').textContent)`);
      const agg = {};
      for (const d of m.dishes) for (const i of recipes[d.recipe].ingredients) {
        const n = i.name.replace(/（[^）]*）/g, "").trim();
        agg[n] = (agg[n] ?? 0) + (i.amount * m.servings) / recipes[d.recipe].servings;
      }
      check(`${tag} 合算した材料が人数に連動（並びは期限の印が先・調味料は畳む）`,
        JSON.stringify([...sums].sort()) === JSON.stringify(Object.entries(agg).map(([n, a]) => `${n}=${fmt(a * k)}`).sort()), sums.slice(0, 4).join(","));
      check(`${tag} 人数を変えると在庫の注記（元の人数の話）を隠す`, await ev(p, `[...document.querySelectorAll('.bo')].every(e=>e.hidden)`));
      check(`${tag} 期限の注意書きの量は人数に連動しない`, (await ev(p, `document.getElementById('soon')?document.getElementById('soon').querySelectorAll('[data-g]').length:0`)) === 0);
      await shot(p, `${slug}-${scheme}-2-ings`);
      await ev(p, `document.getElementById('tab-ings').focus()`);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 }, p.sessionId);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 }, p.sessionId);
      check(`${tag} 矢印キーでタブを移る`, (await ev(p, `document.activeElement.id==='tab-steps' && !document.getElementById('panel-steps').hidden`)));
      // 料理の札から料理カードへ
      await click(p, `.dishes a[href="/${m.dishes[1].recipe}"]`);
      await waitEvent("Page.loadEventFired", p.sessionId).catch(() => {});
      await sleep(200);
      check(`${tag} 料理の一覧から料理カードへ移る`, (await ev(p, "location.pathname")) === `/${m.dishes[1].recipe}`);
    }

    // 狭い画面（320px）で横はみ出しが無い
    const narrow = await openPage(scheme, 320, 568);
    for (const slug of Object.keys(recipes)) {
      await nav(narrow, `/${slug}`);
      const overflow = await ev(narrow,
        `[...document.querySelectorAll('.slide')].some(s=>s.scrollWidth>s.clientWidth+1)`);
      check(`[${scheme}] ${slug} 320px で横はみ出しなし`, !overflow);
    }
    for (const slug of Object.keys(menus)) {
      await nav(narrow, `/${slug}`);
      check(`[${scheme}] ${slug} 320px で横はみ出しなし（縮小表示もなし）`, await ev(narrow, `(visualViewport.scale===1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth)`));
      await ev(narrow, `document.querySelectorAll('details').forEach(d=>d.open=true)`);
      check(`[${scheme}] ${slug} 320px で材料を開いても横はみ出しなし`, await ev(narrow, `(visualViewport.scale===1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth)`));
      await shot(narrow, `narrow-320-${slug}-${scheme}`);
    }
    await nav(narrow, "/pork-roast");
    check(`[${scheme}] 320px で題が横にはみ出さない`, await ev(narrow, `document.querySelector('h1').scrollWidth<=document.querySelector('h1').clientWidth`));
    await shot(narrow, `narrow-320-${scheme}`);

    check(`[${scheme}] コンソールのエラー・CSP 違反なし`, p.errors.length === 0 && narrow.errors.length === 0,
      [...p.errors, ...narrow.errors].join(" | "));
    await send("Target.closeTarget", { targetId: p.targetId });
    await send("Target.closeTarget", { targetId: narrow.targetId });
  }
}

let code = 0;
try {
  await run();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  code = failed.length ? 1 : 0;
} catch (e) {
  console.error(`ERROR ${e.stack || e.message}`);
  code = 2;
} finally {
  const exited = new Promise((r) => chrome.once("exit", r));
  await Promise.race([send("Browser.close").catch(() => {}), sleep(3000)]);
  await Promise.race([exited, sleep(3000)]);
  chrome.kill();
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // 一時プロファイルの削除に失敗しても判定には影響しない
  }
}
process.exit(code);
