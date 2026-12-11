// 全ページ共通のナビゲーション（上端のアプリバー・パンくず・ドロワー・調理モード）。設計は docs/menu-pages.md §2・§9。
// 形は主要なレシピサイトと一般のアプリの慣れたパターンに寄せる（対応表は docs/menu-pages.md §2.1）。
// - 戻る（上の階層へ・行き先の名前つき）は左端、メニュー（☰）は右端。どのページでも同じ位置に置く。
// - ドロワーは右から出す <dialog>（showModal()）。フォーカスの閉じ込め・Esc・背景の読み上げを止めるのはブラウザが担う。
// - 本文の頭にパンくず（一覧 › 献立 › 料理）を置く。国内のレシピサイト（DELISH KITCHEN・クラシル・楽天レシピ）の戻り方。
// - スクリプトが無くても、戻るとパンくずは普通のリンク、☰ は一覧（/）へのリンクとして働く。

import { esc } from "./esc.js";

const ICON = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  home: '<path d="M4 11l8-7 8 7M6 10v10h12V10"/>',
  menuBook: '<path d="M4 5h6a2 2 0 012 2v13a2 2 0 00-2-2H4zM20 5h-6a2 2 0 00-2 2v13a2 2 0 012-2h6z"/>',
  dish: '<path d="M3 14h18M5 14a7 7 0 0114 0M12 5v2M2 18h20"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
};
export const navIcon = (name) =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

/** ドロワーに出す献立の数（全献立を全ページに埋めると HTML が日々増えるため、直近だけにする）。 */
export const DRAWER_MENUS = 5;

// アプリバー・パンくず・ドロワー・確認ダイアログ・調理モードの CSS。色と寸法は THEME_CSS の変数だけを使う。
export const NAV_CSS = `
.appbar{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line)}
.bar{display:flex;align-items:center;gap:4px;min-height:56px;padding:6px max(8px,env(safe-area-inset-right)) 6px max(8px,env(safe-area-inset-left))}
.bar .ttl{flex:1;min-width:0;margin:0 4px;font-size:1rem;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ib{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:48px;min-height:48px;padding:0 10px;border:0;border-radius:10px;background:transparent;color:var(--ink);font-size:.95rem;font-weight:600;text-decoration:none;cursor:pointer;touch-action:manipulation}
.ib .ico{width:24px;height:24px}
.ib.back{max-width:62%;padding-left:4px}
.ib.back span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ib:hover{background:var(--line)}
.ico{flex:none;width:1.15em;height:1.15em}
.crumbs{margin:0 0 8px;font-size:.85rem;color:var(--sub)}
.crumbs ol{display:flex;flex-wrap:wrap;align-items:center;margin:0;padding:0;list-style:none}
.crumbs li{display:flex;align-items:center;min-width:0}
.crumbs li+li::before{content:"›";padding:0 2px;color:var(--sub)}
.crumbs a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:0 6px;color:var(--accent-ink);font-weight:600;text-decoration:underline;text-underline-offset:3px}
.crumbs [aria-current]{padding:0 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sw{display:flex;align-items:center;gap:10px;min-height:44px;font-weight:600;font-size:.95rem;cursor:pointer}
.sw input{width:24px;height:24px;margin:0;accent-color:var(--accent-ink)}
html.lock{overflow:hidden}
dialog{color:var(--ink);background:var(--card);border:1px solid var(--line);padding:0}
dialog::backdrop{background:rgba(0,0,0,.5)}
dialog.drawer{margin:0 0 0 auto;width:min(340px,88vw);max-width:none;height:100dvh;max-height:none;border-width:0 0 0 1px;overscroll-behavior:contain}
@media (prefers-reduced-motion: no-preference){dialog.drawer[open]{animation:dw-in .2s ease-out}}
@keyframes dw-in{from{transform:translateX(100%)}to{transform:none}}
.dw{display:flex;flex-direction:column;min-height:100%;padding:8px max(12px,env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) 12px}
.dw-top{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 0 8px;border-bottom:1px solid var(--line)}
.dw-top h2{margin:0 0 0 4px;font-size:1.05rem}
.dw h3{margin:16px 4px 4px;font-size:.8rem;font-weight:700;letter-spacing:.06em;color:var(--sub)}
.dw ul{list-style:none;margin:0;padding:0}
.dw a{display:flex;align-items:center;gap:10px;min-height:48px;padding:6px 10px;border-radius:10px;color:var(--ink);text-decoration:none;font-weight:600;line-height:1.4}
.dw a:hover{background:var(--bg)}
.dw a[aria-current]{background:var(--bg);box-shadow:inset 4px 0 0 var(--accent-ink)}
.dw .sub a{min-height:48px;padding-left:44px;font-weight:500;font-size:.92rem}
.dw .dw-n{margin-left:auto;color:var(--sub);font-size:.8rem;font-weight:500;white-space:nowrap}
dialog.confirm{width:min(360px,calc(100vw - 32px));max-width:none;border-radius:14px;padding:20px}
.confirm h2{margin:0 0 8px;font-size:1.1rem}
.confirm p{margin:0 0 16px;color:var(--sub)}
.confirm .acts{display:flex;justify-content:flex-end;gap:8px}
@media (forced-colors: active){.dw a[aria-current]{outline:2px solid CanvasText;outline-offset:-2px}dialog{border:1px solid CanvasText}}`;

