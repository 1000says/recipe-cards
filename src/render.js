// レシピデータ（recipes/*.json）からカード HTML と一覧 HTML を作る。
// 外部フォント・外部リソースは使わない（HTML 1 枚で完結させる）。

import { esc } from "./esc.js";
import { NAV_CSS, NAV_JS, renderAppbar, renderCrumbs, renderDrawer, renderWakeTool } from "./nav.js";

export { esc };

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MIN_SERVINGS = 1;
const MAX_SERVINGS = 8;

const SEG = new Intl.Segmenter("ja", { granularity: "word" });
const NO_BREAK_BEFORE = /^(?:[ぁ-ゖー]{1,3}|[、。，．・：；！？）」』】〕〉》ー〜])$/u;
const NO_BREAK_AFTER = /[（「『【〔〈《]$/u;
const BREAK_AFTER = /[ぁ-ゖ、。・]$/u;

/**
 * 見出しを文節ごとに折り返せるよう、語の境目に <wbr> を入れる（エスケープ済みの HTML を返す）。
 * 助詞・閉じ括弧の前と開き括弧の後には入れない。CSS の word-break:keep-all と組で使う
 * （Safari は word-break:auto-phrase に未対応のため、ビルド時に区切りを入れておく）。
 */
export function phrase(text) {
  let out = "";
  let prev = "";
  for (const { segment } of SEG.segment(String(text))) {
    // 文節の終わり＝ひらがな（助詞・送り仮名）か読点で終わる語の後でだけ区切る
    if (prev && BREAK_AFTER.test(prev) && !NO_BREAK_BEFORE.test(segment) && !NO_BREAK_AFTER.test(prev)) out += "<wbr>";
    out += esc(segment);
    prev = segment;
  }
  return out;
}

/** 分量の表示（元の実装と同じ丸め＝小数 1 桁）。 */
export function formatAmount(amount, unit) {
  return `${Math.round(amount * 10) / 10}${unit}`;
}

/**
 * レシピ 1 件を検証する。問題があればメッセージの配列を返す（空なら合格）。
 * @param {unknown} r
 * @returns {string[]}
 */
export function validateRecipe(r) {
  const errs = [];
  const isStr = (v) => typeof v === "string" && v.trim() !== "";
  const isStrList = (v) => Array.isArray(v) && v.length > 0 && v.every(isStr);
  if (!r || typeof r !== "object") return ["レシピがオブジェクトではない"];
  if (!isStr(r.slug) || !SLUG_RE.test(r.slug)) errs.push("slug は英小文字・数字・ハイフンのみ");
  for (const k of ["title", "kicker", "lead", "point", "source"]) {
    if (!isStr(r[k])) errs.push(`${k} が空`);
  }
  if (!Array.isArray(r.badges) || !r.badges.every(isStr)) errs.push("badges は文字列の配列");
  if (!Number.isInteger(r.servings) || r.servings < MIN_SERVINGS || r.servings > MAX_SERVINGS) {
    errs.push(`servings は ${MIN_SERVINGS}〜${MAX_SERVINGS} の整数`);
  }
  if (!Array.isArray(r.ingredients) || r.ingredients.length === 0) {
    errs.push("ingredients が空");
  } else {
    r.ingredients.forEach((ing, i) => {
      if (!ing || !isStr(ing.name)) errs.push(`ingredients[${i}].name が空`);
      if (!ing || typeof ing.amount !== "number" || !(ing.amount > 0)) errs.push(`ingredients[${i}].amount は正の数`);
      if (!ing || ing.unit !== "g") errs.push(`ingredients[${i}].unit は g のみ（体積表記は使わない）`);
    });
  }
  if (r.order !== undefined && !Number.isFinite(r.order)) errs.push("order は数（任意）");
  if (!isStrList(r.prep)) errs.push("prep（下処理）が空");
  if (!isStrList(r.steps)) errs.push("steps（作り方）が空");
  return errs;
}

