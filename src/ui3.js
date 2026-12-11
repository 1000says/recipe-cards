// UI 作り直し第3弾のプレビュー（/preview/ui3）。設計と比較の記録は docs/ui3-proposal.md。
// 本番の画面は変えない。本番と同じ render 関数に ui3 の差し込みを渡して、別のパスに別の HTML を作るだけ。
// 比べる軸は 2 つに分ける（どちらが効いたかを判別できるように）:
//   位置（メニューの置き場）: now＝現行（右上 ☰・右から）／left＝左上のラベル付きボタン・左から／
//                           sheet＝下端のバーのボタン・下から出るシート／top＝隠すメニューなし（上端の常時表示の切り替え）／
//                           back＝top に、料理カードの下端の全幅の「戻る」バーを足し、パンくずと末尾の戻るリンクを外す
//   見た目: cur＝現行の色と文字／plus＝見やすさの改善（白い面・縁 3:1 以上・補足 約 15px 以上・当たり 48px）
// パス: /preview/ui3（一覧）・/preview/ui3/<位置>/<見た目>（各候補の一覧）・/preview/ui3/<位置>/<見た目>/<slug>

import { esc } from "./esc.js";
import { navIcon } from "./nav.js";
import { renderMenu } from "./menu.js";
import { renderCard, renderIndex, THEME_CSS } from "./render.js";

export const UI3_ROOT = "/preview/ui3";

export const POSITIONS = [
  { id: "now", mark: "A", name: "現行（右上の ☰）", desc: "上端のバーの右端の ☰ から、右からドロワーが出ます。比べる基準です。" },
  { id: "left", mark: "B", name: "左上の「メニュー」", desc: "上端のバーの左端に、文字つきの「メニュー」ボタンを置き、左からドロワーが出ます。戻るはその右隣に残します（幅 600px 未満では題を隠し、題は本文の見出しで読みます）。" },
  { id: "sheet", mark: "C", name: "下端の「メニュー」", desc: "画面の下端のバーに「メニュー」ボタンを置き、下からシートが出ます。親指が届く位置です。献立ページは「完了して次へ」と同じバーに並べます。" },
  { id: "top", mark: "D", name: "隠さない（上端の切り替え）", desc: "隠れるメニューをやめ、上端に見える切り替えを置きます。料理カードは材料・下処理・作り方・ポイントへ飛ぶ切り替え、献立ページは段取りと材料の切り替えです。ほかの献立や料理へは戻る（一覧）から行きます。" },
  { id: "back", mark: "E", name: "隠さない＋下端の戻る", desc: "D に加えて、料理カードの下端に全幅の「献立へ戻る」バーを置きます。献立ページの「完了して次へ」と同じ位置で、献立と料理の行き来を親指 1 か所で済ませます。戻る経路を減らすため、料理カードのパンくずと末尾の戻るリンクは外します。" },
];
export const LOOKS = [
  { id: "cur", name: "見た目は現行", desc: "色・文字の大きさ・縁は v1.3.1 のままです。" },
  { id: "plus", name: "見やすさの改善", desc: "白い面、縁は背景と 3:1 以上、補足の文字は約 15px 以上（札と期限の印は約 14.9px）、本文は端末の文字サイズの 106%、当たりは 48px 以上です。" },
];