// ドロワーの開閉と調理モード（全ページ共通）。
// - 開いたら「閉じる」へフォーカス（modern-web-guidance の navigation-drawer）。閉じたら ☰ へ戻す。
// - ドロワーの中のリンクを押したら閉じる（同じページ内のリンク〔/#recipes〕で開いたまま残らないように）。
// - bfcache から戻ったとき（pageshow）に開いたまま・lock が残らないよう閉じる。
// - 開いている間はキーを裏へ流さない（献立の「完了して次へ」などを止める）。
// - 調理モードは、献立と料理カードを行き来しても切れないよう sessionStorage で保つ（タブを閉じれば消える）。
const NAV_JS_SRC = `
(()=>{const dw=document.getElementById('drawer'),ob=document.getElementById('nav-open');if(!dw||!ob||typeof dw.showModal!=='function')return;
ob.setAttribute('role','button');ob.setAttribute('aria-haspopup','dialog');ob.setAttribute('aria-controls','drawer');ob.setAttribute('aria-expanded','false');
function open(e){e.preventDefault();document.documentElement.classList.add('lock');dw.showModal();ob.setAttribute('aria-expanded','true');dw.querySelector('[data-close]').focus()}
ob.addEventListener('click',open);ob.addEventListener('keydown',e=>{if(e.key===' '){open(e)}});
dw.addEventListener('close',()=>{document.documentElement.classList.remove('lock');ob.setAttribute('aria-expanded','false');ob.focus()});
dw.addEventListener('click',e=>{if(e.target===dw)dw.close();else if(e.target.closest('a'))dw.close()});
dw.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>dw.close()));
dw.addEventListener('keydown',e=>{if(e.key!=='Escape'&&e.key!=='Tab')e.stopPropagation()});
addEventListener('pageshow',()=>{if(dw.open)dw.close();document.querySelectorAll('dialog[open]').forEach(d=>d.close());document.documentElement.classList.remove('lock')});
})();
(()=>{const back=document.getElementById('nav-back'),from=new URLSearchParams(location.search).get('from');
if(!back||!from||!/^\\d{4}-\\d{2}-\\d{2}-(?:breakfast|lunch|dinner)$/.test(from))return;
try{const known=JSON.parse(back.dataset.menus||'{}');if(!Object.hasOwn(known,from))return;
back.href='/'+from;back.querySelector('span').textContent=known[from];back.setAttribute('aria-label',known[from]+'へ戻る');
document.querySelectorAll('[data-home]').forEach(a=>{a.href='/'+from;a.textContent=a.dataset.home==='back'?known[from]+'へ戻る':known[from]})}catch(_){}})();
(()=>{const wb=document.getElementById('wake'),live=document.getElementById('live');if(!wb||!('wakeLock' in navigator))return;let lock=null;
async function req(){try{lock=await navigator.wakeLock.request('screen');lock.addEventListener('release',()=>{lock=null})}catch(e){lock=null;wb.checked=false;if(live)live.textContent='画面を消さない設定にできませんでした'}}
document.getElementById('wake-tool').hidden=false;
const keep=v=>{try{v?sessionStorage.setItem('rc-wake','1'):sessionStorage.removeItem('rc-wake')}catch(_){}};
wb.addEventListener('change',()=>{keep(wb.checked);if(wb.checked)req();else{if(lock)lock.release();lock=null}});
try{if(sessionStorage.getItem('rc-wake')==='1'){wb.checked=true;req()}}catch(_){}
document.addEventListener('visibilitychange',()=>{if(wb.checked&&!lock&&document.visibilityState==='visible')req()})})();`;
export const NAV_JS = NAV_JS_SRC;

/**
 * 上端のアプリバー。1 段目＝左端に戻る（あれば）・題・右端に ☰。below は 2 段目（献立ページのタブ）。
 * @param {{back?:{href:string,label:string,menus?:Record<string,string>}, title:string, below?:string}} o
 */
