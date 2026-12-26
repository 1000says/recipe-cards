// 実画面テスト: 手元の Google Chrome（ヘッドレス）を DevTools プロトコルで操作する。
// 本番と同じ URL（https://recipe-cards.alook-gws.workers.dev/...）への要求を横取りし、
// src/worker.js の応答（CSP などのヘッダ込み）をそのまま返す＝ネットワークにも Cloudflare にも出ない。
// 依存パッケージなし。ポートも開かない（--remote-debugging-pipe）。
// 使い方: npm run test:browser（スクリーンショットは tests/screens/ に出る）。
// ライトとダークは互いに独立なので、別々の Chrome で同時に流して件数を合算する。片方だけ: node tests/browser.mjs light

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

const SCHEMES = ["light", "dark"];
const ONLY = process.argv[2];
if (ONLY && !SCHEMES.includes(ONLY)) {
  console.error(`引数は ${SCHEMES.join(" / ")} のどちらか`);
  process.exit(2);
}
if (!existsSync(CHROME)) {
  console.error(`Chrome が見つからない: ${CHROME}（CHROME_PATH で指定できる）`);
  process.exit(3);
}

if (!ONLY) {
  const runs = await Promise.all(SCHEMES.map((s) => new Promise((ok) => {
    let out = "";
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), s]);
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("close", (code) => {
      process.stdout.write(out);
      const m = out.match(/\n(\d+)\/(\d+) PASS\s*$/);
      ok({ code: code ?? 2, pass: m ? +m[1] : 0, all: m ? +m[2] : 0 }); // 件数の行が無ければ異常終了
    });
  })));
  console.log(`合計 ${runs.reduce((n, r) => n + r.pass, 0)}/${runs.reduce((n, r) => n + r.all, 0)} PASS`);
  process.exit(runs.every((r) => r.code === 0 && r.all > 0) ? 0 : 1);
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

