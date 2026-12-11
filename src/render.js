// レシピデータ（recipes/*.json）からカード HTML と一覧 HTML を作る。
// 外部フォント・外部リソースは使わない（HTML 1 枚で完結させる）。

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MIN_SERVINGS = 1;
const MAX_SERVINGS = 8;

/** HTML の本文・属性値に入れる文字列をエスケープする。 */
export function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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
@media (prefers-reduced-motion: reduce){*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}}`;

const CARD_CSS = `${THEME_CSS}
html,body{height:100%}
.deck{display:flex;height:100dvh;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}
.deck::-webkit-scrollbar{display:none}
.slide{min-width:100%;height:100%;scroll-snap-align:start;padding:28px 24px 112px;overflow-y:auto;display:flex;flex-direction:column}
h1{font-size:clamp(26px,8.2vw,30px);line-height:1.3;margin:10px 0 8px;word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance;text-spacing-trim:trim-start}
.meta{color:var(--sub);font-size:14px;line-height:1.7}
.badge{display:inline-block;border:1px solid var(--accent);color:var(--accent-ink);border-radius:999px;padding:2px 12px;font-size:13px;margin:14px 6px 0 0}
h2{font-size:21px;margin:6px 0 14px}
table{width:100%;border-collapse:collapse;font-size:16px}
td{padding:9px 2px;border-bottom:1px solid var(--line)}
td.g{text-align:right;font-weight:600;white-space:nowrap}
.deck .scale{margin-top:22px;gap:14px}
ul,ol{font-size:16.5px;line-height:1.85;padding-left:22px;margin:4px 0}
.stepnum{font-size:64px;font-weight:800;color:var(--accent);line-height:1;margin-top:8px}
.steptext{font-size:clamp(20px,5.8vw,24px);line-height:1.8;margin-top:18px;word-break:keep-all;overflow-wrap:anywhere;text-wrap:pretty;text-spacing-trim:trim-start}
.point{background:var(--card);border:1px solid var(--line);box-shadow:var(--raise);border-radius:14px;padding:16px;font-size:15.5px;line-height:1.8}
.dots{position:fixed;bottom:18px;left:0;right:0;display:flex;justify-content:center;align-items:center;gap:7px;pointer-events:none}
.dot{width:7px;height:7px;border-radius:50%;background:var(--line);transition:width .2s}
.dot.on{background:var(--accent);width:18px;border-radius:4px}
.nav{position:fixed;bottom:44px;right:16px;display:flex;gap:8px}
.nav button{border:1.5px solid var(--accent-ink);background:var(--card);color:var(--ink);border-radius:999px;padding:10px 16px;font-size:14px;min-height:44px;cursor:pointer}
`;

// 元の実装と同じ挙動（スワイプ・ドット・前へ/次へ・人数連動）。innerWidth ではなく
// デッキ自身の幅で位置を出し、矢印キーでも移動できるようにした。端のボタンは disabled に
// せず aria-disabled にする（disabled にするとキーボードのフォーカスが消えるため）。
const CARD_JS = `
const deck=document.getElementById('deck'),dots=document.getElementById('dots'),live=document.getElementById('live');
const slides=[...deck.children];slides.forEach(()=>{const d=document.createElement('div');d.className='dot';dots.appendChild(d)});
const prev=document.getElementById('prev'),next=document.getElementById('next');
const still=matchMedia('(prefers-reduced-motion: reduce)');
function off(b,v){b.setAttribute('aria-disabled',v?'true':'false')}
function w(){return deck.clientWidth||innerWidth}
function cur(){return Math.round(deck.scrollLeft/w())}
let last=-1;
function sync(){const c=cur();[...dots.children].forEach((d,i)=>d.classList.toggle('on',i===c));off(prev,c<=0);off(next,c>=slides.length-1);
if(c!==last){if(last>=0)live.textContent=(c+1)+' / '+slides.length+' '+slides[c].getAttribute('aria-label');last=c}}
deck.addEventListener('scroll',()=>requestAnimationFrame(sync));sync();
function go(d){const t=Math.max(0,Math.min(slides.length-1,cur()+d));deck.scrollTo({left:t*w(),behavior:still.matches?'auto':'smooth'})}
prev.addEventListener('click',()=>go(-1));next.addEventListener('click',()=>go(1));
addEventListener('keydown',e=>{if(e.altKey||e.metaKey||e.ctrlKey)return;if(e.key==='ArrowRight'){e.preventDefault();go(1)}else if(e.key==='ArrowLeft'){e.preventDefault();go(-1)}});
const base=Number(deck.dataset.base),MIN=${MIN_SERVINGS},MAX=${MAX_SERVINGS};let serv=base;
const dec=document.getElementById('dec'),inc=document.getElementById('inc'),note=document.getElementById('note');
function setServ(v){serv=Math.max(MIN,Math.min(MAX,v));const t=serv+'人分';
document.getElementById('sv').textContent=t;document.getElementById('sv2').textContent=t;
off(dec,serv<=MIN);off(inc,serv>=MAX);if(note)note.hidden=serv===base;
document.querySelectorAll('[data-g]').forEach(e=>{const b=parseFloat(e.dataset.g);e.textContent=Math.round(b*serv/base*10)/10+e.dataset.u})}
dec.addEventListener('click',()=>setServ(serv-1));inc.addEventListener('click',()=>setServ(serv+1));setServ(base);`;

/**
 * カード 1 枚の HTML を返す。
 * @param {object} r 検証済みのレシピ
 */
export function renderCard(r) {
  const total = 4 + r.steps.length; // 表紙・材料・下処理・作り方 n・仕上げ
  const n = r.steps.length;
  const serv = `${r.servings}人分`;
  // 本文（下処理・手順・ポイント）にグラムが書かれているときだけ、人数を変えたら注記を出す
  const hasGrams = [...r.prep, ...r.steps, r.point].some((t) => /\d+(?:\.\d+)?g/.test(t));
  const badges = r.badges.map((b) => `<span class="badge">${esc(b)}</span>`).join("");
  const rows = r.ingredients
    .map(
      (i) =>
        `<tr><td>${esc(i.name)}</td><td class="g"><span data-g="${i.amount}" data-u="${esc(i.unit)}">${esc(formatAmount(i.amount, i.unit))}</span></td></tr>`,
    )
    .join("");
  const prep = r.prep.map((p) => `<li>${esc(p)}</li>`).join("");
  const steps = r.steps
    .map(
      (s, i) =>
        `<section class="slide" role="group" aria-roledescription="スライド" aria-label="作り方 ${i + 1}"><div class="kicker">作り方 ${i + 1} / ${n}</div><div class="stepnum" aria-hidden="true">${i + 1}</div><div class="steptext">${phrase(s)}</div></section>`,
    )
    .join("\n");

  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(r.title)}</title><style>${CARD_CSS}
</style></head><body>
<main class="deck" id="deck" data-base="${r.servings}">
<section class="slide" role="group" aria-roledescription="スライド" aria-label="表紙"><div class="kicker">${esc(r.kicker)}</div><h1>${phrase(r.title)}</h1><div class="meta">${esc(r.lead)}</div><div>${badges}</div>
<div class="scale"><button type="button" id="dec" aria-label="人数を減らす">−</button><span class="val" id="sv" aria-live="polite">${serv}</span><button type="button" id="inc" aria-label="人数を増やす">＋</button></div>
<div class="meta" style="margin-top:16px">左右にスワイプして進みます。全${total}画面。</div></section>
<section class="slide" role="group" aria-roledescription="スライド" aria-label="材料"><div class="kicker">材料</div><h2>材料（<span id="sv2">${serv}</span>）</h2><table>${rows}</table></section>
<section class="slide" role="group" aria-roledescription="スライド" aria-label="下処理"><div class="kicker">下処理</div><h2>下処理</h2><ul>${prep}</ul></section>
${steps}
<section class="slide" role="group" aria-roledescription="スライド" aria-label="仕上げ"><div class="kicker">仕上げ</div><h2>ポイント</h2>${hasGrams ? `<div class="meta" id="note" hidden>本文中の分量は${r.servings}人分の量です</div>` : ""}<div class="point">${esc(r.point)}</div><div class="meta" style="margin-top:14px">出典: ${esc(r.source)}</div></section>
</main><nav class="nav" aria-label="画面の移動"><button type="button" id="prev">← 前へ</button><button type="button" id="next">次へ →</button></nav><div class="dots" id="dots" aria-hidden="true"></div><div class="sr" id="live" aria-live="polite"></div>
<script>${CARD_JS}
</script></body></html>`;
}