// 位置ごとの CSS（ページの CSS の後に足す）
const POS_CSS = {
  now: "",
  left: `
.ib.menu-l{gap:6px;padding:0 10px;font-size:1rem;flex:0 0 auto}
dialog.drawer.left{margin:0 auto 0 0;border-width:0 1px 0 0}
dialog.drawer.left .dw{padding-left:max(12px,env(safe-area-inset-left))}
@media (prefers-reduced-motion: no-preference){dialog.drawer.left[open]{animation:dw-in-l .2s ease-out}}
@keyframes dw-in-l{from{transform:translateX(-100%)}to{transform:none}}
@media (max-width:599.98px){.bar .ttl{display:none}.bar .ib.back{max-width:none;flex:0 1 auto;min-width:0}}
@media (min-width:600px), (max-height:500px) and (min-width:480px){#nav-open{order:0}#nav-back{order:0}}`,
  sheet: `
dialog.drawer.sheet{margin:auto 0 0;width:100%;max-width:none;height:auto;max-height:85dvh;border-width:1px 0 0;border-radius:14px 14px 0 0}
dialog.drawer.sheet .dw{min-height:0;padding-left:max(12px,env(safe-area-inset-left))}
@media (prefers-reduced-motion: no-preference){dialog.drawer.sheet[open]{animation:dw-in-b .2s ease-out}}
@keyframes dw-in-b{from{transform:translateY(100%)}to{transform:none}}
.dock{gap:8px}.dock .dc{display:none}
.dock .dmenu{flex:0 0 auto;width:64px;min-width:0;flex-direction:column;justify-content:center;gap:2px;padding:4px 0;font-size:.8125rem;line-height:1.2;text-decoration:none}
.dock #go-next{flex:1 1 auto;min-width:0}.dock #go-next .gl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (min-width:600px){.dock .dc{display:block;flex:0 1 auto}}
@media (max-width:479.98px){#undo span{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}}
`,
  back: "",
  top: `
.jump{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:0 max(8px,env(safe-area-inset-right)) 8px max(8px,env(safe-area-inset-left))}
.jump a{min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:48px;padding:2px 4px;border-radius:10px;border:1.5px solid var(--ctl);color:var(--ink);font-weight:700;font-size:.875rem;line-height:1.2;text-decoration:none;white-space:nowrap}
.jump .ico{width:18px;height:18px}
.jump a span{max-width:100%;overflow:hidden;text-overflow:ellipsis}
@media (min-width:720px){.jump{max-width:680px;margin:0 auto}}
html:has(.jump){scroll-padding-top:120px}
html:has(.jump) ul.prep li,html:has(.jump) ol.steps li{scroll-margin-top:120px}
@media (max-height:500px){.appbar:has(.jump){position:static}html:has(.jump){scroll-padding-top:0}html:has(.jump) ul.prep li,html:has(.jump) ol.steps li{scroll-margin-top:0}}`,
};
POS_CSS.back = POS_CSS.top;

// 下端の全幅のバー（候補 C の料理カード・一覧、候補 E の料理カード）
const CBAR_CSS = `
.cbar{position:fixed;z-index:4;left:0;right:0;bottom:0;display:flex;gap:12px;padding:8px max(16px,env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:var(--card);border-top:1px solid var(--line)}
.cb{flex:1;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:52px;padding:0 12px;border-radius:10px;border:1.5px solid var(--accent-ink);background:var(--card);color:var(--accent-ink);font-size:1rem;font-weight:700;text-decoration:none;cursor:pointer;touch-action:manipulation;font-family:inherit}
.cb.solid{background:var(--accent-ink);color:var(--card)}
.cb>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cb.home::before{content:"";flex:0 0 auto;width:9px;height:9px;margin-right:4px;border-left:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg)}
html.lock .cbar{display:none}
@media (max-height:500px){.cbar{padding-top:4px;padding-bottom:calc(4px + env(safe-area-inset-bottom))}.cb{min-height:48px}}
.page:has(~.cbar),main:has(~.cbar){padding-bottom:calc(104px + env(safe-area-inset-bottom))}
@media (forced-colors: active){.cbar{border-top:1px solid CanvasText}}`;

