// 献立（menus/*.json）の検証と献立ページの HTML。設計は docs/menu-pages.md。
// 料理の本文は recipes/*.json だけが持ち、献立は料理の手順を「参照」して段取りを組む。
// ビルド時（Node）だけで使う。Worker は生成物しか読まない。

import { createHash } from "node:crypto";
import { LOOK_CSS } from "./look.js";
import { THEME_CSS } from "./render.js";

export const MEALS = { breakfast: "朝食", lunch: "昼食", dinner: "夕食" };
const PHASES = ["下準備", "調理", "仕上げ"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MIN_SERVINGS = 1;
export const MAX_SERVINGS = 8;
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
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.5a3 3 0 010 5M18 14.5c1.8.8 3 2.7 3 5"/>',
  dish: '<path d="M3 14h18M5 14a7 7 0 0114 0M12 5v2M2 18h20"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h0M3.5 12h0M3.5 18h0"/>',
  down: '<path d="M12 4v15M6 13l6 6 6-6"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  undo: '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3"/>',
};
export const icon = (name) =>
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

/** 料理の区分（kicker の「・」より前。例「メイン」）。切り替えの札に入る 1〜3 字でなければ「料理」にする。 */
export function course(r) {
  const c = r.kicker.split("・")[0].trim();
  return c && [...c].length <= 3 ? c : "料理";
}