/**
 * 一覧ページ（/）の HTML を返す。
 * @param {object[]} recipes 検証済みのレシピ（表示順）
 * @param {{slug:string,title:string,names:string,dishes:object[]}[]} menus 献立（新しい順）
 */
export function renderIndex(recipes, menus = []) {
  const menuItems = menus
    .map(
      (m) =>
        `<li><a href="/${esc(m.slug)}"><span class="k">献立 ・ ${m.dishes.length}品</span><span class="t">${phrase(m.title)}</span><span class="m">${esc(m.names)}</span><span class="go" aria-hidden="true">›</span></a></li>`,
    )
    .join("");
  const items = recipes
    .map(
      (r) =>
        `<li><a href="/${esc(r.slug)}"><span class="k">${esc(r.kicker)}</span><span class="t">${phrase(r.title)}</span><span class="m">全${4 + r.steps.length}画面・${r.servings}人分</span><span class="go" aria-hidden="true">›</span></a></li>`,
    )
    .join("");
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>レシピカード</title><style>${THEME_CSS}
body{padding:28px 20px 40px;max-width:640px;margin:0 auto}
h1{font-size:26px;margin:4px 0 6px}
h2{font-size:16px;color:var(--sub);margin:22px 0 10px}
.menus{margin-bottom:6px}
p{color:var(--sub);font-size:14px;line-height:1.7;margin:0 0 18px}
ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
a{position:relative;display:flex;flex-direction:column;gap:4px;padding:14px 36px 14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--card);box-shadow:var(--raise);color:var(--ink);text-decoration:none;min-height:44px}
a:active{border-color:var(--accent)}
.k{color:var(--accent-ink);font-size:12px;font-weight:700;letter-spacing:.1em}
.t{font-size:17px;font-weight:700;line-height:1.4;word-break:keep-all;overflow-wrap:anywhere}
.m{color:var(--sub);font-size:13px}
.go{position:absolute;right:16px;top:50%;transform:translateY(-50%);color:var(--accent-ink);font-size:22px}
</style></head><body><main>
<h1>レシピカード</h1>
${menuItems ? `<h2>献立</h2><ul class="menus">${menuItems}</ul><h2>料理</h2>` : ""}<ul>${items}</ul>
</main></body></html>`;
}
