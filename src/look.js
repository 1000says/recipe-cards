// 本番の見た目の層（標準 docs/menu-pages.md v1.4.0 §2・§9）。UI 作り直し第3弾で本人が採用した
// 候補 E（隠すメニューをやめ、料理カードの下端に全幅の戻るバー）＋「見やすさの改善」を、プレビュー（/preview/ui3・
// 2026-12-12 に撤去。記録は docs/ui3-proposal.md）と同じカスケードで当てるため、各ページの CSS の最後に足す。
// 色の変数はここに置かない（THEME_CSS・MENU_CSS が正本＝色の検査と DESIGN.md が新しい値を読むように）。

import { esc } from "./esc.js";

// 見やすさの改善（全ページ）。面は白く、区切りは縁 --edge（3:1 以上）、補足の文字は 15px 以上、当たりは 48px 以上
export const LOOK_CSS = `
html{font-size:106.25%}
body{line-height:1.75}
.kicker{font-size:.875rem;letter-spacing:.04em}
ul[role=list]>li>a>.k{font-size:.875rem;letter-spacing:.04em}
.crumbs,.src,.uses,.snote,.foot,.dishes .c,.svnote,.cnt,.ph,.tabs .n,.dock .dc,.m,.alert ul{font-size:.9375rem}
.lead,.meta{font-size:1rem;color:var(--sub)}
.src .no,.src .dn{font-size:1rem}
.exp{font-size:.875rem}
.txt,.steptext{font-size:1.125rem}
.row.next .txt{font-size:1.3rem}
table{font-size:1.0625rem}td{padding:11px 4px}
.row,.dishes a,ul[role=list]>li>a,.point,.tabs,.tools,.alert{border-color:var(--edge)}
.row.next{border-color:var(--accent-ink)}
.badge{border-color:var(--edge);color:var(--ink);font-size:.9375rem}
.btn,.tocard{min-height:48px}
.dock .btn{min-height:52px}
@media (max-height:500px){.dock .btn{min-height:48px}}
.appbar{border-bottom-color:var(--edge)}.dock,.cbar{border-top-color:var(--edge)}
#menu h2.phase,#menu h2.sec,#card h2{font-size:1.375rem}
#card h2{border-bottom-color:var(--edge)}
main:not(#card):not(#menu)>h1{font-size:1.625rem}
main:not(#card):not(#menu)>h2{font-size:1rem}
.scale .val{font-size:1.0625rem}
.go{font-size:1.375rem}
.scale button{width:48px;height:48px;font-size:1.375rem}
.tabs button{min-height:48px;font-size:1rem}
.t,.dishes .t{font-size:1.125rem}
.ib{font-size:1rem}
.sw{min-height:48px}
.chk input{width:28px;height:28px}`;

// 料理カードの上端の切り替え（材料・下処理・作り方・ポイントへ飛ぶ 4 列）と、下端の全幅の戻るバー
export const CARD_NAV_CSS = `
.jump{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:0 max(8px,env(safe-area-inset-right)) 8px max(8px,env(safe-area-inset-left))}
.jump a{min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:48px;padding:2px 4px;border-radius:10px;border:1.5px solid var(--ctl);color:var(--ink);font-weight:700;font-size:.9375rem;line-height:1.2;text-decoration:none;white-space:nowrap}
.jump .ico{width:18px;height:18px}
.jump a span{max-width:100%;overflow:hidden;text-overflow:ellipsis}
@media (min-width:720px){.jump{max-width:680px;margin:0 auto}}
@media (max-width:359.98px){.jump{gap:2px;padding-left:max(4px,env(safe-area-inset-left));padding-right:max(4px,env(safe-area-inset-right))}.jump a{padding:2px 1px}}
html:has(.jump){scroll-padding-top:128px;scroll-padding-bottom:calc(80px + env(safe-area-inset-bottom))}
html:has(.jump) ul.prep li,html:has(.jump) ol.steps li{scroll-margin-top:0}
@media (max-height:500px){.appbar:has(.jump){position:static}html:has(.jump){scroll-padding-top:0;scroll-padding-bottom:calc(64px + env(safe-area-inset-bottom))}html:has(.jump) ul.prep li,html:has(.jump) ol.steps li{scroll-margin-top:0}}
.cbar{position:fixed;z-index:4;left:0;right:0;bottom:0;display:flex;gap:12px;padding:8px max(16px,env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:var(--card);border-top:1px solid var(--edge)}
.cb{flex:1;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:52px;padding:0 12px;border-radius:10px;border:1.5px solid var(--accent-ink);background:var(--card);color:var(--accent-ink);font-size:1rem;font-weight:700;text-decoration:none;cursor:pointer;touch-action:manipulation;font-family:inherit}
.cb.solid{background:var(--accent-ink);color:var(--card)}
.cb.home::before{content:"";flex:0 0 auto;width:9px;height:9px;margin-right:4px;border-left:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg)}
html.lock .cbar{display:none}
@media (max-height:500px){.cbar{padding-top:4px;padding-bottom:calc(4px + env(safe-area-inset-bottom))}.cb{min-height:48px}}
.page:has(~.cbar){padding-bottom:calc(104px + env(safe-area-inset-bottom))}
@media (forced-colors: active){.cbar{border-top:1px solid CanvasText}}`;

// 切り替えのアイコン。線の太さと形は nav.js の navIcon にそろえる
const JUMP_ICON = {
  ing: '<path d="M3 9h18l-2 11H5L3 9zM8 9l4-6 4 6"/>', // 献立のタブ「材料と在庫」の basket と同じ形
  prep: '<path d="M4 20L16 8M14 4l6 6-4 4-6-6z"/>',
  steps: '<path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1"/>',
  point: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
};
export const jIcon = (n) =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${JUMP_ICON[n]}</svg>`;

/** 料理カードの節の id と表示名（切り替えの行き先。render.js の見出しの id と一致させる）。 */
export const JUMPS = [
  { id: "h-ing", icon: "ing", label: "材料" },
  { id: "h-prep", icon: "prep", label: "下処理" },
  { id: "h-steps", icon: "steps", label: "作り方" },
  { id: "h-point", icon: "point", label: "ポイント" },
];

/** 料理カードの上端の切り替え（アプリバーの 2 段目）。 */
export function renderJump() {
  return `<nav class="jump" aria-label="この料理の中">${JUMPS.map((j) => `<a href="#${j.id}">${jIcon(j.icon)}<span>${esc(j.label)}</span></a>`).join("")}</nav>`;
}

/**
 * 料理カードの下端の全幅の戻るバー。献立に入っている料理はその献立へ（?from で別の献立へ書き換わる・nav.js）、
 * 入っていない料理は一覧へ。スクリプトが無くても普通のリンクとして働く。
 * @param {{slug:string,short:string}|null} home
 */
export function renderBackBar(home) {
  const to = home ? { href: `/${home.slug}`, label: `${home.short}へ戻る` } : { href: "/", label: "一覧へ戻る" };
  return `<div class="cbar" id="cbar"><a class="cb solid home" href="${esc(to.href)}"${home ? ' data-home="back"' : ""}>${esc(to.label)}</a></div>`;
}