// 見やすさの改善（見た目の軸）。色は面ごとに 4.5:1（文字）・3:1（縁・部品）以上を算出で確かめた（docs/ui3-proposal.md §3）
export const PLUS_CSS = `
html{font-size:106.25%}
:root{--bg:#ffffff;--ink:#1c1915;--sub:#4a4239;--card:#ffffff;--line:#d6ccbe;--edge:#958775;--ctl:#4a4239;--done:#f2ede6;--next:#fff3e2;--raise:none}
@media (prefers-color-scheme: dark){:root{--bg:#14110c;--ink:#f5efe3;--sub:#c9bfae;--card:#1f1b15;--line:#3d3529;--edge:#857560;--ctl:#c9bfae;--accent-ink:#d9b48f;--focus:#d9b48f;--done:#191612;--next:#33291c}}
body{line-height:1.75}
.kicker{font-size:.875rem;letter-spacing:.04em}
ul[role=list]>li>a>.k{font-size:.875rem;letter-spacing:.04em}
.crumbs,.src,.uses,.snote,.foot,.dishes .c,.svnote,.cnt,.ph,.tabs .n,.dw h3,.dw .dw-n,.dock .dc,.m,.alert ul{font-size:.9375rem}
.lead,.meta{font-size:1rem;color:var(--sub)}
.src .no,.src .dn{font-size:1rem}
.exp{font-size:.875rem}
.txt,.steptext{font-size:1.125rem}
.row.next .txt{font-size:1.3rem}
table{font-size:1.0625rem}td{padding:11px 4px}
.row,.dishes a,ul[role=list]>li>a,.point,.tabs,.tools,.alert{border-color:var(--edge)}
.row.next{border-color:var(--accent-ink)}
.badge{border-color:var(--edge);color:var(--ink);font-size:.9375rem}
.btn,.backto a,.tocard{min-height:48px}
.dock .btn{min-height:52px}
@media (max-height:500px){.dock .btn{min-height:48px}}
.appbar{border-bottom-color:var(--edge)}.dock,.cbar{border-top-color:var(--edge)}
#menu h2.phase,#menu h2.sec,#card h2:not(#ui3-h){font-size:1.375rem}
#card h2:not(#ui3-h){border-bottom-color:var(--edge)}
main:not(#card):not(#menu)>h1{font-size:1.625rem}
main:not(#card):not(#menu)>h2{font-size:1rem}
.scale .val{font-size:1.0625rem}
.go{font-size:1.375rem}
.scale button{width:48px;height:48px;font-size:1.375rem}
.tabs button{min-height:48px;font-size:1rem}
.t,.dishes .t{font-size:1.125rem}
.ib,.dw a{font-size:1rem}
.chk input{width:28px;height:28px}
@media (min-width:360px){.dock .dmenu{width:72px;font-size:.9375rem}}
.jump a{font-size:.9375rem}`;

// プレビューの共通（頭の注記・最後の切り替え）
const UI3_CSS = `
.ui3{margin-top:32px;padding:16px;border:1.5px dashed var(--ctl);border-radius:12px}
.ui3 h2{margin:0 0 8px;font-size:1.1rem;border:0;padding:0}
.ui3 h3{margin:14px 0 6px;font-size:.95rem;color:var(--sub)}
.ui3 ul{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.ui3 a{display:flex;flex-direction:row;justify-content:flex-start;align-items:center;gap:6px;min-height:48px;padding:4px 12px;border:1px solid var(--line);border-radius:10px;color:var(--ink);background:var(--card);text-decoration:none;font-weight:600}
.ui3 a[aria-current]{border:2px solid var(--accent-ink);background:var(--bg)}
.ui3 .now{color:var(--accent-ink);font-weight:700}
.ui3 p{margin:8px 0 0;color:var(--sub);font-size:.95rem}`;

const path = (pos, look, slug = "") => `${UI3_ROOT}/${pos}/${look}${slug ? `/${slug}` : ""}`;

/**
 * プレビューの中のリンクを、そのプレビューの中に留める（本番の slug へ抜けないように）。
 * /preview/ で始まるリンクと外部のリンクは変えない。ドロワーの「戻る先の書き換え」のスクリプトも同じく書き換える。
 * 献立のチェックの保存キー（localStorage）も、本番と別の名前にする。
 */
