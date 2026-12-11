// 献立（menus/*.json）の検証と献立ページの HTML。設計は docs/menu-pages.md。
// 料理の本文は recipes/*.json だけが持ち、献立は料理の手順を「参照」して段取りを組む。
// ビルド時（Node）だけで使う。Worker は生成物しか読まない。

import { createHash } from "node:crypto";
import { esc, formatAmount, phrase, THEME_CSS } from "./render.js";

export const MEALS = { breakfast: "朝食", lunch: "昼食", dinner: "夕食" };
const PHASES = ["下準備", "調理", "仕上げ"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_SERVINGS = 1;
const MAX_SERVINGS = 8;
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
// 料理の札の色（4 色まで。文字の札と組で使い、色だけで区別させない）
const MAX_DISHES = 4;
// 材料と在庫の表で畳む調味料・油（名前で判定。無ければ主な材料に並ぶ）
export const SEASONINGS = new Set(["塩", "黒こしょう", "こしょう", "オリーブオイル", "サラダ油", "バター", "砂糖", "しょうゆ", "酢", "バルサミコ酢", "白ワイン", "レモン汁", "薄力粉", "ごま油", "みりん", "酒"]);

/** 参照先の本文のハッシュ（SHA-256 の先頭 8 桁）。レシピを直すと献立の参照が一致しなくなる。 */
export function textHash(text) {
  return createHash("sha256").update(String(text), "utf8").digest("hex").slice(0, 8);
}

/** 材料名から括弧書きを除いた、合算に使う名前。 */
export function ingredientKey(name) {
  return String(name).replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "").trim();
}