// 全ページ共通の部品（docs/menu-pages.md §9 の標準）。色・寸法はここの変数だけを使い、ページ側に値を直書きしない。
// ライトは反転ではなく、白い面と線で区切る（影は補助）。ダークは面の明度差で区切る。
export const THEME_CSS = `
:root{--bg:#f6f2ec;--ink:#231f1b;--sub:#5c544a;--accent:#a87f5d;--accent-ink:#7f5535;--card:#ffffff;--line:#d9cebf;--ctl:#5c544a;--focus:#7f5535;--raise:0 1px 2px rgba(60,40,20,.07)}
@media (prefers-color-scheme: dark){:root{--bg:#17140f;--ink:#f2ead9;--sub:#a89c8a;--accent:#b08968;--accent-ink:#c9a27f;--card:#221e17;--line:#3a332a;--ctl:#a89c8a;--focus:#c9a27f;--raise:none}}
*{box-sizing:border-box;font-family:-apple-system,"Hiragino Sans","Noto Sans CJK JP",sans-serif}
html,body{margin:0;background:var(--bg);color:var(--ink)}
a:focus-visible,button:focus-visible,summary:focus-visible,input:focus-visible,[tabindex]:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.kicker{color:var(--accent-ink);font-size:13px;font-weight:700;letter-spacing:.12em}
.scale{display:flex;align-items:center;gap:10px}
.scale button{width:44px;height:44px;flex:none;border-radius:50%;border:1.5px solid var(--accent-ink);background:var(--card);color:var(--accent-ink);font-size:22px;line-height:1;cursor:pointer;touch-action:manipulation}
.scale .val{font-size:17px;font-weight:700;min-width:4.5em;text-align:center;font-variant-numeric:tabular-nums}
button[aria-disabled="true"]{opacity:.4;cursor:default}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
ul[role=list],ol[role=list]{list-style:none}${NAV_CSS}`;

// 料理カード（縦 1 ページ）。主要なレシピサイトと同じ順＝題 → 材料 → 下処理 → 作り方 → ポイント（docs/menu-pages.md §2.4）。
const CARD_CSS = `${THEME_CSS}
html{scroll-padding-top:72px}
body{line-height:1.7}
.page{max-width:680px;margin:0 auto;padding:12px 20px calc(40px + env(safe-area-inset-bottom))}
h1{font-size:clamp(1.6rem,7vw,2rem);line-height:1.3;margin:6px 0 8px;word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance;text-spacing-trim:trim-start}
.meta{color:var(--sub);font-size:.95rem;line-height:1.7;margin:0}
.badges{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 0;padding:0;list-style:none}
.badge{border:1px solid var(--accent);color:var(--accent-ink);border-radius:6px;padding:1px 10px;font-size:.85rem}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;margin-top:16px;padding:8px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.tool{display:flex;align-items:center;gap:10px}
.tool .lb{font-weight:700;font-size:.95rem}
section.blk{margin-top:28px}
h2{font-size:1.25rem;margin:0 0 10px;padding-bottom:6px;border-bottom:2px solid var(--line)}
table{width:100%;border-collapse:collapse;font-size:1.05rem}
td{padding:9px 2px;border-bottom:1px solid var(--line)}
td.g{text-align:right;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}
ul.prep{margin:0;padding-left:1.3em;font-size:1.05rem;line-height:1.85}
ol.steps{margin:0;padding:0;list-style:none;counter-reset:st}
ul.prep li,ol.steps li{scroll-margin-top:72px}
ol.steps li{display:flex;gap:14px;padding:14px 0;border-bottom:1px solid var(--line);counter-increment:st}
ol.steps li::before{content:counter(st);flex:none;display:flex;align-items:center;justify-content:center;width:2rem;height:2rem;border-radius:50%;background:var(--accent-ink);color:var(--card);font-weight:800;font-variant-numeric:tabular-nums}
.steptext{font-size:1.15rem;line-height:1.8;word-break:keep-all;overflow-wrap:anywhere;text-wrap:pretty;text-spacing-trim:trim-start}
.point{background:var(--card);border:1px solid var(--line);box-shadow:var(--raise);border-radius:12px;padding:16px;font-size:1rem;line-height:1.8;margin:0}
.src{margin-top:12px}
.backto{display:flex;flex-wrap:wrap;gap:8px;margin-top:28px;padding-top:16px;border-top:1px solid var(--line)}
.backto a{display:inline-flex;align-items:center;gap:6px;min-height:48px;padding:0 16px;border-radius:10px;border:1.5px solid var(--accent-ink);color:var(--accent-ink);font-weight:700;text-decoration:none}
@media (forced-colors: active){ol.steps li::before{border:1px solid CanvasText}}`;