async function openPage(scheme, width = 390, height = 844, mobile = true) {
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
    { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile },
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

// 実画面で ?from の書き換えを測るため、返す HTML を一時的に書き換える関数（null なら素通し）。
// スクリプトは変えないので CSP のハッシュは合ったまま
let htmlPatch = null;

async function fulfill(sessionId, { requestId, request }) {
  try {
    const res = await worker.fetch(new Request(request.url, { method: request.method }));
    let raw = Buffer.from(await res.arrayBuffer());
    if (htmlPatch && (res.headers.get("content-type") ?? "").includes("text/html")) raw = Buffer.from(htmlPatch(raw.toString("utf8")), "utf8");
    const body = raw.toString("base64");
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
  // text は "Uncaught" だけのことが多い。中身（TypeError 等）は exception.description にある
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ""} — ${expression.slice(0, 160)}`);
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
// Tab の起点をページの頭へ戻す。blur() だけでは Chrome の「順次フォーカスの起点」は最後に押した部品に残り、
// 次の Tab がその次の部品へ進む（人数の − を押した後なら ＋ から始まる）。頭に置いた tabindex=-1 の印へ一度
// フォーカスを移して起点にし、すぐ外す。印は Tab の順に入らない。tabWalk の後に FOCUS_START_CLEANUP で消す。
const FOCUS_START = `(()=>{scrollTo(0,0);let s=document.getElementById('__fs');if(!s){s=document.createElement('span');s.id='__fs';s.tabIndex=-1;document.body.prepend(s)}s.focus({preventScroll:true});s.blur();return true})()`;
const FOCUS_START_CLEANUP = `document.getElementById('__fs')?.remove()`;
async function key(p, k, code) {
  for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code }, p.sessionId);
}
const NO_OVERFLOW = `(visualViewport.scale===1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth)`;
const OVERFLOW_DETAIL = `'scale='+visualViewport.scale+' sw='+document.documentElement.scrollWidth+' cw='+document.documentElement.clientWidth+' '+[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>document.documentElement.clientWidth+1).slice(0,4).map(e=>e.tagName+'.'+e.className+'='+Math.round(e.getBoundingClientRect().right)).join(' ')`;
const MEALS_JA = { breakfast: "朝食", lunch: "昼食", dinner: "夕食" };
// 見えている操作部品の当たり（チェックは label の大きさ）。大きさ 0 の部品（hidden）は対象外。
// 下限は 48px（DESIGN.md の target-min）。材料の開閉（summary）だけ 44px（docs/menu-pages.md 9.2）
const TARGETS = `[...document.querySelectorAll('button,a,summary,.chk,.sw')].filter(e=>!e.closest('.chk')||e.matches('.chk')).filter(e=>!e.closest('.sw')||e.matches('.sw')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'}).filter(e=>{const r=e.getBoundingClientRect(),min=e.matches('summary')?44:48;return r.width<min||r.height<min})`;
const TARGETS_OK = `${TARGETS}.length===0`;
const TARGETS_DETAIL = `${TARGETS}.slice(0,5).map(e=>e.tagName+'#'+e.id+'.'+e.className+' '+Math.round(e.getBoundingClientRect().width)+'x'+Math.round(e.getBoundingClientRect().height)).join(' ')`;
// 献立の短い題（「12月11日の夕食」）。戻るの名前と突き合わせる
const menuTitleOf = (m) => { const d = new Date(`${m.date}T00:00:00Z`); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日の${MEALS_JA[m.meal]}`; };

// ---- アクセシビリティの実測（描画後の値で測る） ------------------------------------
// 文字のコントラスト: 見えている文字ごとに、計算後の文字色と、祖先をたどって重ねた背景色で比を出す。
// 半透明の背景は下の色と合成する。大きな文字（24px 以上か 18.66px 以上の太字）は 3:1、ほかは 4.5:1。
// 無効の操作（aria-disabled）は WCAG の対象外なので数えない。root は測る範囲（ドロワーを開いたときはドロワー）。
const CONTRAST_FAILS = (root = "document.body") => `(()=>{
const parse=s=>{let m=s.match(/rgba?\\(([^)]+)\\)/);if(m){const p=m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number);return [p[0],p[1],p[2],p.length>3?p[3]:1]}
m=s.match(/color\\(srgb ([^)]+)\\)/);if(m){const p=m[1].split(/[ \\/]+/).filter(Boolean).map(Number);return [p[0]*255,p[1]*255,p[2]*255,p.length>3?p[3]:1]}return [0,0,0,0]};
const over=(a,b)=>{const al=a[3]+b[3]*(1-a[3]);if(!al)return [0,0,0,0];return [0,1,2].map(i=>(a[i]*a[3]+b[i]*b[3]*(1-a[3]))/al).concat(al)};
const lum=c=>{const l=c.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*l[0]+.7152*l[1]+.0722*l[2]};
const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
function bgOf(el){const layers=[];for(let e=el;e;e=e.parentElement){const c=parse(getComputedStyle(e).backgroundColor);if(c[3]>0)layers.push(c);if(c[3]>=1)break}
if(el.closest('dialog')&&!layers.some(c=>c[3]>=1))layers.push(parse(getComputedStyle(el.closest('dialog')).backgroundColor));
let out=parse(getComputedStyle(document.documentElement).backgroundColor);if(out[3]<1)out=[255,255,255,1];for(let i=layers.length-1;i>=0;i--)out=over(layers[i],out);return out}
const root=${root},out=[];const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;
while(n=w.nextNode()){if(!n.textContent.trim())continue;const el=n.parentElement;if(!el||el.closest('[aria-disabled="true"],svg,noscript,.sr'))continue;
const r=el.getBoundingClientRect(),cs=getComputedStyle(el);if(r.width===0||r.height===0||cs.visibility==='hidden'||+cs.opacity===0)continue;
let op=1;for(let e=el;e;e=e.parentElement)op*=+getComputedStyle(e).opacity;
const bg=bgOf(el),fg0=parse(cs.color),fg=over([fg0[0],fg0[1],fg0[2],fg0[3]*op],bg);const size=parseFloat(cs.fontSize),bold=+cs.fontWeight>=700;
const need=(size>=24||(size>=18.66&&bold))?3:4.5,v=ratio(fg,bg);if(v<need)out.push(el.tagName+'.'+el.className+'「'+n.textContent.trim().slice(0,12)+'」'+v.toFixed(2)+'<'+need)}
return [...new Set(out)]})()`;
// フォーカスが固定部品（上端のバー・献立の下端のバー・料理カードの戻るバー）に隠れていないか（WCAG 2.2 2.4.11）。
// Tab で n 回進み、毎回フォーカスのある要素が固定部品の矩形と重ならないこと・輪が 3px であることを見る
async function tabWalk(p, n) {
  const stops = [];
  for (let i = 0; i < n; i++) {
    await key(p, "Tab", 9);
    await sleep(60);
    stops.push(await ev(p, `(()=>{const a=document.activeElement;if(!a||a===document.body)return {id:'body'};const r=a.getBoundingClientRect();
      const fixed=[...document.querySelectorAll('.appbar,.dock,.cbar,.views,.tabs')].filter(f=>{const c=getComputedStyle(f);return !f.contains(a)&&c.display!=='none'&&(c.position==='fixed'||c.position==='sticky')}).map(f=>f.getBoundingClientRect());
      const hid=fixed.some(f=>r.top<f.bottom-1&&r.bottom>f.top+1&&r.left<f.right&&r.right>f.left);
      return {id:a.id||(a.tagName+(a.getAttribute('href')||'')),hid,ring:getComputedStyle(a).outlineWidth+' '+getComputedStyle(a).outlineStyle,off:r.bottom<0||r.top>innerHeight}})()`));
  }
  return stops;
}
// アクセシビリティツリー（読み上げが受け取る構造）を CDP で取り出す
async function axTree(p) {
  const { nodes } = await send("Accessibility.getFullAXTree", {}, p.sessionId);
  return nodes.filter((x) => !x.ignored).map((x) => ({
    role: x.role?.value,
    name: x.name?.value ?? "",
    desc: x.description?.value ?? "",
    value: x.value?.value,
    props: Object.fromEntries((x.properties ?? []).map((q) => [q.name, q.value?.value])),
  }));
}

// ---- 本体 ----------------------------------------------------------------
async function run() {
  mkdirSync(SCREENS, { recursive: true });
  const fmt = (v) => `${Math.round(v * 10) / 10}g`;
  const BG = { light: "rgb(255, 255, 255)", dark: "rgb(20, 17, 12)" };
  const a11y = []; // アクセシビリティの実測で見つけたもの（最後に一覧で出す）

  for (const scheme of [ONLY]) {
    const p = await openPage(scheme);

    // 一覧
    await nav(p, "/");
    const links = await ev(p, `[...document.querySelectorAll('main a')].map(a=>a.getAttribute('href'))`);
    check(`[${scheme}] 一覧に全ページのリンク`, Object.keys(PAGES).every((s) => links.includes(`/${s}`)), links.join(" "));
    check(`[${scheme}] 一覧の背景色`, (await ev(p, `getComputedStyle(document.body).backgroundColor`)) === BG[scheme]);
    const idxC = await ev(p, CONTRAST_FAILS());
    check(`[${scheme}] 一覧: 描画後の文字のコントラスト`, idxC.length === 0, idxC.join(" "));
    check(`[${scheme}] 一覧: 当たりが 48px 以上（開閉は 44px）`, await ev(p, TARGETS_OK), await ev(p, TARGETS_DETAIL));
    check(`[${scheme}] 一覧: 隠れるメニュー（☰・ドロワー）が無い`, await ev(p, `!document.getElementById('nav-open')&&!document.querySelector('dialog.drawer')`));
    await shot(p, `index-${scheme}`);
    await click(p, `main a[href="/${Object.keys(PAGES)[0]}"]`);
    await waitEvent("Page.loadEventFired", p.sessionId).catch(() => {});
    await sleep(200);
    check(`[${scheme}] 一覧のリンクからカードへ移動`, (await ev(p, "location.pathname")) === `/${Object.keys(PAGES)[0]}`);

    for (const [slug, r] of Object.entries(recipes)) {
      const tag = `[${scheme}] ${slug}`;
      await nav(p, `/${slug}`);
      const home = Object.values(menus).find((m) => m.dishes.some((d) => d.recipe === slug));
      check(`${tag} 背景色（${scheme}）`, (await ev(p, `getComputedStyle(document.body).backgroundColor`)) === BG[scheme]);
      check(`${tag} 縦 1 ページ: 材料 → 下処理 → 作り方 → ポイントの順で、横はみ出しなし`, (await ev(p,
        `(()=>{const hs=[...document.querySelectorAll('main h2')].map(h=>h.textContent.replace(/（.*/,''));return JSON.stringify(hs)==='["材料","下処理","作り方","ポイント"]'&&document.querySelectorAll('ol.steps li').length===${r.steps.length}})()`)) &&
        (await ev(p, NO_OVERFLOW)), await ev(p, OVERFLOW_DETAIL));
      check(`${tag} 上端のアプリバー: 左端に戻る（名前つき）・隠れるメニューなし・上端に留まる`, await ev(p,
        `(()=>{const b=document.querySelector('.appbar').getBoundingClientRect(),bk=document.getElementById('nav-back').getBoundingClientRect();return b.top===0&&getComputedStyle(document.querySelector('.appbar')).position==='sticky'&&bk.left<20&&document.getElementById('nav-back').textContent.trim().length>0&&!document.getElementById('nav-open')&&!document.querySelector('dialog.drawer')})()`));
      check(`${tag} バーの 2 段目に材料・下処理・作り方・ポイントの切り替え（4 列・1 行・当たり 48px 以上）`, await ev(p,
        `(()=>{const a=[...document.querySelectorAll('.appbar .jump a')];if(a.length!==4)return false;const rs=a.map(e=>e.getBoundingClientRect()),bk=document.getElementById('nav-back').getBoundingClientRect();return JSON.stringify(a.map(e=>e.textContent))==='["材料","下処理","作り方","ポイント"]'&&rs.every(r=>r.height>=48&&r.width>=44&&Math.abs(r.top-rs[0].top)<1&&r.top>=bk.bottom-1)})()`),
        await ev(p, `[...document.querySelectorAll('.appbar .jump a')].map(e=>{const r=e.getBoundingClientRect();return e.textContent+'@'+Math.round(r.top)+':'+Math.round(r.width)+'x'+Math.round(r.height)}).join(' ')`));
      check(`${tag} 下端に全幅の戻るバー（${home ? "献立" : "一覧"}へ戻る・当たり 52px 以上・画面の下端に固定）。パンくずと末尾の戻るは無い`, await ev(p,
        `(()=>{const c=document.getElementById('cbar'),a=c&&c.querySelector('a');if(!a)return false;const r=c.getBoundingClientRect(),q=a.getBoundingClientRect();return getComputedStyle(c).position==='fixed'&&Math.abs(r.bottom-innerHeight)<1&&r.left<=0&&r.right>=innerWidth&&q.height>=52&&a.getAttribute('href')===${JSON.stringify(home ? `/${home.slug}` : "/")}&&a.textContent===${JSON.stringify(home ? `${menuTitleOf(home)}へ戻る` : "一覧へ戻る")}&&!document.querySelector('.crumbs,.backto')})()`));
      const cardC = await ev(p, CONTRAST_FAILS());
      check(`${tag} 描画後の文字のコントラスト`, cardC.length === 0, cardC.join(" "));
      if (cardC.length) a11y.push(`${tag} コントラスト: ${cardC.join(" ")}`);
      check(`${tag} 当たりが 48px 以上（開閉は 44px）（見えている操作部品すべて）`, await ev(p, TARGETS_OK), await ev(p, TARGETS_DETAIL));
      await shot(p, `${slug}-${scheme}-0-top`);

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
      for (let k = 0; k < 10; k++) await click(p, "#dec");
      const one = await ev(p, `[...document.querySelectorAll('[data-g]')].map(e=>e.textContent)`);
      const expect1 = r.ingredients.map((i) => fmt(i.amount / base));
      check(`${tag} 1 人分で下限・グラムが連動・端でもフォーカスが残る`,
        JSON.stringify(one) === JSON.stringify(expect1) && (await ev(p, `document.getElementById('dec').getAttribute('aria-disabled')==='true'&&document.activeElement.id==='dec'`)), one.join(","));
      for (let k = 0; k < 10; k++) await click(p, "#inc");
      const eight = await ev(p, `[...document.querySelectorAll('[data-g]')].map(e=>e.textContent)`);
      check(`${tag} 8 人分で上限・グラムが連動`,
        JSON.stringify(eight) === JSON.stringify(r.ingredients.map((i) => fmt((i.amount * 8) / base))) &&
        (await ev(p, `document.getElementById('inc').getAttribute('aria-disabled')==='true'`)), eight.join(","));
      for (let k = 0; k < 6; k++) await click(p, "#dec");
      check(`${tag} 基準の人数では注記が消える`, await ev(p, `!document.getElementById('note')||document.getElementById('note').hidden`));

      // フォーカスの順（画面の上から下の順）と、上端のバーに隠れないこと・輪が 3px
      await ev(p, FOCUS_START);
      const walk = await tabWalk(p, 8);
      await ev(p, FOCUS_START_CLEANUP);
      const order = walk.map((s) => s.id);
      check(`${tag} Tab の順: 戻る → 切り替え 4 つ → 人数 −／＋`, JSON.stringify(order.slice(0, 7)) === JSON.stringify(["nav-back", "A#h-ing", "A#h-prep", "A#h-steps", "A#h-point", "dec", "inc"]), order.join(" → "));
      check(`${tag} Tab で移ったフォーカスが上端のバー・下端の戻るバーに隠れず、輪が 3px`, walk.every((s) => !s.hid && !s.off && (s.id === "body" || s.ring === "3px solid")),
        walk.filter((s) => s.hid || s.off || s.ring !== "3px solid").map((s) => `${s.id}=${s.ring}${s.hid ? "（隠れ）" : ""}`).join(" "));

      // 読み上げの構造（アクセシビリティツリー）
      const ax = await axTree(p);
      check(`${tag} 読み上げ: banner・main・切り替えの navigation「この料理の中」・h1 が 1 つ・作り方は ${r.steps.length} 項目の一覧`,
        ax.some((x) => x.role === "banner") && ax.some((x) => x.role === "main") && ax.some((x) => x.role === "navigation" && x.name === "この料理の中") &&
        ax.filter((x) => x.role === "heading" && x.props.level === 1).length === 1 &&
        ax.some((x) => x.role === "list" && ax.filter((y) => y.role === "listitem").length >= r.steps.length),
        ax.filter((x) => ["banner", "main", "navigation", "heading"].includes(x.role)).map((x) => `${x.role}:${x.name}`).join(" / "));
      check(`${tag} 読み上げ: 戻るは「…へ戻る」のリンクが 2 つ（上端と下端）で、メニューのボタンは無い`,
        ax.filter((x) => x.role === "link" && x.name === (home ? `${menuTitleOf(home)}へ戻る` : "一覧へ戻る")).length === 2 && !ax.some((x) => x.role === "button" && /メニュー/.test(x.name)),
        ax.filter((x) => x.role === "link" && /戻る/.test(x.name)).map((x) => x.name).join(","));

      // 切り替え: 押すとその節へ送り、見出しが上端の帯に隠れない
      for (const id of ["h-steps", "h-point", "h-ing"]) {
        await click(p, `.jump a[href="#${id}"]`);
        await sleep(250);
        check(`${tag} 切り替え「#${id}」で見出しへ送り、上端の帯にも下端の戻るバーにも隠れない`, await ev(p,
          `(()=>{const h=document.getElementById('${id}').getBoundingClientRect(),b=document.querySelector('.appbar').getBoundingClientRect();return location.hash==='#${id}'&&h.top>=b.bottom-1&&h.bottom<=document.getElementById('cbar').getBoundingClientRect().top})()`),
          await ev(p, `Math.round(document.getElementById('${id}').getBoundingClientRect().top)+' / bar '+Math.round(document.querySelector('.appbar').getBoundingClientRect().bottom)`));
      }
      // 一番下まで送っても、本文の最後（出典）が戻るバーに覆われない
      await ev(p, `scrollTo(0,document.documentElement.scrollHeight)`);
      await sleep(150);
      check(`${tag} 一番下まで送っても、本文の最後が戻るバーに覆われない`, await ev(p,
        `document.querySelector('main .src').getBoundingClientRect().bottom<=document.getElementById('cbar').getBoundingClientRect().top`));
      await ev(p, `scrollTo(0,0)`);

      // 強制カラー: 作り方の番号の丸が消えない
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: "active" }] }, p.sessionId);
      await sleep(100);
      check(`${tag} 強制カラー: 作り方の番号の丸に枠が付く`, await ev(p, `getComputedStyle(document.querySelector('ol.steps li'),'::before').borderTopStyle==='solid'`));
      await ev(p, `document.getElementById('h-steps').scrollIntoView()`);
      await shot(p, `${slug}-${scheme}-2-forced`);
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, p.sessionId);
      await sleep(100);
      await shot(p, `${slug}-${scheme}-1-steps`);

      // 画面内の操作だけで戻れる（下端の戻るバー）
      await click(p, "#cbar a");
      await waitEvent("Page.loadEventFired", p.sessionId).catch(() => {});
      await sleep(200);
      check(`${tag} 下端の戻るバーで${home ? "献立" : "一覧"}へ戻る`, (await ev(p, "location.pathname")) === (home ? `/${home.slug}` : "/"));
    }

    // 献立ページ（docs/menu-pages.md §2・§9 の標準）
    for (const [slug, m] of Object.entries(menus)) {
      const tag = `[${scheme}] ${slug}`;
      await nav(p, `/${slug}`);
      await ev(p, `localStorage.clear()`);
      await nav(p, `/${slug}`);
      const steps = m.dishes.reduce((a, d) => a + recipes[d.recipe].prep.length + recipes[d.recipe].steps.length, 0);
      check(`${tag} 背景色（${scheme}）`, (await ev(p, `getComputedStyle(document.body).backgroundColor`)) === BG[scheme]);
      check(`${tag} 横はみ出し・縮小表示なし`, await ev(p, NO_OVERFLOW), await ev(p, OVERFLOW_DETAIL));
      check(`${tag} 上端: 1 段目の左端に「一覧」へ戻る（隠れるメニューなし）、2 段目に全体＋${m.dishes.length} 品の等分の切り替え（どちらも上端に留まる）`, await ev(p,
        `(()=>{const b=document.getElementById('nav-back').getBoundingClientRect(),v=document.getElementById('views'),r=[...v.querySelectorAll('a')].map(a=>a.getBoundingClientRect());return document.getElementById('nav-back').getAttribute('href')==='/'&&b.left<20&&!document.getElementById('nav-open')&&!document.querySelector('dialog.drawer')&&r.length===${m.dishes.length + 1}&&r.every(x=>x.top>=b.bottom&&Math.abs(x.top-r[0].top)<1&&Math.abs(x.width-r[0].width)<2&&x.height>=52)&&getComputedStyle(document.querySelector('.appbar')).position==='sticky'&&getComputedStyle(v).position==='sticky'})()`));
      check(`${tag} 切り替えは全体が選択中で、札の文字（区分・略称）が切れない・パンくずは無い`, await ev(p,
        `(()=>{const a=[...document.querySelectorAll('#views a')];return a.filter(x=>x.getAttribute('aria-current')==='page').map(x=>x.dataset.v).join()==='all'&&!document.querySelector('.crumbs')&&a.every(x=>[...x.querySelectorAll('.vc,.vn')].every(t=>{const q=t.getBoundingClientRect(),b=x.getBoundingClientRect();return q.width>0&&q.left>=b.left-.5&&q.right<=b.right+.5}))})()`));
      check(`${tag} 料理 ${m.dishes.length} 品のカードへのリンク（戻る先を ?from で渡す）`, JSON.stringify(await ev(p, `[...document.querySelectorAll('.dv a[data-rs]')].map(a=>a.getAttribute('href'))`)) ===
        JSON.stringify(m.dishes.map((d) => `/${d.recipe}?from=${slug}`)));
      check(`${tag} 段取りが既定で開き、材料のタブは閉じている`,
        (await ev(p, `!document.getElementById('panel-steps').hidden && document.getElementById('panel-ings').hidden && document.getElementById('tab-steps').getAttribute('aria-selected')==='true'`)));
      check(`${tag} 段取りの行 ${steps}・最初の行が「次」（aria-current="step"）`,
        (await ev(p, `document.querySelectorAll('#all .row').length`)) === steps && (await ev(p, `document.querySelector('.row').classList.contains('next')&&document.querySelector('.row').getAttribute('aria-current')==='step'`)));
      check(`${tag} 期限が近い在庫の表示`, (await ev(p, `!!document.getElementById('soon') && document.getElementById('soon').textContent.includes('・今日') && document.getElementById('soon').getBoundingClientRect().height>0`)) ===
        (m.stock ?? []).some((x) => x.expires_on === m.date));
      check(`${tag} 最初の画面に段取りの 1 行目が出る（下端のバーに隠れない）`, await ev(p,
        `(()=>{const r=document.getElementById('r1').getBoundingClientRect(),f=document.getElementById('go-next').getBoundingClientRect();return r.top<f.top-24})()`), await ev(p, `Math.round(document.getElementById('r1').getBoundingClientRect().top)+' / 下端のバー '+Math.round(document.getElementById('dock').getBoundingClientRect().top)`));
      check(`${tag} 最初の画面で段取りの 1 行目の本文が 2 行ぶん以上読める（短ければ全部）`, await ev(p,
        `(()=>{const t=document.querySelector('#r1 .txt'),b=t.getBoundingClientRect(),lh=parseFloat(getComputedStyle(t).lineHeight),d=document.getElementById('dock').getBoundingClientRect().top;return (Math.min(b.bottom,d)-b.top)/lh>=Math.min(2,Math.floor(b.height/lh*10)/10)})()`));
      check(`${tag} 当たりが 48px 以上（開閉は 44px）（見えている操作部品すべて）`, await ev(p, TARGETS_OK), await ev(p, TARGETS_DETAIL));
      const mC = await ev(p, CONTRAST_FAILS());
      check(`${tag} 描画後の文字のコントラスト（段取り）`, mC.length === 0, mC.join(" "));
      if (mC.length) a11y.push(`${tag} コントラスト: ${mC.join(" ")}`);
      // 読み上げの構造（アクセシビリティツリー）
      const ax = await axTree(p);
      const roles = new Set(ax.map((x) => x.role));
      const chk1 = ax.find((x) => x.role === "checkbox" && x.name.startsWith("1. "));
      const r1text = await ev(p, `document.querySelector('#r1 .txt').textContent`);
      check(`${tag} 読み上げ: banner・main・tablist・progressbar があり、チェックに手順の本文が説明として付く`,
        ["banner", "main", "tablist", "progressbar"].every((x) => roles.has(x)) && !!chk1 && chk1.desc === r1text,
        `${[...roles].join(",")} / ${chk1 ? chk1.name + "｜" + chk1.desc.slice(0, 20) : "チェックなし"}`);
      const pb = ax.find((x) => x.role === "progressbar");
      // CDP の AX ノードの props.valuetext は aria-valuetext を映さない（実測 ""）。読み上げが受け取る aria-valuetext は
      // DOM の属性で見て、AX ツリーには progressbar があることだけを求める（docs/menu-pages.md §14 #17）
      const pbText = await ev(p, `document.querySelector('[role=progressbar]').getAttribute('aria-valuetext')`);
      check(`${tag} 読み上げ: 進みは「完了 0 / ${steps}」と読む（％にしない）`, !!pb && [pb.props.valuetext, pb.value, pbText].includes(`完了 0 / ${steps}`), `${JSON.stringify(pb?.props)} value=${pb?.value} attr=${pbText}`);
      check(`${tag} 読み上げ: 見出しは h1 が 1 つ・本文は h2`, ax.filter((x) => x.role === "heading" && x.props.level === 1).length === 1);
      // Tab の順・フォーカスの輪・固定部品に隠れない
      await ev(p, FOCUS_START);
      const stops = await tabWalk(p, 40);
      await ev(p, FOCUS_START_CLEANUP);
      // 画面の上から下・左から右の順（戻る → 切り替え → 人数）
      const want = ["nav-back", "A#all", ...m.dishes.map((d) => `A#d-${d.recipe}`), "dec", "inc"];
      check(`${tag} Tab の順: 戻る → 切り替え → 人数 −／＋`, JSON.stringify(stops.slice(0, want.length).map((s) => s.id)) === JSON.stringify(want), stops.slice(0, 8).map((s) => s.id).join(" > "));
      const hidden = stops.filter((s) => s.hid || s.off);
      check(`${tag} Tab で移ったフォーカスが上端のバー・下端のバーに隠れない（40 回）`, hidden.length === 0, hidden.map((s) => s.id).join(" "));
      const rings = stops.filter((s) => s.id !== "body" && s.ring !== "3px solid");
      check(`${tag} Tab で移ったフォーカスの輪がすべて 3px`, rings.length === 0, rings.slice(0, 4).map((s) => `${s.id}=${s.ring}`).join(" "));
      if (hidden.length) a11y.push(`${tag} フォーカスの隠れ: ${hidden.map((s) => s.id).join(" ")}`);
      await shot(p, `${slug}-${scheme}-0-top`);

      // チェック → 次の行へ・進み・保存
      await ev(p, `scrollTo(0,0);document.getElementById('r1').scrollIntoView({block:'center'})`);
      await click(p, "#r1 .chk input");
      await sleep(100);
      check(`${tag} チェックで完了になり「次」が 2 行目へ・進みも更新`,
        (await ev(p, `document.getElementById('r1').classList.contains('done') && document.getElementById('r2').getAttribute('aria-current')==='step' && !document.getElementById('r1').hasAttribute('aria-current')`)) &&
        (await ev(p, `document.getElementById('dock-cnt').textContent`)) === `完了 1 / ${steps}` && (await ev(p, `document.getElementById('mini-cnt').textContent`)) === `1/${steps}` && (await ev(p, `document.getElementById('dock-cnt').textContent`)) === `完了 1 / ${steps}` &&
        (await ev(p, `document.getElementById('pm').getAttribute('aria-valuetext')`)) === `完了 1 / ${steps}`);
      check(`${tag} 完了の通知を読み上げ領域へ書く`, (await ev(p, `document.getElementById('live').textContent`)).startsWith(`完了 1 / ${steps}。次は 2 番`));
      await click(p, "#r1 .chk input");
      await sleep(100);
      check(`${tag} 完了の行をもう一度押すと戻る（誤タップの取り消し）`, (await ev(p, `document.getElementById('dock-cnt').textContent`)) === `完了 0 / ${steps}`);
      await click(p, "#r1 .chk input");
      await ev(p, `document.getElementById('r2').scrollIntoView({block:'center'})`);
      await click(p, "#r2 .chk input");
      await sleep(100);
      const saved = await ev(p, `localStorage.getItem('rc-menu:${slug}')`);
      await nav(p, `/${slug}`);
      check(`${tag} 完了は読み込み直しても残る`, (await ev(p, `document.getElementById('dock-cnt').textContent`)) === `完了 2 / ${steps}` &&
        (await ev(p, `document.getElementById('r3').classList.contains('next')`)), `${saved} ${await ev(p, `document.getElementById('dock-cnt').textContent`)}`);
      check(`${tag} 読み込み直すと「次」の行まで送る（上端のバーに隠れない）`, await ev(p, `(()=>{const r=document.getElementById('r3').getBoundingClientRect(),b=document.getElementById('views').getBoundingClientRect();return r.top>=b.bottom&&r.bottom<=innerHeight})()`));
      await shot(p, `${slug}-${scheme}-1-steps`);
      // 下端の下端のバー
      await ev(p, `scrollTo(0,0)`);
      await click(p, "#go-next");
      await sleep(700);
      check(`${tag} いまの手順が見えていないとき、下端のボタンは「いまの手順へ」で、押すと送るだけ（完了にしない）・チェックにフォーカス`, await ev(p,
        `(()=>{const r=document.getElementById('r3').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.activeElement===document.querySelector('#r3 input')&&!document.getElementById('r3').classList.contains('done')})()`));
      await sleep(200);
      check(`${tag} いまの手順が見えると「完了して次へ」に変わる`, (await ev(p, `document.querySelector('#go-next .gl').textContent`)) === "完了して次へ");
      await click(p, "#go-next");
      await sleep(700);
      check(`${tag} 「完了して次へ」で 3 番を完了・「次」が 4 番へ・「元に戻す」が出る・読み上げに書く`, await ev(p,
        `document.getElementById('r3').classList.contains('done')&&document.getElementById('r4').getAttribute('aria-current')==='step'&&!document.getElementById('undo').hidden&&document.getElementById('live').textContent.startsWith('3 番を完了。')`));
      check(`${tag} 下端のバー（「元に戻す」あり）: 当たり 48px 以上（開閉は 44px）・横はみ出しなし`, (await ev(p, TARGETS_OK)) && (await ev(p, NO_OVERFLOW)), await ev(p, TARGETS_DETAIL));
      await click(p, "#undo");
      await sleep(500);
      check(`${tag} 「元に戻す」で 3 番が戻り、ボタンへフォーカス`, await ev(p,
        `!document.getElementById('r3').classList.contains('done')&&document.getElementById('r3').getAttribute('aria-current')==='step'&&document.getElementById('undo').hidden&&document.activeElement.id==='go-next'`));
      // 行を開いて「手順をまとめて見る」→ 同じページの料理の表示のその手順へ（1 回の戻る操作で段取りへ帰る）
      await ev(p, `document.querySelector('#r3 details').open=true;document.querySelector('#r3 .tocard').scrollIntoView({block:'center'})`);
      const tocard = await ev(p, `document.querySelector('#r3 .tocard').getAttribute('href')`);
      await click(p, "#r3 .tocard");
      await sleep(300);
      check(`${tag} 段取りの行から料理の表示のその手順へ移り、固定の帯に隠れない・同じ手順`, await ev(p,
        `(()=>{const t=document.getElementById(location.hash.slice(1));if(!t)return false;const r=t.getBoundingClientRect(),b=document.getElementById('views').getBoundingClientRect(),d=document.getElementById('dock').getBoundingClientRect();return location.pathname+location.hash==='/${slug}'+${JSON.stringify(tocard)}&&t.dataset.i===document.getElementById('r3').dataset.i&&r.top>=b.bottom-1&&r.top<d.top&&document.getElementById('all').hidden})()`), tocard);
      const vC = await ev(p, CONTRAST_FAILS());
      check(`${tag} 料理の表示: 描画後の文字のコントラスト`, vC.length === 0, vC.join(" "));
      if (vC.length) a11y.push(`${tag} コントラスト（料理の表示）: ${vC.join(" ")}`);
      check(`${tag} 料理の表示: 横はみ出しなし・当たり 48px 以上（開閉は 44px）`, (await ev(p, NO_OVERFLOW)) && (await ev(p, TARGETS_OK)), await ev(p, TARGETS_DETAIL));
      await shot(p, `${slug}-${scheme}-3-dish`);
      await ev(p, `history.back()`);
      await sleep(300);
      check(`${tag} 戻る操作 1 回で全体（段取り）へ帰る`, await ev(p, `!document.getElementById('all').hidden&&location.pathname==='/${slug}'&&location.hash===''&&document.querySelector('#views [aria-current=page]').dataset.v==='all'`));
      // 切り替え: 料理ごとに、選択中・表示・題が 1 つにそろい、見出しへフォーカスが移る（初めて開くとき。2 度目は前の位置へ戻る）
      await nav(p, `/${slug}`);
      for (const d of m.dishes) {
        await click(p, `#views a[data-v="d-${d.recipe}"]`);
        await sleep(200);
        check(`${tag} 切り替え「${d.label}」: その料理だけを見せ、選択中・URL・フォーカスがそろう`, await ev(p,
          `(()=>{const v=[...document.querySelectorAll('[data-view]')].filter(x=>!x.hidden).map(x=>x.id);return v.join()==='d-${d.recipe}'&&location.hash==='#d-${d.recipe}'&&[...document.querySelectorAll('#views [aria-current=page]')].map(a=>a.dataset.v).join()==='d-${d.recipe}'&&document.activeElement.id==='d-${d.recipe}-h'&&document.title.startsWith(${JSON.stringify(recipes[d.recipe].title)})})()`));
        check(`${tag} 料理「${d.label}」の本文が全文出て、単独のカードへのリンクが下端のバーに覆われない`, await ev(p,
          `(()=>{const v=document.getElementById('d-${d.recipe}'),t=[...v.querySelectorAll('.txt')].map(e=>e.textContent),a=v.querySelector('a[data-rs]');scrollTo(0,document.documentElement.scrollHeight);const r=a.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);const ok=JSON.stringify(t)===${JSON.stringify(JSON.stringify([...recipes[d.recipe].prep, ...recipes[d.recipe].steps]))}&&!!h&&(h===a||a.contains(h));scrollTo(0,0);return ok})()`));
      }
      await nav(p, `/${slug}`);

      // 「チェックをすべて外す」は確認ダイアログで外す
      await ev(p, `document.getElementById('reset').scrollIntoView({block:'center'})`);
      await click(p, "#reset");
      await sleep(150);
      check(`${tag} 「チェックをすべて外す」で確認が開き、「やめる」にフォーカス`, await ev(p, `document.getElementById('confirm').open&&document.activeElement.id==='cf-no'`));
      check(`${tag} 確認を開いている間は下端のバーを隠し、背景をスクロールさせない`, await ev(p,
        `getComputedStyle(document.getElementById('dock')).display==='none'&&getComputedStyle(document.documentElement).overflow==='hidden'`));
      const cC = await ev(p, CONTRAST_FAILS("document.getElementById('confirm')"));
      check(`${tag} 確認: 描画後の文字のコントラスト`, cC.length === 0, cC.join(" "));
      await key(p, "Escape", 27);
      await sleep(150);
      check(`${tag} Esc では消さず、ボタンへフォーカスが戻る`, (await ev(p, `!document.getElementById('confirm').open&&document.activeElement.id==='reset'`)) &&
        (await ev(p, `document.getElementById('dock-cnt').textContent`)) !== `完了 0 / ${steps}`);
      await click(p, "#reset");
      await sleep(150);
      await click(p, "#cf-yes");
      await sleep(150);
      // 下端のバーが本文の末尾（チェックをすべて外す・献立の説明文）を覆わない（直前の重なり修正 3cd4db6 の意図を引き継ぐ）
      await ev(p, `scrollTo(0,document.documentElement.scrollHeight)`);
      await sleep(150);
      check(`${tag} 一番下まで送っても、末尾の操作が下端のバーに覆われない`, await ev(p,
        `[...document.querySelectorAll('#reset,#all>.lead')].every(e=>{const r=e.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)return true;const h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return h===e||e.contains(h)||!!(h&&h.closest('.appbar'))})`),
        await ev(p, `[...document.querySelectorAll('#reset,#all>.lead')].map(e=>{const r=e.getBoundingClientRect();const h=document.elementFromPoint(r.x+r.width/2,Math.max(0,Math.min(innerHeight-1,r.y+r.height/2)));return (e.id||e.getAttribute('href'))+'@'+Math.round(r.top)+'→'+(h?h.tagName+'.'+h.className:'none')}).join(' ')`));
      check(`${tag} 「外す」でチェックを外す`, (await ev(p, `document.getElementById('dock-cnt').textContent`)) === `完了 0 / ${steps}` &&
        (await ev(p, `localStorage.getItem('rc-menu:${slug}')`)) === "[]");

      // 人数の連動（＋ 2 回）
      await ev(p, `scrollTo(0,0)`);
      await click(p, "#inc");
      await click(p, "#inc");
      await ev(p, `document.querySelector('#r1 details').open=true`);
      check(`${tag} 行の下で材料が開く`, await ev(p, `document.querySelector('#r1 details table').getBoundingClientRect().height>0`));
      const k = (m.servings + 2) / m.servings;
      const r1dish = recipes[(await ev(p, `document.getElementById('r1').dataset.i`)).split(":")[0]];
      const got = await ev(p, `[...document.querySelectorAll('#r1 details [data-g]')].map(e=>e.textContent)`);
      check(`${tag} 人数 ${m.servings + 2} 人分で行の下の材料が連動`,
        JSON.stringify(got) === JSON.stringify(r1dish.ingredients.map((i) => fmt(((i.amount * m.servings) / r1dish.servings) * k))), got.join(","));
      check(`${tag} 人数の表示が全部そろう`, (await ev(p, `[...document.querySelectorAll('.sv')].every(e=>e.textContent==='${m.servings + 2}人分')`)));
      // タブ: 材料と在庫
      await ev(p, `scrollTo(0,0)`);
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
      await ev(p, `document.querySelectorAll('#panel-ings details').forEach(d=>d.open=true)`);
      const iC = await ev(p, CONTRAST_FAILS());
      check(`${tag} 描画後の文字のコントラスト（材料と在庫）`, iC.length === 0, iC.join(" "));
      if (iC.length) a11y.push(`${tag} コントラスト（材料）: ${iC.join(" ")}`);
      await shot(p, `${slug}-${scheme}-2-ings`);
      await ev(p, `document.getElementById('tab-ings').focus()`);
      await key(p, "ArrowRight", 39);
      check(`${tag} 矢印キーでタブを移る`, (await ev(p, `document.activeElement.id==='tab-steps' && !document.getElementById('panel-steps').hidden`)));
      check(`${tag} 調理モード（画面を消さない）は対応する端末だけ出し、スイッチとして読む`, await ev(p,
        `document.getElementById('wake-tool').hidden===!('wakeLock' in navigator)&&document.getElementById('wake').getAttribute('role')==='switch'`));
      // 強制カラー（Windows のハイコントラスト）: 状態が背景色だけに頼っていない
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: "active" }] }, p.sessionId);
      await sleep(100);
      check(`${tag} 強制カラー: 選んだ表示・タブ・次の行・進みの線が見分けられる`, await ev(p,
        `(()=>{const t=getComputedStyle(document.querySelector('[role=tab][aria-selected=true]')),n=getComputedStyle(document.querySelector('.row.next')||document.querySelector('.row')),i=getComputedStyle(document.querySelector('.thin i'));return t.outlineStyle==='solid'&&parseFloat(t.outlineWidth)>=3&&n.outlineStyle==='solid'&&i.backgroundColor!=='rgba(0, 0, 0, 0)'&&getComputedStyle(document.querySelector('#views [aria-current=page]')).outlineStyle==='solid'})()`));
      await shot(p, `${slug}-${scheme}-4-forced`);
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, p.sessionId);

      // 料理の表示の「カードを開く」→ 料理カード → 戻るで献立へ（ブラウザの戻るを使わない）
      // 上で人数を +2 しているので、料理の元の人数と違えばリンクに &serv=<人数> が付く（menu.js の setServ・標準 §人数）
      const servNow = m.servings + 2;
      const dishHref = `/${m.dishes[1].recipe}?from=${slug}${servNow === recipes[m.dishes[1].recipe].servings ? "" : `&serv=${servNow}`}`;
      const dishLink = `.dv a[href="${dishHref}"]`;
      await click(p, `#views a[data-v="d-${m.dishes[1].recipe}"]`);
      await sleep(200);
      check(`${tag} 人数を変えると料理のリンクに人数が付く`, await ev(p, `!!document.querySelector(${JSON.stringify(dishLink)})`),
        await ev(p, `[...document.querySelectorAll('.dv a[data-rs]')].map(a=>a.getAttribute('href')).join(' ')`));
      await ev(p, `document.querySelector(${JSON.stringify(dishLink)}).scrollIntoView({block:'center'})`);
      await sleep(100);
      await click(p, dishLink);
      await waitEvent("Page.loadEventFired", p.sessionId).catch(() => {});
      await sleep(250);
      check(`${tag} 料理の表示の「カードを開く」から料理カードへ移る`, (await ev(p, "location.pathname+location.search")) === dishHref);
      check(`${tag} 料理カードの人数が献立の人数に合う`, (await ev(p, `document.getElementById('sv').textContent`)) === `${servNow}人分`);
      check(`${tag} 料理カードの戻るは献立を指す（名前つき）`, await ev(p,
        `document.getElementById('nav-back').getAttribute('href')==='/${slug}'&&document.querySelector('#nav-back span').textContent.endsWith('の${MEALS_JA[m.meal]}')`));
      await click(p, "#nav-back");
      await waitEvent("Page.loadEventFired", p.sessionId).catch(() => {});
      await sleep(250);
      check(`${tag} 料理カードの戻るで献立ページへ戻る`, (await ev(p, "location.pathname")) === `/${slug}`);
      await nav(p, `/${m.dishes[1].recipe}?from=${slug}`);
      check(`${tag} ?from 付きの料理カードでも、下端の戻るバーは同じ献立を指す`, await ev(p,
        `document.querySelector('#cbar a').getAttribute('href')==='/${slug}'&&document.querySelector('#cbar a').textContent===${JSON.stringify(`${menuTitleOf(m)}へ戻る`)}`));
      // ?from が別の献立なら、上端の戻ると下端の戻るバーをその献立へ書き換える（献立が 1 件だと書き換えが見えないので、
      // 料理を含む献立の一覧〔data-menus〕に仮の献立を足して開く）
      const OTHER = "2026-12-04-dinner";
      htmlPatch = (h) => h.replace('data-menus="{', `data-menus="{&quot;${OTHER}&quot;:&quot;12月4日の夕食&quot;,`);
      await nav(p, `/${m.dishes[1].recipe}?from=${OTHER}`);
      const rewritten = await ev(p, `document.getElementById('nav-back').getAttribute('href')+'|'+document.querySelector('#nav-back span').textContent+'|'+document.querySelector('#cbar a').getAttribute('href')+'|'+document.querySelector('#cbar a').textContent`);
      htmlPatch = null;
      check(`${tag} ?from が別の献立なら、上端の戻ると下端の戻るバーがその献立へ変わる`, rewritten === `/${OTHER}|12月4日の夕食|/${OTHER}|12月4日の夕食へ戻る`, rewritten);
      // 共有されたリンクで開く手順（#step-n）は、上端の帯と下端の戻るバーの間に出る
      await nav(p, `/${m.dishes[1].recipe}?from=${slug}#step-2`);
      await sleep(150);
      const deep = `(()=>{const e=document.getElementById('step-2');if(!e)return 'no step-2';const r=e.getBoundingClientRect(),top=document.querySelector('.appbar').getBoundingClientRect(),bar=document.getElementById('cbar').getBoundingClientRect();const ok=scrollY>0&&r.top>=Math.max(0,top.bottom)-1&&r.top+24<=bar.top;return ok?'ok':'step='+Math.round(r.top)+' appbar='+Math.round(top.bottom)+' cbar='+Math.round(bar.top)+' y='+Math.round(scrollY)})()`;
      const deepR = await ev(p, deep);
      check(`${tag} 手順への深いリンク（#step-2）で、行が上端の帯と下端の戻るバーに隠れない`, deepR === "ok", deepR);
      // ?from に知らない値・形の違う値を入れても戻る先は変わらない
      await nav(p, `/${m.dishes[1].recipe}?from=javascript:alert(1)`);
      check(`${tag} ?from の不正な値は使わない（上端の戻る・下端の戻るバーとも）`, (await ev(p, `document.getElementById('nav-back').getAttribute('href')+' '+document.querySelector('#cbar a').getAttribute('href')`)) === `/${slug} /${slug}`);

      // 広い画面（1280px）: 左に常設のサイドバー、本文は材料（左）と段取り（右）の 2 カラム。段取り／材料のタブは出さない
      const wideP = await openPage(scheme, 1280, 800, false);
      await nav(wideP, `/${slug}`);
      await ev(wideP, `localStorage.clear()`);
      await nav(wideP, `/${slug}`);
      check(`${tag} 広い画面: 左端に縦並びのサイドバー（全名つき）、本文は材料と段取りの 2 カラム、タブは隠し題を出す`, await ev(wideP,
        `(()=>{const i=document.getElementById('panel-ings').getBoundingClientRect(),s=document.getElementById('panel-steps').getBoundingClientRect();const v=document.getElementById('views').getBoundingClientRect(),a=[...document.querySelectorAll('#views a')].map(x=>x.getBoundingClientRect());return v.left<=0&&v.width>=240&&v.right<=i.left&&a.every((x,k)=>!k||x.top>=a[k-1].bottom)&&[...document.querySelectorAll('#views .vl')].every(x=>x.getBoundingClientRect().width>40)&&i.width>=300&&i.right<=s.left&&i.height>0&&document.querySelector('.tabs').getBoundingClientRect().height===0&&document.querySelector('.appbar .ttl').getBoundingClientRect().height>0})()`));
      check(`${tag} 広い画面: 横はみ出しなし・当たり 48px 以上（開閉は 44px）`, (await ev(wideP, NO_OVERFLOW)) && (await ev(wideP, TARGETS_OK)), await ev(wideP, TARGETS_DETAIL));
      const wC = await ev(wideP, CONTRAST_FAILS());
      check(`${tag} 広い画面: 描画後の文字のコントラスト`, wC.length === 0, wC.join(" "));
      await shot(wideP, `wide-${slug}-${scheme}-0-top`);
      // 動きを減らす設定
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }] }, wideP.sessionId);
      check(`${tag} 動きを減らす設定では進みの伸び・スクロールの動きを止める`, await ev(wideP,
        `getComputedStyle(document.querySelector('.thin i')).transitionDuration==='0s'&&getComputedStyle(document.documentElement).scrollBehavior==='auto'`));
      // スクリプトなしでも段取りと材料が読め、戻るは一覧へのリンクとして働く
      await send("Emulation.setScriptExecutionDisabled", { value: true }, wideP.sessionId);
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, wideP.sessionId);
      await nav(wideP, `/${slug}`);
      check(`${tag} スクリプトなしでも全行・材料・全料理が読め、戻るは一覧へ・タブと下端のバーは出さない`, await ev(wideP,
        `document.querySelectorAll('#all .row').length===${steps}&&[...document.querySelectorAll('.dv')].every(v=>v.getBoundingClientRect().height>0)&&document.querySelector('#panel-ings tr').getBoundingClientRect().height>0&&document.getElementById('r${steps}').getBoundingClientRect().height>0&&document.getElementById('nav-back').getAttribute('href')==='/'&&document.querySelector('.tabs').getBoundingClientRect().height===0&&document.getElementById('go-next').getBoundingClientRect().height===0`));
      await nav(wideP, `/${m.dishes[1].recipe}`);
      check(`${tag} スクリプトなしでも料理カードの下端の戻るバーは献立へのリンクとして出る`, await ev(wideP,
        `document.querySelector('#cbar a').getAttribute('href')==='/${slug}'&&document.querySelector('#cbar a').getBoundingClientRect().height>=52`));
      check(`[${scheme}] ${slug} 広い画面のコンソールのエラー・CSP 違反なし`, wideP.errors.length === 0, wideP.errors.join(" | "));
      await send("Target.closeTarget", { targetId: wideP.targetId });

      // 横向き（844×390）: 上下の固定部品が画面の 35% を超えない
      const land = await openPage(scheme, 844, 390);
      await nav(land, `/${slug}`);
      check(`${tag} 横向き: 上端のバーは固定せず、固定の帯（切り替え＋下端）が画面の 35% 以下・横はみ出しなし`, await ev(land,
        `(()=>{const v=document.getElementById('views').getBoundingClientRect().height,f=document.getElementById('dock').getBoundingClientRect().height;return getComputedStyle(document.querySelector('.appbar')).position==='static'&&(v+f)/innerHeight<=.35&&v<=64&&${NO_OVERFLOW}})()`),
        await ev(land, `Math.round((document.getElementById('views').getBoundingClientRect().height+document.getElementById('dock').getBoundingClientRect().height)*100/innerHeight)+'%'`));
      await shot(land, `land-${slug}-${scheme}`);
      // 料理カードの横向き: 上端の帯は固定を外し、下端の戻るバーは 1 段（64px 以下）
      await nav(land, `/${m.dishes[1].recipe}`);
      check(`${tag} 横向きの料理カード: 上端の帯は固定しない・下端の戻るバーは 64px 以下・横はみ出しなし`, await ev(land,
        `getComputedStyle(document.querySelector('.appbar')).position==='static'&&document.getElementById('cbar').getBoundingClientRect().height<=64&&${NO_OVERFLOW}`),
        await ev(land, `getComputedStyle(document.querySelector('.appbar')).position+' cbar='+Math.round(document.getElementById('cbar').getBoundingClientRect().height)`));
      await shot(land, `land-${m.dishes[1].recipe}-${scheme}`);
      await nav(land, `/${m.dishes[1].recipe}?from=${slug}#step-2`);
      await sleep(150);
      const deepL = await ev(land, deep);
      check(`${tag} 横向き: 手順への深いリンク（#step-2）で、行が下端の戻るバーに隠れない`, deepL === "ok", deepL);
      await send("Target.closeTarget", { targetId: land.targetId });
    }

    // 狭い画面（320px）で横はみ出しが無い
    const narrow = await openPage(scheme, 320, 568);
    for (const slug of Object.keys(recipes)) {
      await nav(narrow, `/${slug}`);
      const overflow = await ev(narrow,
        `[...document.querySelectorAll('.slide')].some(s=>s.scrollWidth>s.clientWidth+1)`);
      check(`[${scheme}] ${slug} 320px で横はみ出しなし`, !overflow && (await ev(narrow, NO_OVERFLOW)));
      check(`[${scheme}] ${slug} 320px で切り替えが 1 行の 4 列に収まり、文字が切れない・当たり 48px 以上（開閉は 44px）`, await ev(narrow,
        `(()=>{const a=[...document.querySelectorAll('.jump a')],rs=a.map(e=>e.getBoundingClientRect());return a.length===4&&rs.every(r=>Math.abs(r.top-rs[0].top)<1&&r.right<=innerWidth)&&a.every(e=>{const sp=e.querySelector('span');return sp.scrollWidth<=sp.clientWidth+1})})()`) && (await ev(narrow, TARGETS_OK)), await ev(narrow, TARGETS_DETAIL));
      check(`[${scheme}] ${slug} 320px で戻るバーの文字が 1 行に収まる`, await ev(narrow,
        `(()=>{const a=document.querySelector('#cbar a');return a.scrollWidth<=a.clientWidth+1&&a.getBoundingClientRect().height<=60})()`));
    }
    for (const slug of Object.keys(menus)) {
      await nav(narrow, `/${slug}`);
      check(`[${scheme}] ${slug} 320px で横はみ出しなし（縮小表示もなし）`, await ev(narrow, NO_OVERFLOW), await ev(narrow, OVERFLOW_DETAIL));
      await ev(narrow, `document.querySelectorAll('details').forEach(d=>d.open=true)`);
      check(`[${scheme}] ${slug} 320px で材料を開いても横はみ出しなし`, await ev(narrow, NO_OVERFLOW));
      check(`[${scheme}] ${slug} 320px で当たりが 48px 以上（開閉は 44px）`, await ev(narrow, TARGETS_OK), await ev(narrow, TARGETS_DETAIL));
      await shot(narrow, `narrow-320-${slug}-${scheme}`);
      await ev(narrow, `scrollTo(0,0)`);
    }
    await nav(narrow, "/pork-roast");
    check(`[${scheme}] 320px で題が横にはみ出さない`, await ev(narrow, `document.querySelector('h1').scrollWidth<=document.querySelector('h1').clientWidth`));
    await shot(narrow, `narrow-320-${scheme}`);

    check(`[${scheme}] コンソールのエラー・CSP 違反なし`, p.errors.length === 0 && narrow.errors.length === 0,
      [...p.errors, ...narrow.errors].join(" | "));
    await send("Target.closeTarget", { targetId: p.targetId });
    await send("Target.closeTarget", { targetId: narrow.targetId });
  }
  if (a11y.length) console.log(`\nアクセシビリティの実測で見つけたもの:\n  ${a11y.join("\n  ")}`);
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