function parseDay(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

/** 参照の行（{dish, prep|step}）が指す本文。無ければ undefined。 */
function refText(recipe, item) {
  if (!recipe) return undefined;
  if (Number.isInteger(item.prep)) return recipe.prep[item.prep - 1];
  if (Number.isInteger(item.step)) return recipe.steps[item.step - 1];
  return undefined;
}

/**
 * 料理をまたいで材料を合算する（括弧書きを除いた名前で）。分量は献立の人数に換算する。
 * @returns {{name:string, amount:number, unit:string, uses:{dish:string, amount:number}[]}[]}
 */
export function aggregate(menu, recipes) {
  const rows = new Map();
  for (const d of menu.dishes) {
    const r = recipes[d.recipe];
    for (const ing of r.ingredients) {
      const name = ingredientKey(ing.name);
      const amount = (ing.amount * menu.servings) / r.servings;
      const row = rows.get(name) ?? { name, amount: 0, unit: ing.unit, uses: [] };
      row.amount += amount;
      row.uses.push({ dish: d.recipe, amount });
      rows.set(name, row);
    }
  }
  return [...rows.values()];
}

/**
 * 献立 1 件を検証する。問題があればメッセージの配列を返す（空なら合格）。
 * @param {unknown} m
 * @param {Record<string, object>} recipes slug → 検証済みのレシピ
 */
export function validateMenu(m, recipes) {
  const errs = [];
  const isStr = (v) => typeof v === "string" && v.trim() !== "";
  if (!m || typeof m !== "object") return ["献立がオブジェクトではない"];
  if (!parseDay(m.date)) errs.push("date は YYYY-MM-DD");
  if (!Object.hasOwn(MEALS, m.meal ?? "")) errs.push(`meal は ${Object.keys(MEALS).join("・")} のどれか`);
  if (m.slug !== `${m.date}-${m.meal}`) errs.push("slug は <date>-<meal>");
  if (!isStr(m.lead)) errs.push("lead が空");
  if (m.issued_at !== undefined && !parseDay(m.issued_at)) errs.push("issued_at は YYYY-MM-DD");
  if (!Number.isInteger(m.servings) || m.servings < MIN_SERVINGS || m.servings > MAX_SERVINGS) {
    errs.push(`servings は ${MIN_SERVINGS}〜${MAX_SERVINGS} の整数`);
  }
  if (!Array.isArray(m.dishes) || m.dishes.length === 0 || m.dishes.length > MAX_DISHES) {
    errs.push(`dishes は 1〜${MAX_DISHES} 品`);
    return errs;
  }
  const dishSet = new Set();
  for (const [i, d] of m.dishes.entries()) {
    if (!d || !Object.hasOwn(recipes, d.recipe ?? "")) errs.push(`dishes[${i}].recipe が recipes/ に無い`);
    else if (dishSet.has(d.recipe)) errs.push(`dishes[${i}].recipe ${d.recipe} が重複`);
    else dishSet.add(d.recipe);
    if (!d || !isStr(d.label) || [...d.label].length > 3) errs.push(`dishes[${i}].label は 1〜3 字`);
  }
  if (errs.length) return errs;

  // 段取り: 全料理の全下処理・全手順がちょうど 1 回ずつ。同じ料理の作り方の順は変えない。
  if (!Array.isArray(m.timeline) || m.timeline.length === 0) {
    errs.push("timeline が空");
    return errs;
  }
  const seen = new Map(); // "dish|prep|1" → 回数
  const lastIdx = new Map(); // "dish|prep" → 直前の番号
  let phaseIdx = -1;
  for (const [pi, ph] of m.timeline.entries()) {
    const at = PHASES.indexOf(ph?.phase);
    if (at < 0) errs.push(`timeline[${pi}].phase は ${PHASES.join("・")} のどれか`);
    else if (at <= phaseIdx) errs.push(`timeline[${pi}].phase は ${PHASES.join("→")} の順で 1 回ずつ`);
    else phaseIdx = at;
    if (!Array.isArray(ph?.items) || ph.items.length === 0) {
      errs.push(`timeline[${pi}].items が空`);
      continue;
    }
    for (const [ii, it] of ph.items.entries()) {
      const where = `timeline[${pi}].items[${ii}]`;
      const kinds = ["prep", "step"].filter((k) => it && it[k] !== undefined);
      if (!it || !dishSet.has(it.dish)) {
        errs.push(`${where}.dish が dishes に無い`);
        continue;
      }
      if (kinds.length !== 1 || !Number.isInteger(it[kinds[0]])) {
        errs.push(`${where} は prep か step の番号を 1 つだけ持つ`);
        continue;
      }
      const kind = kinds[0];
      const text = refText(recipes[it.dish], it);
      if (text === undefined) {
        errs.push(`${where} ${it.dish} の ${kind} ${it[kind]} が無い`);
        continue;
      }
      if (it.hash !== textHash(text)) errs.push(`${where} の hash が本文と一致しない（${it.dish} ${kind} ${it[kind]}＝${textHash(text)}）`);
      if (it.note !== undefined && !isStr(it.note)) errs.push(`${where}.note が空`);
      const key = `${it.dish}|${kind}|${it[kind]}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      const lk = `${it.dish}|${kind}`;
      // 作り方は順に意味があるので元の順を守らせる（下処理どうしは独立した作業なので順は自由）
      if (kind === "step" && (lastIdx.get(lk) ?? 0) >= it[kind]) errs.push(`${where} ${it.dish} の作り方の順が元のレシピと違う`);
      lastIdx.set(lk, it[kind]);
    }
  }
  for (const d of m.dishes) {
    const r = recipes[d.recipe];
    for (const [kind, list] of [["prep", r.prep], ["step", r.steps]]) {
      list.forEach((_, i) => {
        const n = seen.get(`${d.recipe}|${kind}|${i + 1}`) ?? 0;
        if (n !== 1) errs.push(`${d.recipe} の ${kind} ${i + 1} が段取りに ${n} 回（ちょうど 1 回にする）`);
      });
    }
  }

  // 在庫: 合算後の材料名と完全一致・期限は日付の形
  if (m.stock !== undefined) {
    const names = new Set(aggregate(m, recipes).map((r) => r.name));
    if (!Array.isArray(m.stock)) errs.push("stock は配列");
    else {
      const stockSeen = new Set();
      m.stock.forEach((s, i) => {
        if (!s || !names.has(s.name)) errs.push(`stock[${i}].name「${s?.name}」が合算後の材料名に無い`);
        else if (stockSeen.has(s.name)) errs.push(`stock[${i}].name「${s.name}」が重複`);
        else stockSeen.add(s.name);
        if (s && s.expires_on !== undefined && !parseDay(s.expires_on)) errs.push(`stock[${i}].expires_on は YYYY-MM-DD`);
        if (s && s.note !== undefined && !isStr(s.note)) errs.push(`stock[${i}].note が空`);
      });
    }
  }
  return errs;
}

// 機能のアイコン（線 2px・currentColor・読み上げは隣の文字が担う）
const ICON = {
  steps: '<path d="M4 6l2 2 3-3M4 13l2 2 3-3M12 7h8M12 14h8M4 20h0M12 20h8"/>',
  basket: '<path d="M3 9h18l-2 11H5L3 9zM8 9l4-6 4 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  parallel: '<path d="M4 7h13l-3-3M20 17H7l3 3"/>',
};
const icon = (name) =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

/** 献立の日付から見た期限の印（期限が無ければ null）。 */
export function expiryLabel(menuDate, expiresOn) {
  if (!expiresOn) return null;
  const days = Math.round((parseDay(expiresOn) - parseDay(menuDate)) / 86400000);
  if (days < 0) return { text: `期限切れ（${-days}日前）`, soon: true };
  if (days === 0) return { text: "期限 今日", soon: true };
  return { text: `期限 あと${days}日`, soon: days <= 2 };
}

/** 「12月11日（木）の夕食」 */
export function menuTitle(m) {
  const d = parseDay(m.date);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WEEK[d.getUTCDay()]}）の${MEALS[m.meal]}`;
}

/** 料理の区分（kicker の「・」より前。例「メイン」）。 */
function course(r) {
  return r.kicker.split(" ・ ")[0];
}

const MENU_CSS = `${THEME_CSS}
:root{--d0:#7d3c8c;--d1:#1f5f8b;--d2:#7a5a00;--d3:#2f6b3a;--soon:#a3361f;--done:#f3ece2}
@media (prefers-color-scheme: dark){:root{--d0:#d9a7e8;--d1:#8cc4ec;--d2:#e3c25a;--d3:#93d39f;--soon:#ffab91;--done:#2a251d}}
body{padding:24px 18px 48px;max-width:680px;margin:0 auto;line-height:1.7}
.kicker{color:var(--accent-ink);font-size:13px;font-weight:700;letter-spacing:.12em}
h1{font-size:clamp(24px,7vw,30px);line-height:1.3;margin:6px 0 6px;word-break:keep-all;overflow-wrap:anywhere}
.lead{color:var(--sub);font-size:15px;margin:0}
.alert{display:flex;gap:8px;align-items:flex-start;margin:12px 0 0;padding:10px 14px;border:1px solid var(--soon);border-radius:12px;color:var(--ink);font-size:14.5px}
.alert b{color:var(--soon);white-space:nowrap}
.dishes{list-style:none;margin:14px 0 0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:6px}
.dishes a{display:flex;align-items:center;gap:10px;padding:8px 30px 8px 10px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);text-decoration:none;position:relative;min-height:44px}
.dishes a:focus-visible,button:focus-visible,summary:focus-visible,input:focus-visible{outline:2px solid var(--accent-ink);outline-offset:2px}
.dishes .t{flex:1;min-width:0;font-weight:700;font-size:15px;line-height:1.4;word-break:keep-all;overflow-wrap:anywhere}
.dishes .c{flex:none;color:var(--sub);font-size:12.5px;white-space:nowrap}
@media (max-width:400px){.dishes .c{display:none}}
.dishes .go{position:absolute;right:12px;color:var(--accent-ink);font-size:20px}
.tag{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:2.4em;height:24px;padding:0 6px;border:1.5px solid currentColor;border-radius:6px;font-size:13px;font-weight:800;background:var(--card)}
.d0{color:var(--d0)}.d1{color:var(--d1)}.d2{color:var(--d2)}.d3{color:var(--d3)}
.scale{display:flex;align-items:center;gap:6px}
.scale button,.reset{min-width:44px;height:44px;border-radius:999px;border:1px solid var(--accent);background:transparent;color:var(--accent-ink);font-size:20px;cursor:pointer}
.scale .val{font-size:15px;font-weight:700;min-width:4em;text-align:center}
button[aria-disabled="true"]{opacity:.4;cursor:default}
.tabs{position:sticky;top:0;z-index:2;display:flex;gap:6px;margin:20px -18px 0;padding:8px 18px;background:var(--bg);border-bottom:1px solid var(--line)}
.tabs button{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;min-height:44px;border:1px solid var(--line);border-radius:999px;background:var(--card);color:var(--sub);font-size:15px;font-weight:600;cursor:pointer}
.tabs button[aria-selected="true"]{background:var(--accent-ink);border-color:var(--accent-ink);color:var(--card);font-weight:700}
h2{font-size:18px;margin:18px 0 8px;padding:4px 0}
#panel-steps h2{position:sticky;top:61px;z-index:1;background:var(--bg)}
.ico{flex:none;width:18px;height:18px}
.prog{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:12px 0 0;color:var(--sub);font-size:14px;flex-wrap:wrap}
.reset{font-size:14px;padding:0 14px}
ol.tl{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.row{display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card);scroll-margin-top:110px}
.row.next{border:2px solid var(--accent-ink);background:color-mix(in srgb,var(--accent) 10%,var(--card))}
.row.next .txt{font-size:18px;font-weight:600}
.row.done{background:var(--done)}
.row.done .txt{color:var(--sub);text-decoration:line-through;text-decoration-thickness:1px;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.row.done details{display:none}
.row.done .note{background:none;color:var(--sub);font-weight:400}
.chk{flex:none;display:flex;align-items:center;justify-content:center;width:44px;height:44px;margin:-8px 0 -8px -8px;cursor:pointer}
.chk input{width:22px;height:22px;margin:0;accent-color:var(--accent-ink);cursor:pointer}
.body{flex:1;min-width:0}
.head{display:flex;align-items:center;gap:8px}
.no{flex:none;min-width:1.8em;font-weight:700;font-size:14px;color:var(--sub)}
.src{flex:1;min-width:0;color:var(--sub);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nx{display:none;flex:none;margin-left:auto;padding:1px 10px;border-radius:999px;background:var(--accent-ink);color:var(--card);font-size:13px;font-weight:700}
.row.next .nx{display:inline-block}
.txt{margin:6px 0 0;font-size:16.5px;line-height:1.75;word-break:keep-all;overflow-wrap:anywhere}
.note{display:flex;gap:6px;align-items:flex-start;margin:8px 0 0;padding:6px 10px;border-radius:8px;background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--ink);font-size:14px;font-weight:600}
.note .ico{width:16px;height:16px;margin-top:3px}
details{margin:6px 0 0}
summary{color:var(--sub);font-size:13.5px;cursor:pointer;min-height:44px;display:list-item;padding:10px 0 0;line-height:1.6}
table{width:100%;border-collapse:collapse;font-size:15px}
td{padding:7px 2px;border-bottom:1px solid var(--line);vertical-align:top}
td.g{text-align:right;font-weight:600;white-space:nowrap}
.uses{display:block;color:var(--sub);font-size:12.5px}
.exp{display:inline-block;margin-left:6px;padding:0 8px;border:1px solid var(--soon);border-radius:999px;color:var(--soon);font-size:12px;font-weight:700;white-space:nowrap}
.snote{display:block;color:var(--sub);font-size:12.5px}
.uses .tag{height:20px;min-width:2em;font-size:12px;margin-right:4px}
summary.sub{display:list-item;margin-top:10px;font-size:14px}
.points{margin:0;padding-left:0;list-style:none;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.points li{display:flex;gap:10px;align-items:flex-start;font-size:15px}
.foot{color:var(--sub);font-size:13px;margin-top:18px}
[hidden]{display:none!important}
@media (prefers-reduced-motion: reduce){*{scroll-behavior:auto!important}}`;

// 献立ページのスクリプト（タブ・人数の連動・段取りのチェック〔端末に保存〕・次の行の強調）。
const MENU_JS = `
const root=document.getElementById('menu'),slug=root.dataset.slug,base=Number(root.dataset.base),MIN=${MIN_SERVINGS},MAX=${MAX_SERVINGS};
function off(b,v){b.setAttribute('aria-disabled',v?'true':'false')}
const tabs=[...document.querySelectorAll('[role=tab]')];
function show(t,focus){tabs.forEach(x=>{const on=x===t;x.setAttribute('aria-selected',on?'true':'false');x.tabIndex=on?0:-1;document.getElementById(x.getAttribute('aria-controls')).hidden=!on});if(focus)t.focus()}
tabs.forEach((t,i)=>{t.addEventListener('click',()=>show(t));t.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();show(tabs[(i+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length],true)}else if(e.key==='Home'||e.key==='End'){e.preventDefault();show(tabs[e.key==='Home'?0:tabs.length-1],true)}})});
let serv=base;const dec=document.getElementById('dec'),inc=document.getElementById('inc');
function setServ(v){serv=Math.max(MIN,Math.min(MAX,v));document.querySelectorAll('.sv').forEach(e=>e.textContent=serv+'人分');off(dec,serv<=MIN);off(inc,serv>=MAX);document.querySelectorAll('.bo').forEach(e=>e.hidden=serv!==base);
document.querySelectorAll('[data-g]').forEach(e=>{const b=parseFloat(e.dataset.g);e.textContent=Math.round(b*serv/base*10)/10+e.dataset.u})}
dec.addEventListener('click',()=>setServ(serv-1));inc.addEventListener('click',()=>setServ(serv+1));setServ(base);
const KEY='rc-menu:'+slug,rows=[...document.querySelectorAll('.row')],prog=document.getElementById('prog');
function load(){try{return new Set(JSON.parse(localStorage.getItem(KEY)||'[]'))}catch(e){return new Set()}}
function save(s){try{localStorage.setItem(KEY,JSON.stringify([...s]))}catch(e){}}
let done=load();
function paint(scroll){let next=null;rows.forEach(r=>{const d=done.has(r.dataset.i);r.classList.toggle('done',d);r.querySelector('input').checked=d;r.classList.remove('next');if(!d&&!next)next=r});
if(next)next.classList.add('next');prog.textContent='済 '+rows.filter(r=>done.has(r.dataset.i)).length+' / '+rows.length;
if(scroll&&next&&done.size)next.scrollIntoView({block:'center'})}
rows.forEach(r=>r.querySelector('input').addEventListener('change',e=>{e.target.checked?done.add(r.dataset.i):done.delete(r.dataset.i);save(done);paint(false)}));
document.getElementById('reset').addEventListener('click',()=>{done=new Set();save(done);paint(false)});
paint(true);`;

/**
 * 献立ページの HTML を返す。
 * @param {object} m 検証済みの献立
 * @param {Record<string, object>} recipes slug → 検証済みのレシピ
 */
export function renderMenu(m, recipes) {
  const cls = Object.fromEntries(m.dishes.map((d, i) => [d.recipe, `d${i}`]));
  const label = Object.fromEntries(m.dishes.map((d) => [d.recipe, d.label]));
  const tag = (slug) => `<span class="tag ${cls[slug]}" aria-hidden="true">${esc(label[slug])}</span>`;
  const g = (amount, unit) => `<span data-g="${Math.round(amount * 1000) / 1000}" data-u="${esc(unit)}">${esc(formatAmount(amount, unit))}</span>`;
  const title = menuTitle(m);
  const stock = new Map((m.stock ?? []).map((s) => [s.name, s]));
  const agg = aggregate(m, recipes);

  // 期限が近い在庫（見出しの下に出す）。量は献立の人数のときの値で固定する（人数で在庫は増えない）
  const soon = agg
    .map((row) => ({ row, s: stock.get(row.name), e: expiryLabel(m.date, stock.get(row.name)?.expires_on) }))
    .filter((x) => x.e?.soon);
  const alert = soon.length
    ? `<p class="alert" id="soon">${icon("clock")}<span>期限が近い在庫を使います：${soon.map((x) => `<b>${esc(x.row.name)}</b> ${esc(formatAmount(x.row.amount, x.row.unit))}（${m.servings}人分・${esc(x.e.text)}）`).join("、")}</span></p>`
    : "";

  const dishes = m.dishes
    .map((d) => {
      const r = recipes[d.recipe];
      return `<li><a href="/${esc(d.recipe)}">${tag(d.recipe)}<span class="t">${phrase(r.title)}</span><span class="c">${esc(course(r))}</span><span class="go" aria-hidden="true">›</span></a></li>`;
    })
    .join("");

  const ingTable = (r) =>
    `<table>${r.ingredients.map((i) => `<tr><td>${esc(i.name)}</td><td class="g">${g((i.amount * m.servings) / r.servings, i.unit)}</td></tr>`).join("")}</table>`;

  let n = 0;
  const phases = m.timeline
    .map((ph) => {
      const items = ph.items
        .map((it) => {
          const r = recipes[it.dish];
          const kind = it.prep !== undefined ? "prep" : "step";
          const num = it[kind];
          const text = kind === "prep" ? r.prep[num - 1] : r.steps[num - 1];
          const id = `${it.dish}:${kind}:${num}`;
          n += 1;
          const src = `${kind === "prep" ? "下処理" : "作り方"} ${num}`;
          return `<li class="row" data-i="${esc(id)}" id="r${n}"><label class="chk"><input type="checkbox" aria-label="${esc(`${n}. ${r.title} ${src}を済にする`)}"></label><div class="body"><div class="head"><span class="no">${n}</span>${tag(it.dish)}<span class="src">${esc(src)} ・ ${esc(r.title)}</span><span class="nx">次</span></div><p class="txt">${esc(text)}</p>${it.note ? `<p class="note">${icon("parallel")}<span>${esc(it.note)}</span></p>` : ""}<details><summary>材料（<span class="sv">${m.servings}人分</span>）</summary>${ingTable(r)}</details></div></li>`;
        })
        .join("");
      return `<h2>${esc(ph.phase)}</h2><ol class="tl">${items}</ol>`;
    })
    .join("");

  const points = m.dishes
    .map((d) => `<li>${tag(d.recipe)}<span><b>${esc(recipes[d.recipe].title)}</b>　${esc(recipes[d.recipe].point)}</span></li>`)
    .join("");

  const aggRow = (row) => {
    const s = stock.get(row.name);
    const e = expiryLabel(m.date, s?.expires_on);
    // 1 品だけで使う材料は札だけ（量は右の合計と同じなので書かない）
    const uses =
      row.uses.length === 1
        ? `<span class="uses">${tag(row.uses[0].dish)}</span>`
        : `<span class="uses">${row.uses.map((u) => `${esc(label[u.dish])} ${g(u.amount, row.unit)}`).join("・")}</span>`;
    // 在庫の注記は献立の人数のときの話（人数を変えたら隠す）
    const note = s?.note ? `<span class="snote bo">${esc(`${m.servings}人分で${s.note}`)}</span>` : "";
    return `<tr><td>${esc(row.name)}${e ? `<span class="exp">${esc(e.text)}</span>` : ""}${uses}${note}</td><td class="g">${g(row.amount, row.unit)}</td></tr>`;
  };
  // 期限の印がある材料を先頭へ。調味料・油は畳む（名前の一覧で判定）
  const soonFirst = [...agg].sort((a, b) => Number(!!expiryLabel(m.date, stock.get(b.name)?.expires_on)) - Number(!!expiryLabel(m.date, stock.get(a.name)?.expires_on)));
  const main = soonFirst.filter((row) => !SEASONINGS.has(row.name));
  const seas = soonFirst.filter((row) => SEASONINGS.has(row.name));
  const aggRows = `<table>${main.map(aggRow).join("")}</table>${seas.length ? `<details><summary class="sub">調味料・油（${seas.length}品）</summary><table>${seas.map(aggRow).join("")}</table></details>` : ""}`;

  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)}</title><style>${MENU_CSS}
</style></head><body>
<main id="menu" data-slug="${esc(m.slug)}" data-base="${m.servings}" data-date="${esc(m.date)}" data-meal="${esc(m.meal)}" data-dishes="${esc(m.dishes.map((d) => d.recipe).join(" "))}">
<div class="kicker">献立 ・ ${m.dishes.length}品</div><h1>${phrase(title)}</h1><p class="lead">${esc(m.lead)}</p>${alert}
<ul class="dishes" aria-label="料理（押すと 1 品ずつのカードを開きます）">${dishes}</ul>
<div class="prog"><div class="scale"><button type="button" id="dec" aria-label="人数を減らす">−</button><span class="val sv" aria-live="polite">${m.servings}人分</span><button type="button" id="inc" aria-label="人数を増やす">＋</button></div><span id="prog" aria-live="polite">済 0 / ${n}</span><button type="button" class="reset" id="reset">最初から</button></div>
<div class="tabs" role="tablist" aria-label="表示の切り替え"><button type="button" role="tab" id="tab-steps" aria-controls="panel-steps" aria-selected="true">${icon("steps")}段取り</button><button type="button" role="tab" id="tab-ings" aria-controls="panel-ings" aria-selected="false" tabindex="-1">${icon("basket")}材料と在庫</button></div>
<section id="panel-steps" role="tabpanel" aria-labelledby="tab-steps">
${phases}
<h2>料理ごとのポイント</h2><ul class="points">${points}</ul>
</section>
<section id="panel-ings" role="tabpanel" aria-labelledby="tab-ings" hidden>
<h2>材料の合計（<span class="sv">${m.servings}人分</span>）</h2>${aggRows}
<p class="foot">名前の括弧書きを除いて、料理をまたいで合算しています。期限の印は${esc(title.replace(/の.+$/, ""))}を基準にしています。期限の記録が無い材料には印を付けていません。</p>
</section>
</main>
<script>${MENU_JS}
</script></body></html>`;
}
