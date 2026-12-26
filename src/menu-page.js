// 献立ページの HTML（サイドバー形式）。構成と標準は docs/menu-pages.md 2 章・9 章。
//
// 1 ページの中に「全体」と料理ごとの表示を全部書き出し、スクリプトが 1 つだけを見せる。
// 切り替えは <nav> のリンク 1 組。広い画面では左の常設サイドバー、狭い画面では上端の等分の切り替えに見せ方だけを変える。
// スクリプトが無ければ全部が縦に並び、切り替えはページ内のリンクとして働く。
// 献立チャットのアプリ（01_Recipe の menu_today.py）がこの HTML を読む。読む印は menuData の所に書いてある。

import { NAV_JS, renderAppbar, renderWakeTool } from "./nav.js";
import { aggregate, course, expiryLabel, icon, ingredientKey, MAX_SERVINGS, MENU_CSS, menuTitle, MIN_SERVINGS, SEASONINGS } from "./menu.js";
import { JUMPS, jIcon } from "./look.js";
import { esc, formatAmount, phrase } from "./render.js";

/** 料理の表示の id（URL の # にそのまま出る）。 */
export const viewId = (slug) => `d-${slug}`;

// 色は MENU_CSS の変数だけを使う。常設のサイドバーは幅 840px 以上かつ高さ 501px 以上。
const WIDE = "(min-width:840px) and (min-height:501px)";
// 段取りと材料を 2 列に並べる幅
const TWO = "(min-width:1200px) and (min-height:501px)";
export const SB_CSS = `
:root{--ab:61px;--top:122px;--side:272px}
html{scroll-padding-top:calc(var(--top) + 8px);scroll-padding-bottom:calc(88px + env(safe-area-inset-bottom))}
.appbar{border-bottom:0}
.appbar .ttl{display:block!important}
.views{position:sticky;top:var(--ab);z-index:4;background:var(--bg);border-bottom:1px solid var(--edge);padding:0 max(8px,env(safe-area-inset-right)) 6px max(8px,env(safe-area-inset-left))}
.views ul{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px;max-width:728px;margin:0 auto;padding:0}
.views li{min-width:0}
.views .grp{display:none}
.views a{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:52px;padding:2px;border:1.5px solid var(--edge);border-radius:10px;background:var(--card);color:var(--ink);text-decoration:none;line-height:1.3;touch-action:manipulation}
.views .vs{display:flex;flex-direction:column;align-items:center}
.views .vc{font-size:.9375rem;color:var(--sub);white-space:nowrap}
.views .vn{font-size:1rem;font-weight:700;white-space:nowrap}
.views .ico,.views .vp{display:none}
.views .vl{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.views a[aria-current]{background:var(--accent-ink);border-color:var(--accent-ink);color:var(--card)}
.views a[aria-current] *{color:var(--card)}
.wrap{max-width:760px}
.row{scroll-margin-top:0;scroll-margin-bottom:0}
.tabs{max-width:none;margin:18px 0 0;border-color:var(--edge)}
.dv h2{font-size:clamp(1.5rem,6.5vw,2rem);line-height:1.3;margin:2px 0 4px;word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance}
.dv h3{font-size:1.375rem;margin:26px 0 8px}
#menu .pc{font-size:.9375rem}
.dv h3 .pc{margin-left:6px;color:var(--sub);font-size:.9375rem;font-weight:600;font-variant-numeric:tabular-nums}
.secs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin-top:14px;border-top:1px solid var(--edge)}
.secs a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:52px;padding:2px;color:var(--accent-ink);font-size:.9375rem;font-weight:700;line-height:1.2;text-decoration:none;white-space:nowrap}
.secs .ico{width:18px;height:18px}
.dv{scroll-margin-top:200px}
.dv .src{white-space:nowrap}
.dv .kicker .dn{margin-left:10px;font-weight:700}
.row .txt{word-break:normal;overflow-wrap:break-word}
.dv .pt{margin:0;padding:14px 16px;border:1px solid var(--edge);border-radius:12px;background:var(--card)}
.dv .from{color:var(--sub);font-size:.9375rem;margin:10px 0 0}
.alert ul{display:flex;flex-wrap:wrap;gap:0 14px}
.nb{white-space:nowrap}
.gap{padding:0 14px;border-left:3px dotted var(--edge);margin-left:24px}
.gap.now{margin-left:0;border:2px solid var(--accent-ink);border-radius:12px;background:var(--next)}
.lk{display:inline-flex;align-items:center;gap:4px;min-height:48px;color:var(--accent-ink);font-weight:700}
.dock .thin{top:-1px;bottom:auto}.dock .dc{white-space:nowrap}.dock #go-next:not(.ok) .gi-to{display:contents}
body{line-break:strict}
@media (max-width:429.98px){.dock{gap:8px}.dock .btn{padding:0 12px}.dock #go-next{min-width:0}.dock:has(#undo:not([hidden])) .dc{display:none}.dock:has(#undo:not([hidden])) #go-next{flex:1}}
@media (max-width:1199.98px){html.stick .tabs{position:sticky;top:calc(var(--top) + 6px);z-index:3;box-shadow:0 0 0 6px var(--bg)}html.stick:has(#all:not([hidden])){scroll-padding-top:calc(var(--top) + 76px)}}
@media (max-height:500px){:root{--ab:0px;--top:60px}.appbar{position:static}.views{padding-top:4px;padding-bottom:4px}.views a{min-height:48px}}
/* 1 列の画面では、長さの決まらない説明文を手順の後ろへ回し、上を詰める（最初の画面に段取りを出す） */
@media not all and ${TWO}{#all{display:flex;flex-direction:column}#all>*{min-width:0}#all>.lead{order:1;margin-top:24px}#all>.alert{margin-top:8px}#all>.slot>.tools{margin-top:10px}#all>.tabs{margin-top:12px}#all h2.phase{margin-top:14px}#hd:not(.sr){display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:0 12px}#hd h1{order:-1;margin:0}}
@media (max-width:599.98px){#hd .kicker{display:none}#all>.alert{padding:6px 12px}#all>.slot>.tools{margin-top:8px;padding:6px 0}#all>.tabs{margin-top:8px}#all .pg:first-child h2.phase{margin-top:10px}}
/* Safari のバーが出た低い画面では、上端のバーと同じ題を画面から外す（読み上げには残す）。低いかどうかは開いたときに決める（下の stick） */
html.low #hd h1{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}html.low #all>.alert{margin-top:2px}html.low #all>.slot>.tools{row-gap:0;padding:4px 0}html.low #all .pg:first-child h2.phase{margin-top:4px}
@media ${WIDE}{
:root{--top:61px}
.appbar{border-bottom:1px solid var(--edge)}
.shell{display:grid;grid-template-columns:var(--side) minmax(0,1fr);align-items:start}
.views{height:calc(100vh - var(--ab));height:calc(100dvh - var(--ab));overflow-y:auto;border-bottom:0;border-right:1px solid var(--edge);padding:16px 12px}
.views ul{display:flex;flex-direction:column;gap:4px;margin:0}
.views .grp{display:block;margin:14px 12px 4px;color:var(--sub);font-size:.9375rem;font-weight:700}
.views a{display:grid;grid-template-columns:24px minmax(0,1fr);column-gap:10px;align-items:center;justify-content:stretch;min-height:56px;padding:8px 12px}
.views .ico{display:block;width:24px;height:24px;color:var(--accent-ink)}
.views .vs{flex-direction:row;gap:8px;align-items:baseline}
.views .vc,.views .vn{font-size:.9375rem}
.views .tx{min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:8px;align-items:baseline}
.views .vl{position:static;width:auto;height:auto;overflow:visible;clip:auto;white-space:normal;display:block;grid-column:1/-1;order:3;font-weight:700;font-size:1rem;line-height:1.45;word-break:keep-all;overflow-wrap:anywhere}
.views .vp{display:block;color:var(--sub);font-size:.9375rem;font-variant-numeric:tabular-nums}
.views a:not([aria-current]):hover{background:var(--done)}
.views a:not([aria-current]):has(.d0) .ico{color:var(--d0)}.views a:not([aria-current]):has(.d1) .ico{color:var(--d1)}.views a:not([aria-current]):has(.d2) .ico{color:var(--d2)}.views a:not([aria-current]):has(.d3) .ico{color:var(--d3)}
.dock{left:var(--side);padding-left:28px;padding-right:28px}
.wrap{padding-left:28px;padding-right:28px}
}
@media ${TWO}{
.wrap{max-width:1160px;margin:0}
.two{display:grid;grid-template-columns:340px minmax(0,1fr);gap:36px;align-items:start}
#panel-ings{grid-column:1;grid-row:1}#panel-steps{grid-column:2;grid-row:1}
#panel-ings h2.sec{margin-top:18px}
.secs{display:none}
#all .tabs{display:none}
#panel-ings[hidden],#panel-steps[hidden]{display:block!important}
}
@media (max-width:359.98px){.views ul{gap:3px}.views{padding-left:4px;padding-right:4px}.dock .dc{display:block}}
@media (forced-colors: active){.views a[aria-current]{outline:3px solid CanvasText;outline-offset:-3px}}`;

