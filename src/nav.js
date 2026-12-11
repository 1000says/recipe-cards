// 全ページ共通のナビゲーション（上端のアプリバー・パンくず・調理モード）。設計は docs/menu-pages.md §2・§9（v1.4.0）。
// UI 作り直し第3弾で本人が採用した形（候補 E）: 隠れるメニュー（☰・ドロワー）を置かず、見えるものだけで移動する。
// - 戻る（上の階層へ・行き先の名前つき）は上端のバーの左端。どのページでも同じ位置に置く。
// - 料理カードは、上端の 2 段目に節へ飛ぶ切り替え、下端に献立（無ければ一覧）へ戻る全幅のバー（src/look.js）。
// - 献立ページは本文の頭にパンくず（一覧 › 献立）。料理カードは戻る経路を 2 つ（上端の戻る・下端の戻るバー）に絞るため置かない。
// - スクリプトが無くても、戻る・パンくず・戻るバーは普通のリンクとして働く。

import { esc } from "./esc.js";

const ICON = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
};
export const navIcon = (name) =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

// アプリバー・パンくず・確認ダイアログ・調理モードの CSS。色と寸法は THEME_CSS の変数だけを使う。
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
dialog.confirm{width:min(360px,calc(100vw - 32px));max-width:none;border-radius:14px;padding:20px}
.confirm h2{margin:0 0 8px;font-size:1.1rem}
.confirm p{margin:0 0 16px;color:var(--sub)}
.confirm .acts{display:flex;justify-content:flex-end;gap:8px}
@media (forced-colors: active){dialog{border:1px solid CanvasText}}`;

// 全ページ共通のスクリプト。
// - bfcache から戻ったとき（pageshow）に、開いたままのダイアログ（献立の確認）と lock が残らないよう閉じる。
// - 料理カードの戻る先を ?from=<献立> で書き換える（照合してから使う）。上端の戻る・下端の戻るバー（data-home）の両方。
// - 調理モードは、献立と料理カードを行き来しても切れないよう sessionStorage で保つ（タブを閉じれば消える）。
const NAV_JS_SRC = `
addEventListener('pageshow',()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());document.documentElement.classList.remove('lock')});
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
 * 上端のアプリバー。1 段目＝左端に戻る（あれば）・題。below は 2 段目（献立ページのタブ・料理カードの切り替え）。
 * @param {{back?:{href:string,label:string,menus?:Record<string,string>}, title:string, below?:string}} o
 */
export function renderAppbar({ back, title, below = "" }) {
  const backHtml = back
    ? `<a class="ib back" id="nav-back" href="${esc(back.href)}" aria-label="${esc(`${back.label}へ戻る`)}"${back.menus ? ` data-menus="${esc(JSON.stringify(back.menus))}"` : ""}>${navIcon("back")}<span>${esc(back.label)}</span></a>`
    : "";
  return `<header class="appbar"><div class="bar">${backHtml}<p class="ttl">${esc(title)}</p></div>${below}</header>`;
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