export function renderAppbar({ back, title, below = "", pos }) {
  const backHtml = back
    ? `<a class="ib back" id="nav-back" href="${esc(back.href)}" aria-label="${esc(`${back.label}へ戻る`)}"${back.menus ? ` data-menus="${esc(JSON.stringify(back.menus))}"` : ""}>${navIcon("back")}<span>${esc(back.label)}</span></a>`
    : "";
  // pos はプレビュー（/preview/ui3）だけが渡す。未指定なら本番の形（右端に ☰）。
  if (pos === "left") {
    return `<header class="appbar"><div class="bar">${backHtml}<a class="ib menu-l" id="nav-open" href="/#menus">${navIcon("menu")}<span>メニュー</span></a><p class="ttl">${esc(title)}</p></div>${below}</header>`;
  }
  if (pos === "top" || pos === "sheet" || pos === "back") {
    return `<header class="appbar"><div class="bar">${backHtml}<p class="ttl">${esc(title)}</p></div>${below}</header>`;
  }
  return `<header class="appbar"><div class="bar">${backHtml}<p class="ttl">${esc(title)}</p><a class="ib" id="nav-open" href="/#menus" aria-label="メニューを開く">${navIcon("menu")}</a></div>${below}</header>`;
}

/**
 * パンくず（本文の頭）。最後の項目はいまのページ（リンクにしない）。
 * @param {{href?:string,label:string,home?:boolean}[]} items home:true の項目は ?from で書き換える献立
 */
export function renderCrumbs(items) {
  const li = items
    .map((it, i) =>
      i === items.length - 1
        ? `<li aria-current="page">${esc(it.label)}</li>`
        : `<li><a href="${esc(it.href)}"${it.home ? ' data-home="crumb"' : ""}>${esc(it.label)}</a></li>`,
    )
    .join("");
  return `<nav class="crumbs" aria-label="現在地"><ol>${li}</ol></nav>`;
}

/** 調理モード（画面を消さない）のスイッチ。Wake Lock に対応する端末だけスクリプトが出す。 */
export function renderWakeTool() {
  return `<div class="tool" id="wake-tool" hidden><label class="sw"><input type="checkbox" role="switch" id="wake">${navIcon("sun")}調理モード（画面を消さない）</label></div>`;
}

/**
 * ドロワー（サイト全体のナビ）。どのページでも同じ中身で、いまのページに aria-current を付ける。
 * @param {{menus:{slug:string,title:string,dishes:{recipe:string,title:string}[]}[], recipeCount:number, current:string, focusMenu?:string}} o
 *   current: いまのページの slug（一覧は ""）。focusMenu: 料理の一覧を開いて見せる献立。
 *   side: プレビューだけが渡す出る向き（"left"＝左から・"sheet"＝下から）。未指定は右から。
 */
export function renderDrawer({ menus, recipeCount, current, focusMenu, side }) {
  const cur = (slug) => (slug === current ? ' aria-current="page"' : "");
  const recent = menus.slice(0, DRAWER_MENUS);
  const items = recent
    .map((m) => {
      const sub =
        m.slug === focusMenu
          ? `<ul class="sub" aria-label="${esc(`${m.title}の料理`)}">${m.dishes.map((d) => `<li><a href="/${esc(d.recipe)}?from=${esc(m.slug)}"${cur(d.recipe)}>${esc(d.title)}</a></li>`).join("")}</ul>`
          : "";
      return `<li><a href="/${esc(m.slug)}"${cur(m.slug)}>${navIcon("menuBook")}<span>${esc(m.title)}</span><span class="dw-n">${m.dishes.length}品</span></a>${sub}</li>`;
    })
    .join("");
  const more = menus.length > recent.length ? `<li><a href="/#menus">すべての献立（${menus.length}件）</a></li>` : "";
  return `<dialog class="drawer${side ? ` ${esc(side)}` : ""}" id="drawer" aria-labelledby="dw-h"><div class="dw"><div class="dw-top"><h2 id="dw-h">メニュー</h2><button type="button" class="ib" data-close aria-label="メニューを閉じる">${navIcon("close")}</button></div>
<nav aria-labelledby="dw-h"><ul><li><a href="/"${cur("")}>${navIcon("home")}<span>一覧</span></a></li></ul>
${items ? `<h3>献立</h3><ul>${items}${more}</ul>` : ""}
<h3>料理</h3><ul><li><a href="/#recipes">${navIcon("dish")}<span>すべての料理</span><span class="dw-n">${recipeCount}品</span></a></li></ul></nav></div></dialog>`;
}