export function prefixLinks(html, base) {
  return html
    .replace(/href="\/([^"]*)"/g, (m, rest) => {
      if (rest.startsWith("preview/")) return m;
      if (rest === "") return `href="${base}"`;
      if (rest.startsWith("#") || rest.startsWith("?")) return `href="${base}${rest}"`;
      return `href="${base}/${rest}"`;
    })
    .replaceAll("'/'+from", `'${base}/'+from`)
    // 献立のチェックの保存先を本番と分ける（同じオリジン・同じ slug なので、分けないとプレビューで付けたチェックが本番に出る）
    .replaceAll("KEY='rc-menu:'+slug", "KEY='rc-ui3-menu:'+slug");
}

const NOW = '<span class="now">（表示中）</span>';

// 料理カードの中の切り替え（D・E）のアイコン。線の太さと形は nav.js の navIcon にそろえる
const JUMP_ICON = {
  ing: '<path d="M5 8h14l-1.5 11h-11zM9 8V6a3 3 0 016 0v2"/>',
  prep: '<path d="M4 20L16 8M14 4l6 6-4 4-6-6z"/>',
  steps: '<path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1"/>',
  point: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
};
const jIcon = (n) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${JUMP_ICON[n]}</svg>`;

function switcher(pos, look, slug, label) {
  const p = POSITIONS.map((x) => `<li><a href="${path(x.id, look, slug)}"${x.id === pos ? ' aria-current="page"' : ""}>${esc(`${x.mark} ${x.name}`)}${x.id === pos ? NOW : ""}</a></li>`).join("");
  const l = LOOKS.map((x) => `<li><a href="${path(pos, x.id, slug)}"${x.id === look ? ' aria-current="page"' : ""}>${esc(x.name)}${x.id === look ? NOW : ""}</a></li>`).join("");
  const cur = POSITIONS.find((x) => x.id === pos);
  return `<section class="ui3" id="ui3" aria-labelledby="ui3-h"><h2 id="ui3-h">候補の切り替え（プレビュー）</h2><p>${esc(`${label}を、同じページのまま切り替えて比べられます。`)}</p><h3>メニューの位置</h3><ul>${p}</ul><p>${esc(cur.desc)}</p><h3>見た目</h3><ul>${l}</ul><p><a href="${UI3_ROOT}">候補の一覧と説明へ</a></p></section>`;
}

/** ページ 1 枚ぶんの差し込みを作る。kind: "menu" | "card" | "index" */
export function ui3Parts({ pos, look, slug = "", kind, home = null }) {
  const P = POSITIONS.find((x) => x.id === pos);
  const L = LOOKS.find((x) => x.id === look);
  if (!P || !L) throw new Error(`ui3: 未知の候補 ${pos}/${look}`);
  const css = `${POS_CSS[pos]}${CBAR_CSS}${look === "plus" ? PLUS_CSS : ""}${UI3_CSS}`;
  const parts = {
    pos: pos === "now" ? undefined : pos,
    head: `<meta name="robots" content="noindex,nofollow"><style>${css}\n</style>`,
    // 頭の注記は置かない（最初の 1 画面を取るため・uiux 指摘 8）。切り替えはページの最後とハブにある
    top: "",
    foot: switcher(pos, look, slug, kind === "menu" ? "この献立ページ" : kind === "card" ? "この料理カード" : "この一覧"),
    below: "",
    side: pos === "left" ? "left" : pos === "sheet" ? "sheet" : undefined,
    noDrawer: pos === "top" || pos === "back",
  };
  // JS が無くても一覧へ行けるよう <a>（本番の ☰ と同じ。JS があればドロワーを開く）
  const openBtn = (cls) => `<a class="${cls}" id="nav-open" href="/#menus">${navIcon("menu")}<span>メニュー</span></a>`;
  if (pos === "sheet") {
    if (kind === "menu") parts.dockStart = openBtn("btn quiet dmenu");
    else if (kind === "card") parts.bottom = `<div class="cbar" id="cbar">${openBtn("cb")}<a class="cb solid" href="#h-steps">${jIcon("down")}<span>作り方へ</span></a></div>`;
    else parts.bottom = `<div class="cbar" id="cbar">${openBtn("cb")}</div>`;
  }
  if (pos === "back" && kind === "card") {
    const to = home ? { href: `/${home.slug}`, label: `${home.short}へ戻る` } : { href: "/", label: "一覧へ戻る" };
    parts.bottom = `<div class="cbar" id="cbar"><a class="cb solid home" href="${esc(to.href)}"${home ? ' data-home="back"' : ""}>${esc(to.label)}</a></div>`;
    parts.noCrumbs = true;
    parts.noBackto = true;
  }
  if ((pos === "top" || pos === "back") && kind === "card") {
    parts.below = `<nav class="jump" aria-label="この料理の中"><a href="#h-ing">${jIcon("ing")}<span>材料</span></a><a href="#h-prep">${jIcon("prep")}<span>下処理</span></a><a href="#h-steps">${jIcon("steps")}<span>作り方</span></a><a href="#h-point">${jIcon("point")}<span>ポイント</span></a></nav>`;
  }
  return parts;
}

function hub(menus, recipes) {
  const m = menus[0];
  const card = m ? m.dishes[0].recipe : recipes[0].slug;
  const rows = POSITIONS.map(
    (p) =>
      `<li><h2>${esc(`${p.mark} ${p.name}`)}</h2><p>${esc(p.desc)}</p><ul>${LOOKS.map(
        (l) =>
          `<li><span class="lk">${esc(l.name)}</span>${m ? `<a href="${path(p.id, l.id, m.slug)}">献立ページ</a>` : ""}<a href="${path(p.id, l.id, card)}">料理カード</a><a href="${path(p.id, l.id)}">一覧</a></li>`,
      ).join("")}</ul></li>`,
  ).join("");
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex,nofollow">
<title>UI の候補（プレビュー）</title><style>${THEME_CSS}
main{max-width:680px;margin:0 auto;padding:20px 16px 48px;line-height:1.7}
h1{font-size:1.5rem;margin:0 0 8px}
main>p{color:var(--sub);margin:0 0 8px}
ol{list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:16px}
ol>li{padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
ol h2{margin:0 0 4px;font-size:1.15rem}
ol p{margin:0 0 8px;color:var(--sub)}
ol ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
ol ul li{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.lk{min-width:9em;font-weight:700}
ol a{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;border:1.5px solid var(--accent-ink);border-radius:10px;color:var(--accent-ink);font-weight:700;text-decoration:none}
</style></head><body><main>
<h1>UI の候補（プレビュー）</h1>
<p>献立ページと料理カードの、メニューの位置の候補です。本番の画面は変えていません。</p>
<p>各候補は「見た目は現行」と「見やすさの改善」の 2 通りで見られます。位置と見た目のどちらが効いたかを分けて比べるためです。各ページの最後にある切り替えで、同じページのまま候補を移れます。</p>
<ol>${rows}</ol>
</main></body></html>`;
}