const SB_JS = `
const $=i=>document.getElementById(i),root=$('menu'),base=Number(root.dataset.base),MIN=${MIN_SERVINGS},MAX=${MAX_SERVINGS},doc=document.documentElement;
const still=matchMedia('(prefers-reduced-motion: reduce)'),beh=()=>still.matches?'auto':'smooth';
const bar=document.querySelector('.appbar'),nav=$('views'),dock=$('dock'),live=$('live'),wide=matchMedia('${WIDE}');
function off(b,v){b.setAttribute('aria-disabled',v?'true':'false')}
function sticky(){const s=getComputedStyle(bar).position==='sticky'?bar.offsetHeight:0;doc.style.setProperty('--ab',s+'px');doc.style.setProperty('--top',s+(wide.matches?0:nav.offsetHeight)+'px')}
sticky();addEventListener('resize',sticky);
// タブを固定するかは、開いたときと幅が変わったときだけ決める（Safari のバーの出し入れで高さが変わる途中に切り替えない）
let iw=0;function stick(){if(innerWidth!==iw){iw=innerWidth;doc.classList.toggle('stick',innerHeight>=720);doc.classList.toggle('low',innerWidth<600&&innerHeight<=760)}}stick();addEventListener('resize',stick);
const tl=document.querySelector('.tabs'),head=()=>Math.max(0,bar.getBoundingClientRect().bottom,wide.matches?0:nav.getBoundingClientRect().bottom);
// 段取り／材料のタブは、上端に張り付いている間だけ帯に数える
const stuck=()=>{const b=tl.getBoundingClientRect();return b.height>0&&getComputedStyle(tl).position==='sticky'&&b.top<=head()+7},topEdge=()=>stuck()?tl.getBoundingClientRect().bottom:head();

// 段取り／材料と在庫（全体の中のタブ）
const tabs=[...document.querySelectorAll('[role=tab]')];
function tab(t,focus){const s=stuck()&&t.getAttribute('aria-selected')!=='true';tabs.forEach(x=>{const on=x===t;x.setAttribute('aria-selected',on?'true':'false');x.tabIndex=on?0:-1;$(x.getAttribute('aria-controls')).hidden=!on});if(s){const p=$(t.getAttribute('aria-controls'));scrollBy(0,p.getBoundingClientRect().top-tl.getBoundingClientRect().bottom-4)}if(focus)t.focus({preventScroll:true});label()}
tabs.forEach((t,i)=>{t.addEventListener('click',()=>tab(t));t.addEventListener('keydown',e=>{const k={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[e.key];if(k!==undefined){e.preventDefault();tab(tabs[k],true)}})});

// 完了のチェック: 段取りの行と料理の行は同じ印（data-i）で、状態は 1 つ
const KEY='rc-menu:'+root.dataset.slug,rows=[...document.querySelectorAll('#all .row')],allRows=[...document.querySelectorAll('.row')];
function load(){try{const v=JSON.parse(localStorage.getItem(KEY)||'[]');return new Set(Array.isArray(v)?v.filter(x=>rows.some(r=>r.dataset.i===x)):[])}catch(e){return new Set()}}
function save(){try{localStorage.setItem(KEY,JSON.stringify([...done]))}catch(e){}}
let done=load(),serv=base,next=null,undoId=null,view='all';const dec=$('dec'),inc=$('inc'),gn=$('go-next'),ub=$('undo');
// 「次」は献立全体で 1 つ。料理の表示でも段取りの順を飛ばさない
const mine=()=>next&&(view==='all'?next:$(view).querySelector('[data-i="'+next.dataset.i+'"]'));
const link=v=>nav.querySelector('a[data-v="'+v+'"]');
function setServ(v){serv=Math.max(MIN,Math.min(MAX,v));document.querySelectorAll('.sv').forEach(e=>e.textContent=serv+'人分');off(dec,serv<=MIN);off(inc,serv>=MAX);document.querySelectorAll('.bo').forEach(e=>e.hidden=serv!==base);$('svnote').hidden=!(done.size&&serv!==base);
document.querySelectorAll('.gnote').forEach(e=>e.hidden=serv===Number(e.dataset.rs));
document.querySelectorAll('[data-g]').forEach(e=>{e.textContent=Math.round(parseFloat(e.dataset.g)*serv/base*10)/10+e.dataset.u});
document.querySelectorAll('a[data-rs]').forEach(a=>{const u=new URL(a.href);if(serv===Number(a.dataset.rs))u.searchParams.delete('serv');else u.searchParams.set('serv',serv);a.href=u.pathname+u.search+u.hash})}
dec.addEventListener('click',()=>setServ(serv-1));inc.addEventListener('click',()=>setServ(serv+1));
function inView(r){const b=r.getBoundingClientRect(),T=topEdge(),B=getComputedStyle(dock).display==='none'?innerHeight:dock.getBoundingClientRect().top;if(!(b.height>0))return false;if(b.top>=T-1&&b.bottom<=B+1)return true;return b.height>B-T&&(b.top>=T-1&&b.top<=B-48||b.top<T&&b.bottom>B)}
function label(){off(gn,!next);const m=mine(),ok=!next||m&&inView(m);gn.querySelector('.gl').textContent=!next?'すべて完了':!m?next.querySelector('.no').textContent+' 番 '+next.dataset.l+'へ':ok?'完了して次へ':'いまの手順へ';gn.classList.toggle('ok',!!ok)}
const cnt=rs=>rs.filter(r=>done.has(r.dataset.i)).length;
function paint(){allRows.forEach(r=>{const d=done.has(r.dataset.i);r.classList.toggle('done',d);r.querySelector('input').checked=d;r.classList.remove('next');r.removeAttribute('aria-current')});
const k=cnt(rows);next=rows.find(r=>!done.has(r.dataset.i))||null;if(next)allRows.filter(r=>r.dataset.i===next.dataset.i).forEach(r=>{r.classList.add('next');r.setAttribute('aria-current','step')});
const t='完了 '+k+' / '+rows.length,pm=$('pm');$('dock-cnt').textContent=t;pm.querySelector('i').style.width=(k*100/rows.length)+'%';pm.setAttribute('aria-valuenow',k);pm.setAttribute('aria-valuetext',t);
$('mini-cnt').textContent=k+'/'+rows.length;
document.querySelectorAll('[data-pc]').forEach(e=>{const g=[...$(e.dataset.pc).querySelectorAll('.row')];e.textContent=cnt(g)+' / '+g.length});
nav.querySelectorAll('a').forEach(a=>{const g=a.dataset.v==='all'?rows:[...$(a.dataset.v).querySelectorAll('.row')];a.querySelector('.vp').innerHTML=(next&&a.dataset.v!=='all'&&g.some(r=>r.dataset.i===next.dataset.i)?'<b>次</b> ・ ':'')+'<span class="sr">完了 </span>'+cnt(g)+' / '+g.length});
document.querySelectorAll('.gap').forEach(e=>{const n=next?Number(next.querySelector('.no').textContent):0;e.classList.toggle('now',n>=Number(e.dataset.a)&&n<=Number(e.dataset.b))});
ub.hidden=!undoId;label();$('svnote').hidden=!(done.size&&serv!==base)}
function toNext(){const m=mine();if(m)m.scrollIntoView({block:'center',behavior:beh()})}
const say=()=>$('dock-cnt').textContent+(next?'。次は '+next.querySelector('.no').textContent+' 番（'+next.dataset.l+'）':'。すべて完了');
let tick=0;addEventListener('scroll',()=>{if(!tick)tick=requestAnimationFrame(()=>{tick=0;label()})},{passive:true});
allRows.forEach(r=>r.querySelector('input').addEventListener('change',e=>{e.target.checked?done.add(r.dataset.i):done.delete(r.dataset.i);undoId=null;save();paint();live.textContent=say();
const m=mine();if(m){const b=m.getBoundingClientRect();if(b.top<topEdge()||b.bottom>innerHeight-96)toNext()}}));
let at=0;gn.addEventListener('click',()=>{if(!next||Date.now()-at<500)return;const m=mine();if(!m){go('#'+next.id);return}if(view==='all')tab(tabs[0]);if(!inView(m)){toNext();m.querySelector('input').focus({preventScroll:true});return}
at=Date.now();const r=next;done.add(r.dataset.i);undoId=r.dataset.i;save();paint();live.textContent=r.querySelector('.no').textContent+' 番を完了。'+say();toNext()});
ub.addEventListener('click',()=>{if(!undoId)return;const id=undoId;done.delete(id);undoId=null;save();paint();toNext();live.textContent='完了を取り消しました。'+say();gn.focus()});
const cf=$('confirm'),reset=$('reset');function clear(){done=new Set();undoId=null;save();paint()}
reset.addEventListener('click',()=>{doc.classList.add('lock');cf.returnValue='';cf.showModal();$('cf-no').focus()});
$('cf-no').addEventListener('click',()=>cf.close('no'));$('cf-yes').addEventListener('click',()=>cf.close('yes'));cf.addEventListener('click',e=>{if(e.target===cf)cf.close('no')});
cf.addEventListener('close',()=>{doc.classList.remove('lock');if(cf.returnValue==='yes'){clear();live.textContent='チェックをすべて外しました'}reset.focus()});

// 表示の切り替え。正は URL の #（無し＝全体、#d-<料理>＝その料理、その中の行の id ならその行まで送る）
const views=[...document.querySelectorAll('[data-view]')],pos={},foc={},title=document.title;history.scrollRestoration='manual';
function find(hash){let id='';try{id=decodeURIComponent(hash.slice(1))}catch(e){}const el=id&&$(id),v=el&&el.closest('[data-view]');return v?{v:v.id,el:el===v?null:el}:{v:'all',el:null}}
function show(v,el,{say:tell,top}={}){const a=document.activeElement;pos[view]=scrollY;foc[view]=$(view).contains(a)?a:null;const changed=v!==view;view=v;views.forEach(x=>x.hidden=x.id!==v);$('hd').classList.toggle('sr',v!=='all');
nav.querySelectorAll('a').forEach(a=>a.dataset.v===v?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));
$(v).querySelector('.slot').append($('tools'));if(changed)undoId=null;paint();const n=link(v).dataset.t;document.title=v==='all'?title:n+'｜'+title;
if(el){const p=el.closest('[role=tabpanel]');if(p)tab(tabs.find(t=>t.getAttribute('aria-controls')===p.id));el.scrollIntoView({block:el.matches('.row')?'center':'start'});(el.querySelector('input')||el).focus({preventScroll:true})}
else{scrollTo(0,top?0:pos[v]||0);if(!top&&changed){const s=pos[v]>0&&[...$(v).querySelectorAll('.row')].find(inView);(foc[v]||s&&s.querySelector('input')||(v==='all'?$('h-menu'):$(v+'-h'))).focus({preventScroll:true})}}
label();if(tell&&changed)live.textContent=n+'を表示しました'}
// 料理から全体へは、足した履歴を戻す（行き先が段取りの行なら、戻った後にその行へ送る）
let goal=null;
// 選択中をもう一度押すと先頭へ。タブを固定しない低い画面では、段取り／材料のタブを帯の直下へ出す
function go(hash){const {v,el}=find(hash);if(v===view&&!el){const b=tl.getBoundingClientRect(),low=v==='all'&&b.height>0&&getComputedStyle(tl).position!=='sticky';scrollTo({top:low?scrollY+b.top-head()-6:0,behavior:beh()});return}if(v==='all'&&view!=='all'&&history.state&&history.state.sb){goal=el;history.back();return}
const url=location.pathname+location.search+(v==='all'&&!el?'':hash);if(v!==view)history[view==='all'?'pushState':'replaceState']({sb:v!=='all'&&(view==='all'||!!(history.state&&history.state.sb))},'',url);show(v,el,{say:true})}
document.addEventListener('click',e=>{const a=e.target.closest('a[href^="#"]');if(!a||e.metaKey||e.ctrlKey||e.shiftKey||e.button)return;e.preventDefault();go(a.getAttribute('href'))});
addEventListener('popstate',()=>{if(cf.open)cf.close('no');const {v,el}=find(location.hash),g=goal;goal=null;show(v,el||(v==='all'?g:null),{say:true})});
setServ(base);{const {v,el}=find(location.hash);show(v,el,{top:true});if(!el&&done.size&&next)next.scrollIntoView({block:'center'})}label();`;