// 人数の連動（元の実装と同じ丸め）。端のボタンは disabled にせず aria-disabled にする（キーボードのフォーカスを残すため）。
// 調理モード（Wake Lock）とドロワーは全ページ共通の NAV_JS が担う。
const CARD_JS = `
const card=document.getElementById('card'),base=Number(card.dataset.base),MIN=${MIN_SERVINGS},MAX=${MAX_SERVINGS};let serv=base;
const dec=document.getElementById('dec'),inc=document.getElementById('inc'),note=document.getElementById('note');
function off(b,v){b.setAttribute('aria-disabled',v?'true':'false')}
function setServ(v){serv=Math.max(MIN,Math.min(MAX,v));const t=serv+'人分';
document.getElementById('sv').textContent=t;document.getElementById('sv2').textContent=t;
off(dec,serv<=MIN);off(inc,serv>=MAX);if(note)note.hidden=serv===base;
document.querySelectorAll('[data-g]').forEach(e=>{const b=parseFloat(e.dataset.g);e.textContent=Math.round(b*serv/base*10)/10+e.dataset.u})}
dec.addEventListener('click',()=>setServ(serv-1));inc.addEventListener('click',()=>setServ(serv+1));
const q=Number(new URLSearchParams(location.search).get('serv'));setServ(Number.isInteger(q)&&q>=MIN&&q<=MAX?q:base);`;

/**
 * カード 1 枚の HTML を返す（縦 1 ページ）。
 * @param {object} r 検証済みのレシピ
 * @param {{menus?:object[], recipeCount?:number, home?:{slug:string,short:string}|null}} [ctx]
 *   menus: 献立（新しい順・ドロワー用）。home: この料理を含む最新の献立（戻る先。無ければ一覧へ戻る）。
 *   ui3: プレビュー（/preview/ui3・src/ui3.js）だけが渡す差し込み。未指定なら本番の HTML と 1 バイトも変わらない。
 */