/** 献立ページの部品の CSS。切り替えと配置（サイドバー）は menu-page.js の SB_CSS が後ろに足す。 */
export const MENU_CSS = `${THEME_CSS}
:root{--d0:#7d3c8c;--d1:#1f5f8b;--d2:#6e5100;--d3:#2f6b3a;--soon:#a3361f;--done:#f2ede6;--next:#fff3e2;--bar-h:60px}
@media (prefers-color-scheme: dark){:root{--d0:#d9a7e8;--d1:#8cc4ec;--d2:#e3c25a;--d3:#93d39f;--soon:#ffab91;--done:#191612;--next:#33291c}}
html{scroll-padding-top:calc(var(--bar-h) + 8px);scroll-padding-bottom:96px}
body{line-height:1.7}
.tabs{display:flex;gap:4px;max-width:520px;margin:0 auto;padding:3px;border-radius:12px;background:var(--done);border:1px solid var(--line)}
.tabs button{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;gap:6px;min-height:44px;border:0;border-radius:9px;background:transparent;color:var(--sub);font-size:.95rem;font-weight:600;cursor:pointer}
.tabs button[aria-selected="true"]{background:var(--accent-ink);color:var(--card);font-weight:700}
.tabs .n{font-size:.8rem;font-weight:600;font-variant-numeric:tabular-nums}
.thin{position:absolute;left:0;right:0;bottom:-1px;height:3px;background:transparent}
.thin i{display:block;height:100%;width:0;background:var(--accent-ink);transition:width .25s}
.wrap{max-width:760px;margin:0 auto;padding:16px 16px calc(104px + env(safe-area-inset-bottom))}
h1{font-size:clamp(1.5rem,6.5vw,2rem);line-height:1.3;margin:.35rem 0 .3rem;word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance}
.lead{color:var(--sub);font-size:.95rem;margin:0}
.ph{display:flex;align-items:center;gap:6px;margin:0 0 6px;font-size:.85rem;font-weight:700;letter-spacing:.04em;color:var(--sub)}
.alert{margin-top:14px;padding:10px 12px;border:1.5px solid var(--soon);border-radius:12px;background:var(--card)}
.alert .ph{color:var(--soon)}
.alert ul{margin:0;padding:0;font-size:.95rem}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;margin-top:14px;padding:8px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.tool{display:flex;align-items:center;gap:10px}
.tool .lb{display:flex;align-items:center;gap:6px;font-weight:700;font-size:.95rem}
.svnote{flex-basis:100%;margin:0;color:var(--sub);font-size:.85rem}
h2.phase{display:flex;align-items:baseline;gap:10px;margin:18px 0 8px;font-size:1.15rem}
h2.phase .pc{color:var(--sub);font-size:.85rem;font-weight:600;font-variant-numeric:tabular-nums}
h2.sec{font-size:1.15rem;margin:24px 0 8px}
ol.tl{margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.row{display:flex;align-items:stretch;padding:12px 14px 12px 0;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--raise);scroll-margin-top:calc(var(--bar-h) + 12px);scroll-margin-bottom:96px}
.chk{flex:none;display:flex;justify-content:center;width:52px;margin:-12px 0;padding-top:16px;cursor:pointer}
.chk input{width:26px;height:26px;margin:0;accent-color:var(--accent-ink);cursor:pointer}
.body{flex:1;min-width:0}
.src{display:flex;align-items:baseline;gap:6px;margin:0;color:var(--sub);font-size:.85rem;min-width:0}
.src .no{flex:none;font-weight:700;font-variant-numeric:tabular-nums}
.src .dn{flex:none;font-weight:700}
.src .k{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.d0{color:var(--d0)}.d1{color:var(--d1)}.d2{color:var(--d2)}.d3{color:var(--d3)}
.txt{margin:4px 0 0;font-size:1.15rem;line-height:1.75;word-break:keep-all;overflow-wrap:anywhere}
.note{display:flex;gap:6px;align-items:flex-start;margin:8px 0 0;padding:6px 10px;border-radius:8px;background:var(--bg);color:var(--ink);font-size:.9rem;font-weight:600}
.note .ico{margin-top:.3em;color:var(--accent-ink)}
.row.next{border:2px solid var(--accent-ink);background:var(--next);padding:11px 13px 11px 0}
.row.next .chk{margin:-11px 0;padding-top:15px}
.row.next .txt{font-size:1.35rem;font-weight:600;line-height:1.65}
.row.done{background:var(--done);box-shadow:none}
.row.done .txt{color:var(--sub);text-decoration:line-through;text-decoration-thickness:1px;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.row.done details,.row.done .note{display:none}
details{margin:4px 0 0}
summary{display:list-item;min-height:44px;padding:10px 0 0;color:var(--accent-ink);font-size:.9rem;font-weight:600;cursor:pointer;line-height:1.6}
table{width:100%;border-collapse:collapse;font-size:1rem}
td{padding:9px 4px;border-bottom:1px solid var(--line);vertical-align:top}
td.g{text-align:right;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}
.uses{display:flex;flex-wrap:wrap;gap:2px 10px;margin-top:2px;color:var(--sub);font-size:.85rem}
.uses .dn{font-weight:700}
.exp{display:inline-flex;align-items:center;gap:4px;margin-left:6px;padding:0 8px;border:1.5px solid var(--soon);border-radius:6px;color:var(--soon);font-size:.8rem;font-weight:700;white-space:nowrap;vertical-align:.1em}
.exp .ico{width:1em;height:1em}
.snote{display:block;color:var(--sub);font-size:.85rem}
summary.sub{margin-top:8px}
.foot{color:var(--sub);font-size:.85rem;margin-top:16px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 16px;border-radius:10px;border:1.5px solid var(--accent-ink);background:var(--card);color:var(--accent-ink);font-size:.95rem;font-weight:700;cursor:pointer;touch-action:manipulation}
.btn.solid{background:var(--accent-ink);color:var(--card)}
.btn.quiet{border-color:var(--ctl);color:var(--ink);font-weight:600}
.reset{margin-top:16px}
.dock{position:fixed;z-index:4;left:0;right:0;bottom:0;display:flex;align-items:center;gap:12px;padding:8px max(16px,env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:var(--card);border-top:1px solid var(--line)}
.dock .dc{flex:1;min-width:0;color:var(--sub);font-size:.9rem;font-weight:700;font-variant-numeric:tabular-nums}
.dock .btn{min-height:52px}
.dock #go-next{min-width:9em}
.dock .gi-ok,.dock #go-next.ok .gi-to{display:none}.dock #go-next.ok .gi-ok{display:contents}
.tocard{display:flex;align-items:center;gap:4px;min-height:44px;color:var(--accent-ink);font-size:.9rem;font-weight:700}
html.lock .dock{display:none}
@media (forced-colors: active){.tabs button[aria-selected="true"]{outline:3px solid CanvasText;outline-offset:-3px}.thin i{background:CanvasText;forced-color-adjust:none}.row.next{outline:2px solid CanvasText}.dock{border-top:1px solid CanvasText}}
@media (max-width:359.98px){.tabs .ico{display:none}.tabs button{font-size:.9rem}.dock .dc{display:none}}
@media (min-width:600px), (max-height:500px) and (min-width:480px){.appbar{display:flex;align-items:center;min-height:56px;padding-left:max(8px,env(safe-area-inset-left));padding-right:max(8px,env(safe-area-inset-right))}.appbar .bar{display:contents}.appbar .ttl{flex:1;min-width:0;order:1}}
@media (max-height:500px){.dock{padding-top:4px;padding-bottom:calc(4px + env(safe-area-inset-bottom))}.dock .btn{min-height:48px}}
[hidden]{display:none!important}${LOOK_CSS}`;