/**
 * プレビューのページを全部作る。キーは Worker の PAGES のキー（先頭の / なし）。
 * @param {{recipes:object[], menus:object[], nav:object[], bySlug:Record<string,object>, ctx:object}} o
 */
export function buildUi3({ recipes, menus, nav, bySlug, ctx }) {
  const pages = { [UI3_ROOT.slice(1)]: hub(menus, recipes) };
  for (const p of POSITIONS) {
    for (const l of LOOKS) {
      const base = path(p.id, l.id);
      const key = base.slice(1);
      pages[key] = prefixLinks(renderIndex(recipes, nav, ui3Parts({ pos: p.id, look: l.id, kind: "index" })), base);
      for (const r of recipes) {
        const home = nav.find((m) => m.dishes.some((d) => d.recipe === r.slug)) ?? null;
        pages[`${key}/${r.slug}`] = prefixLinks(renderCard(r, { ...ctx, home, ui3: ui3Parts({ pos: p.id, look: l.id, slug: r.slug, kind: "card", home }) }), base);
      }
      for (const m of menus) {
        pages[`${key}/${m.slug}`] = prefixLinks(renderMenu(m, bySlug, { ...ctx, ui3: ui3Parts({ pos: p.id, look: l.id, slug: m.slug, kind: "menu" }) }), base);
      }
    }
  }
  return pages;
}