export function renderCard(r, { menus = [], recipeCount = 0, home = null, ui3 = null } = {}) {
  const serv = `${r.servings}人分`;
  // 本文（下処理・手順・ポイント）にグラムが書かれているときだけ、人数を変えたら注記を出す
  const hasGrams = [...r.prep, ...r.steps, r.point].some((t) => /\d+(?:\.\d+)?g/.test(t));
  const badges = r.badges.length ? `<ul class="badges" role="list">${r.badges.map((b) => `<li class="badge">${esc(b)}</li>`).join("")}</ul>` : "";
  const rows = r.ingredients
    .map(
      (i) =>
        `<tr><td>${esc(i.name)}</td><td class="g"><span data-g="${i.amount}" data-u="${esc(i.unit)}">${esc(formatAmount(i.amount, i.unit))}</span></td></tr>`,
    )
    .join("");
  // 献立の段取りの行から、その手順へ直接飛べるように id を振る（/<slug>?from=<献立>#step-3）
  const prep = r.prep.map((p, i) => `<li id="prep-${i + 1}">${esc(p)}</li>`).join("");
  const steps = r.steps.map((s, i) => `<li id="step-${i + 1}"><span class="steptext">${phrase(s)}</span></li>`).join("");

  // 戻る先: この料理を含む最新の献立（ビルド時に決める）。?from=<献立> で、この料理を含む別の献立へ上書きできる
  const containing = Object.fromEntries(menus.filter((m) => m.dishes.some((d) => d.recipe === r.slug)).map((m) => [m.slug, m.short]));
  const back = home ? { href: `/${home.slug}`, label: home.short, menus: containing } : { href: "/", label: "一覧" };
  const crumbs = renderCrumbs([
    { href: "/", label: "一覧" },
    ...(home ? [{ href: `/${home.slug}`, label: home.short, home: true }] : []),
    { label: r.title },
  ]);
  const backLinks = home
    ? `<a href="/${esc(home.slug)}" data-home="back">${esc(`${home.short}へ戻る`)}</a><a href="/">一覧へ</a>`
    : `<a href="/">一覧へ戻る</a>`;
  const bar = renderAppbar({ back, title: r.title, ...(ui3 ? { pos: ui3.pos, below: ui3.below } : {}) });
  const drawer = ui3?.noDrawer ? "" : renderDrawer({ menus, recipeCount, current: r.slug, focusMenu: home?.slug, side: ui3?.side });
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${esc(r.title)}</title><style>${CARD_CSS}
</style><noscript><style>.scale button{display:none}</style></noscript>${ui3?.head ?? ""}</head><body>
${bar}
<main class="page" id="card" data-base="${r.servings}">
${ui3?.top ?? ""}${ui3?.noCrumbs ? "" : crumbs}
<div class="kicker">${esc(r.kicker)}</div><h1>${phrase(r.title)}</h1><p class="meta">${esc(r.lead)}</p>${badges}
<div class="tools"><div class="tool" role="group" aria-labelledby="h-serv"><span class="lb" id="h-serv">人数</span><div class="scale"><button type="button" id="dec" aria-label="人数を減らす">−</button><span class="val" id="sv" aria-live="polite">${serv}</span><button type="button" id="inc" aria-label="人数を増やす">＋</button></div></div>${renderWakeTool()}</div>
<section class="blk" aria-labelledby="h-ing"><h2 id="h-ing">材料（<span id="sv2">${serv}</span>）</h2><table>${rows}</table></section>
<section class="blk" aria-labelledby="h-prep"><h2 id="h-prep">下処理</h2><ul class="prep">${prep}</ul></section>
<section class="blk" aria-labelledby="h-steps"><h2 id="h-steps">作り方</h2><ol class="steps" role="list">${steps}</ol></section>
<section class="blk" aria-labelledby="h-point"><h2 id="h-point">ポイント</h2>${hasGrams ? `<p class="meta" id="note" hidden>本文中の分量は${r.servings}人分の量です</p>` : ""}<p class="point">${esc(r.point)}</p><p class="meta src">出典: ${esc(r.source)}</p></section>
${ui3?.noBackto ? "" : `<nav class="backto" aria-label="戻る">${backLinks}</nav>`}${ui3?.foot ?? ""}
</main><p class="sr" id="live" aria-live="polite"></p>${ui3?.bottom ?? ""}
${drawer}
<script>${CARD_JS}
</script><script>${NAV_JS}
</script></body></html>`;
}

/**
 * 一覧ページ（/）の HTML を返す。
 * @param {object[]} recipes 検証済みのレシピ（表示順）
 * @param {{slug:string,title:string,names:string,dishes:object[]}[]} menus 献立（新しい順）
 */
export function renderIndex(recipes, menus = [], ui3 = null) {
  const menuItems = menus
    .map(
      (m) =>
        `<li><a href="/${esc(m.slug)}"><span class="k">献立 ・ ${m.dishes.length}品</span><span class="t">${phrase(m.title)}</span><span class="m">${esc(m.names)}</span><span class="go" aria-hidden="true">›</span></a></li>`,
    )
    .join("");
  const items = recipes
    .map(
      (r) =>
        `<li><a href="/${esc(r.slug)}"><span class="k">${esc(r.kicker)}</span><span class="t">${phrase(r.title)}</span><span class="m">手順 ${r.steps.length}・${r.servings}人分</span><span class="go" aria-hidden="true">›</span></a></li>`,
    )
    .join("");
  const drawer = ui3?.noDrawer ? "" : renderDrawer({ menus, recipeCount: recipes.length, current: "", focusMenu: menus[0]?.slug, side: ui3?.side });
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>レシピカード</title><style>${THEME_CSS}
html{scroll-padding-top:72px}
main{padding:20px 20px 40px;max-width:640px;margin:0 auto}
main h1{font-size:26px;margin:4px 0 6px}
main h2{font-size:16px;color:var(--sub);margin:22px 0 10px}
main ul{margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
main a{position:relative;display:flex;flex-direction:column;gap:4px;padding:14px 36px 14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--card);box-shadow:var(--raise);color:var(--ink);text-decoration:none;min-height:44px}
main a:active{border-color:var(--accent)}
.k{color:var(--accent-ink);font-size:.8rem;font-weight:700;letter-spacing:.1em}
.t{font-size:17px;font-weight:700;line-height:1.4;word-break:keep-all;overflow-wrap:anywhere}
.m{color:var(--sub);font-size:13px}
.go{position:absolute;right:16px;top:50%;transform:translateY(-50%);color:var(--accent-ink);font-size:22px}
</style>${ui3?.head ?? ""}</head><body>
${renderAppbar({ title: "レシピカード", ...(ui3 ? { pos: ui3.pos, below: ui3.below } : {}) })}
<main>
${ui3?.top ?? ""}<h1>一覧</h1>
${menuItems ? `<h2 id="menus">献立</h2><ul role="list">${menuItems}</ul>` : ""}<h2 id="recipes">料理</h2><ul role="list">${items}</ul>${ui3?.foot ?? ""}
</main>${ui3?.bottom ?? ""}
${drawer}
<script>${NAV_JS}
</script></body></html>`;
}