/**
 * 献立ページの HTML を返す。
 * @param {object} m 検証済みの献立
 * @param {Record<string, object>} recipes slug → 検証済みのレシピ
 * @returns {string}
 */
export function renderMenu(m, recipes) {
  const title = menuTitle(m);
  const short = title.replace(/（.）/, "");
  const cls = Object.fromEntries(m.dishes.map((d, i) => [d.recipe, `d${i}`]));
  const label = Object.fromEntries(m.dishes.map((d) => [d.recipe, d.label]));
  const dn = (slug) => `<span class="dn tag ${cls[slug]}">${esc(label[slug])}</span>`;
  const g = (amount, unit) => `<span data-g="${Math.round(amount * 1000) / 1000}" data-u="${esc(unit)}">${esc(formatAmount(amount, unit))}</span>`;
  const stock = new Map((m.stock ?? []).map((s) => [s.name, s]));
  const agg = aggregate(m, recipes);
  const sv = `<span class="sv">${m.servings}人分</span>`;
  const expMark = (name) => {
    const e = expiryLabel(m.date, stock.get(name)?.expires_on);
    return e ? `<span class="exp">${icon("clock")}${esc(e.text)}</span>` : "";
  };

  // 段取りの行に通し番号を付ける。料理の表示では、同じ行を料理の中の順で並べ直し、通し番号と注記を引く
  let n = 0;
  const order = m.timeline.flatMap((ph) =>
    ph.items.map((it) => {
      const kind = it.prep !== undefined ? "prep" : "step";
      return { ...it, kind, num: it[kind], n: ++n, phase: ph.phase, text: recipes[it.dish][kind === "prep" ? "prep" : "steps"][it[kind] - 1], key: `${it.dish}:${kind}:${it[kind]}` };
    }),
  );
  const kindName = { prep: "下処理", step: "作り方" };
  const noteHtml = (o) => (o.note ? `<p class="note">${icon("parallel")}<span>${esc(o.note)}</span></p>` : "");
  const ingTable = (r) =>
    `<table>${r.ingredients.map((i) => `<tr><td>${esc(i.name)}</td><td class="g">${g((i.amount * m.servings) / r.servings, i.unit)}</td></tr>`).join("")}</table>`;
  const check = (name, tid) => `<label class="chk"><input type="checkbox" aria-label="${esc(`${name}を完了にする`)}" aria-describedby="${tid}"></label>`;

  const tlRow = (o) => {
    const r = recipes[o.dish];
    const src = `${kindName[o.kind]} ${o.num}`;
    return `<li class="row" data-i="${esc(o.key)}" id="r${o.n}" data-l="${esc(label[o.dish])}">${check(`${o.n}. ${r.title} ${src}`, `t${o.n}`)}<div class="body"><p class="src"><span class="no">${o.n}</span>${dn(o.dish)}<span class="k">${esc(r.title)} ・ ${esc(src)}</span></p><p class="txt" id="t${o.n}">${esc(o.text)}</p>${noteHtml(o)}<details><summary>この料理の材料（${sv}）</summary>${ingTable(r)}<a class="tocard" href="#${viewId(o.dish)}-${o.kind}-${o.num}">${esc(label[o.dish])}の手順をまとめて見る<span aria-hidden="true">›</span></a></details></div></li>`;
  };
  const phases = m.timeline
    .map((ph, pi) => {
      const rows = order.filter((o) => o.phase === ph.phase);
      return `<section class="pg" id="ph-${pi}" aria-labelledby="ph-${pi}-h"><h2 class="phase" id="ph-${pi}-h">${esc(ph.phase)}<span class="pc" data-pc="ph-${pi}">0 / ${rows.length}</span></h2><ol class="tl" role="list">${rows.map(tlRow).join("")}</ol></section>`;
    })
    .join("");

  // 材料の合計（期限の印がある材料が先頭・調味料は畳む）
  const aggRow = (row) => {
    const s = stock.get(row.name);
    // 同じ料理の中で 2 回使う材料（下味の水とたれの水など）は 1 つにまとめる
    const by = Object.entries(row.uses.reduce((o, u) => ({ ...o, [u.dish]: (o[u.dish] ?? 0) + u.amount }), {})).map(([dish, amount]) => ({ dish, amount }));
    const uses = by.length === 1 ? `<span>${esc(course(recipes[by[0].dish]))} ${dn(by[0].dish)}</span>` : by.map((u) => `<span>${dn(u.dish)} ${g(u.amount, row.unit)}</span>`).join("");
    const note = s?.note ? `<span class="snote bo">${esc(`${m.servings}人分で${s.note}`)}</span>` : "";
    return `<tr><td>${esc(row.name)}${expMark(row.name)}<span class="uses">${uses}</span>${note}</td><td class="g">${g(row.amount, row.unit)}</td></tr>`;
  };
  const sorted = [...agg].sort((a, b) => Number(!!stock.get(b.name)?.expires_on) - Number(!!stock.get(a.name)?.expires_on));
  const seas = sorted.filter((r) => SEASONINGS.has(r.name));
  const aggHtml = `<table>${sorted.filter((r) => !SEASONINGS.has(r.name)).map(aggRow).join("")}</table>${seas.length ? `<details><summary class="sub">調味料・油（${seas.length}品）</summary><table>${seas.map(aggRow).join("")}</table></details>` : ""}`;
  const soon = agg.map((row) => ({ row, e: expiryLabel(m.date, stock.get(row.name)?.expires_on) })).filter((x) => x.e?.soon);
  const alert = soon.length
    ? `<section class="alert" id="soon" aria-labelledby="h-soon"><h2 class="ph" id="h-soon">${icon("clock")}<span>期限が近い在庫を使います<span class="nb">（${m.servings}人分）</span></span></h2><ul role="list">${soon.map((x) => `<li><b>${esc(x.row.name)}</b> ${esc(formatAmount(x.row.amount, x.row.unit))}・${esc(x.e.text.replace(/^期限 /, ""))}</li>`).join("")}</ul></section>`
    : "";

  // 料理ごとの表示
  const dishView = (d) => {
    const r = recipes[d.recipe];
    const id = viewId(d.recipe);
    const mine = order.filter((o) => o.dish === d.recipe).sort((a, b) => (a.kind === b.kind ? a.num - b.num : a.kind === "prep" ? -1 : 1));
    const row = (o) => {
      const rid = `${id}-${o.kind}-${o.num}`;
      const name = `${kindName[o.kind]} ${o.num}`;
      return `<li class="row" data-i="${esc(o.key)}" id="${rid}">${check(name, `${rid}-t`)}<div class="body"><p class="src"><span class="no">${name}</span><span class="k">段取りの ${o.n} 番</span></p><p class="txt" id="${rid}-t">${esc(o.text)}</p>${noteHtml(o)}</div></li>`;
    };
    // 料理の行のあいだに、段取りではほかの料理が入る所を示す（休ませる・冷ます間の作業を見落とさせない）
    const between = (o, i) => {
      const from = i ? mine[i - 1].n + 1 : o.n;
      if (from >= o.n) return "";
      const names = [...new Set(order.filter((x) => x.n >= from && x.n < o.n).map((x) => label[x.dish]))].join("・");
      const range = from === o.n - 1 ? `${from}` : `${from}〜${o.n - 1}`;
      return `<li class="gap" data-a="${from}" data-b="${o.n - 1}"><a class="lk" href="#r${from}">先に 段取りの ${range} 番（${esc(names)}）<span aria-hidden="true">›</span></a></li>`;
    };
    const list = (kind) => {
      const lid = `${id}-${kind}`;
      const rows = mine.filter((o) => o.kind === kind);
      return `<section id="${lid}" aria-labelledby="${lid}-h"><h3 id="${lid}-h" tabindex="-1">${kindName[kind]} <span class="pc" data-pc="${lid}">0 / ${rows.length}</span></h3><ol class="tl" role="list">${rows.map((o) => between(o, mine.indexOf(o)) + row(o)).join("")}</ol></section>`;
    };
    // 節へ跳ぶ切り替え（料理カードの上端の 4 つと同じ並び・形。ここでは固定せず本文の頭に置く）
    const secId = { "h-ing": `${id}-ing`, "h-prep": `${id}-prep-h`, "h-steps": `${id}-step-h`, "h-point": `${id}-pt` };
    const secs = `<nav class="secs" aria-label="${esc(r.title)}の中">${JUMPS.map((j) => `<a href="#${secId[j.id]}">${jIcon(j.icon)}<span>${esc(j.label)}</span></a>`).join("")}</nav>`;
    const hasGrams = [...r.prep, ...r.steps, r.point].some((t) => /\d+(?:\.\d+)?g/.test(t));
    const ings = r.ingredients
      .map((i) => `<tr><td>${esc(i.name)}${expMark(ingredientKey(i.name))}</td><td class="g">${g((i.amount * m.servings) / r.servings, i.unit)}</td></tr>`)
      .join("");
    return `<section class="dv" id="${id}" data-view="${id}" aria-labelledby="${id}-h" hidden>
<div class="kicker">${esc(r.kicker)}${dn(d.recipe)}</div><h2 id="${id}-h" tabindex="-1">${phrase(r.title)}</h2><p class="lead">${esc(r.lead)}</p>${secs}<div class="slot"></div>
<div class="two"><section aria-labelledby="${id}-ing"><h3 id="${id}-ing" tabindex="-1">材料（${sv}）</h3><table>${ings}</table></section>
<div>${list("prep")}${list("step")}
<section aria-labelledby="${id}-pt"><h3 id="${id}-pt" tabindex="-1">ポイント</h3>${hasGrams ? `<p class="svnote gnote" data-rs="${r.servings}" hidden>本文中の分量は${r.servings}人分の量です</p>` : ""}<p class="pt">${esc(r.point)}</p><p class="from">出典: ${esc(r.source)}</p></section>
<a class="lk" href="/${esc(d.recipe)}?from=${esc(m.slug)}" data-rs="${r.servings}">この料理のカードを開く<span aria-hidden="true">›</span></a></div></div></section>`;
  };

  // 切り替え（DOM は 1 組。サイドバーと上端の切り替えは CSS で見せ分ける）
  const item = (v, { c, name, long, ico, dish = "" }) =>
    `<li><a href="#${v}" data-v="${v}" data-n="${esc(name)}" data-t="${esc(long)}"${v === "all" ? ' aria-current="page"' : ""}>${icon(ico)}<span class="tx"><span class="vs"><span class="vc">${esc(c)}</span> <span class="vn ${dish}">${esc(name)}</span></span> <span class="vl">${phrase(long)}</span><span class="vp"></span></span></a></li>`;
  const nav = `<nav class="views" id="views" aria-label="献立の表示"><ul role="list">${item("all", { c: "献立", name: "全体", long: "段取り・材料と在庫", ico: "steps" })}${m.dishes
    .map((d) => item(viewId(d.recipe), { c: course(recipes[d.recipe]), name: d.label, long: recipes[d.recipe].title, ico: "dish", dish: cls[d.recipe] }))
    .join("")}</ul></nav>`;

  // アプリが読む料理の一覧（表示しない）。main の data-*、ul.dishes の a[href]・.tag・.t・.c、#panel-ings の表の
  // .tag・.exp・.snote・data-g／data-u を menu_today.py が読む。名前を変えるときは先にアプリの側を直す
  const menuData = `<ul class="dishes" hidden>${m.dishes.map((d) => `<li><a href="/${esc(d.recipe)}"><span class="tag">${esc(d.label)}</span><span class="t">${esc(recipes[d.recipe].title)}</span><span class="c">${esc(course(recipes[d.recipe]))}</span></a></li>`).join("")}</ul>`;

  const tools = `<div class="tools" id="tools"><div class="tool" role="group" aria-labelledby="h-serv"><span class="lb" id="h-serv">${icon("people")}人数</span><div class="scale"><button type="button" id="dec" aria-label="人数を減らす">−</button><span class="val sv" aria-live="polite">${m.servings}人分</span><button type="button" id="inc" aria-label="人数を増やす">＋</button></div></div>${renderWakeTool()}<p class="svnote" id="svnote" hidden>完了にした手順は、変える前の人数で作っています。</p></div>`;
  const tabs = `<div class="tabs" role="tablist" aria-label="全体の表示"><button type="button" role="tab" id="tab-steps" aria-controls="panel-steps" aria-selected="true">${icon("steps")}段取り<span class="n" id="mini-cnt">0/${n}</span></button><button type="button" role="tab" id="tab-ings" aria-controls="panel-ings" aria-selected="false" tabindex="-1">${icon("basket")}材料と在庫<span class="n">${agg.length}</span></button></div>`;

  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${esc(title)}</title><style>${MENU_CSS}${SB_CSS}
</style><noscript><style>[data-view][hidden],#panel-ings[hidden]{display:block!important}.tabs,.dock,#reset,.scale button{display:none!important}</style></noscript></head><body>
${renderAppbar({ back: { href: "/", label: "一覧" }, title: short })}
<div class="shell">${nav}
<div class="wrap"><main id="menu" data-slug="${esc(m.slug)}" data-base="${m.servings}" data-date="${esc(m.date)}" data-meal="${esc(m.meal)}" data-dishes="${esc(m.dishes.map((d) => d.recipe).join(" "))}">
<div id="hd"><div class="kicker">献立 ・ ${m.dishes.length}品</div><h1 id="h-menu" tabindex="-1">${phrase(title)}</h1></div>
<section id="all" data-view="all" aria-label="献立全体">
<p class="lead">${esc(m.lead)}</p>${alert}<div class="slot">${tools}</div>
${tabs}
<div class="two"><section id="panel-steps" role="tabpanel" aria-labelledby="tab-steps">${phases}<button type="button" class="btn quiet reset" id="reset">チェックをすべて外す</button></section>
<section id="panel-ings" role="tabpanel" aria-labelledby="tab-ings" hidden><h2 class="sec">材料の合計（${sv}）</h2>${aggHtml}<p class="foot">料理をまたいで合算しています。期限の印は${esc(title.replace(/の.+$/, ""))}が基準です。期限の記録が無い材料には印を付けていません。</p></section></div>
</section>
${m.dishes.map(dishView).join("\n")}
${menuData}
</main></div></div>
<div class="dock" id="dock"><div class="thin" role="progressbar" id="pm" aria-label="手順の進み" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="0" aria-valuetext="完了 0 / ${n}"><i></i></div><span class="dc" id="dock-cnt">完了 0 / ${n}</span><button type="button" class="btn quiet" id="undo" hidden>${icon("undo")}<span>元に戻す</span></button><button type="button" class="btn solid" id="go-next"><span class="gi-to">${icon("down")}</span><span class="gi-ok">${icon("check")}</span><span class="gl">いまの手順へ</span></button></div>
<p class="sr" id="live" aria-live="polite"></p>
<dialog class="confirm" id="confirm" aria-labelledby="cf-h" aria-describedby="cf-d"><h2 id="cf-h">チェックをすべて外しますか？</h2><p id="cf-d">この端末に保存した、この献立の完了のチェックを外します。</p><div class="acts"><button type="button" class="btn quiet" id="cf-no">やめる</button><button type="button" class="btn solid" id="cf-yes">外す</button></div></dialog>
<script>${SB_JS}
</script><script>${NAV_JS}
</script></body></html>`;
}
