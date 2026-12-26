// 献立ページの実検査（docs/menu-pages.md 13 章）。描画した後の実物で測る。
// 使い方: npm run test:sidebar（全部の部を並列で流す）／node tests/sidebar/check.mjs <部>（1 つだけ）。--no-shots で画面を撮らない。
// スクリーンショットは docs/ui4-sidebar/ に出る。
// 道具の限界: 窓が前面に無いので :focus-visible は発火しない。輪は、同じ宣言をいまの要素に当てて隠れと濃さを測る。
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { compile, ORIGIN, SLUG, start, TIGHT } from "./driver.mjs";

const OUT = fileURLToPath(new URL("../../docs/ui4-sidebar/", import.meta.url));
const SHOTS = !process.argv.includes("--no-shots");
mkdirSync(OUT, { recursive: true });
const PARTS = ["first", "look-light", "look-dark", "state", "keys-phone", "keys-large", "ax"];
const PART = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (PART && !PARTS.includes(PART)) { console.error(`部は ${PARTS.join("・")} のどれか`); process.exit(2); }
if (!PART) {
  // 部は互いに独立（別プロセス・別の保存領域）。全部を同時に流し、件数を合算する
  compile();
  const runs = PARTS.map((n) => new Promise((ok) => {
    let out = "";
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), n, ...(SHOTS ? [] : ["--no-shots"])]);
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => { process.stdout.write(`== ${n}\n${out}`); const m = out.match(/(\d+) PASS \/ (\d+) FAIL\s*$/); ok({ code, n: m ? [+m[1], +m[2]] : [0, 1] }); });
  }));
  const r = await Promise.all(runs);
  const [a, b] = r.reduce((t, x) => [t[0] + x.n[0], t[1] + x.n[1]], [0, 0]);
  console.log(`合計 ${a} PASS / ${b} FAIL`);
  process.exit(r.every((x) => x.code === 0) ? 0 : 1);
}
const { cmd, ev, close } = await start();
let fails = 0, passes = 0;
const check = (name, ok, detail = "") => {
  ok ? passes++ : fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail === "" ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 窓が画面に出ないと requestAnimationFrame と滑らかなスクロールが止まるので、測る側だけ置き換える
const SHIM = `(window.requestAnimationFrame=f=>setTimeout(f,10),Element.prototype.scrollIntoView=(o=>function(a){return o.call(this,a&&typeof a==='object'?{...a,behavior:'auto'}:a)})(Element.prototype.scrollIntoView),window.scrollTo=(o=>function(a,b){return typeof a==='object'?o.call(window,0,a.top):o.call(window,a,b)})(window.scrollTo),1)`;
const LIB = `(window.T={
 vis:e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>1&&r.height>1&&s.visibility!=='hidden'&&!e.closest('[hidden]')&&!e.closest('.sr')},
 rgb:s=>{const m=s.match(/[\\d.]+/g).map(Number);return{r:m[0],g:m[1],b:m[2],a:m.length>3?m[3]:1}},
 bg(e){const st=[];for(let x=e;x;x=x.parentElement){const c=T.rgb(getComputedStyle(x).backgroundColor);if(c.a>0){st.push(c);if(c.a===1)break}}let o={r:255,g:255,b:255};for(const c of st.reverse())o={r:c.r*c.a+o.r*(1-c.a),g:c.g*c.a+o.g*(1-c.a),b:c.b*c.a+o.b*(1-c.a)};return o},
 lum:c=>[c.r,c.g,c.b].map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0),
 cr(a,b){const[x,y]=[T.lum(a),T.lum(b)].sort((p,q)=>q-p);return(x+.05)/(y+.05)},
 text(){let min=99,n=0,bad=[],small=[];const w=document.createTreeWalker(document.body,4);while(w.nextNode()){const t=w.currentNode,e=t.parentElement;if(!t.data.trim()||/SCRIPT|STYLE/.test(e.tagName)||!T.vis(e)||e.closest('[aria-disabled=true]'))continue;const s=getComputedStyle(e),c=T.cr(T.rgb(s.color),T.bg(e)),f=parseFloat(s.fontSize);n++;min=Math.min(min,c);if(c<4.5)bad.push([t.data.trim().slice(0,12),+c.toFixed(2)]);if(f<14.8)small.push([t.data.trim().slice(0,12),f])}return{n,min:+min.toFixed(2),bad:bad.slice(0,5),small:small.slice(0,5)}},
 edge(){const bad=[];let n=0;document.querySelectorAll('.views a,.tabs,.row,.btn,.scale button,.alert,.pt').forEach(e=>{if(!T.vis(e)||e.closest('[aria-disabled=true]'))return;const s=getComputedStyle(e);n++;const c=T.cr(T.rgb(s.borderTopColor),T.bg(e.parentElement));if(!(parseFloat(s.borderTopWidth)>=1)||c<3)bad.push([e.className||e.textContent.slice(0,10),+c.toFixed(2)])});return{n,bad}},
 hit(){const bad=[];let n=0;document.querySelectorAll('a,button,input,summary').forEach(e=>{if(!T.vis(e))return;const t=e.closest('label')||e,r=t.getBoundingClientRect(),m=e.tagName==='SUMMARY'?44:48;n++;if(r.width<m-.5||r.height<m-.5)bad.push([e.id||e.textContent.trim().slice(0,14),Math.round(r.width),Math.round(r.height)])});return{n,bad}},
 clip(){return[...document.querySelectorAll('.views a,.secs a,.dock .btn,.tabs button')].filter(T.vis).filter(e=>e.scrollWidth>e.clientWidth+1||[...e.querySelectorAll('.vc,.vn,span')].some(x=>T.vis(x)&&(x.getBoundingClientRect().right>e.getBoundingClientRect().right+.5||x.getBoundingClientRect().left<e.getBoundingClientRect().left-.5))).map(e=>e.textContent.trim().slice(0,12))},
 fixed(){const H=innerHeight,b=T.vis(bar)&&getComputedStyle(bar).position==='sticky'?bar.offsetHeight:0,n=wide.matches?0:nav.offsetHeight;const t=T.vis(tl)&&getComputedStyle(tl).position==='sticky'?tl.offsetHeight+6:0;return +((b+n+t+dock.offsetHeight)/H).toFixed(3)},
 press(e){const q=e.getBoundingClientRect();if(q.top<0||q.bottom>innerHeight)e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);if(!h||!(h===e||e.contains(h)||h.contains(e)))throw new Error('押せない: '+(h&&h.className));e.click();return 1},
 st(){return{view,hash:location.hash,shown:views.filter(x=>!x.hidden).map(x=>x.id),cur:[...nav.querySelectorAll('[aria-current=page]')].map(a=>a.dataset.v),title:document.title,y:Math.round(scrollY),act:(e=>e.id||(e.closest('.row')?'row:'+e.closest('.row').id:e.dataset&&e.dataset.v?'nav:'+e.dataset.v:e.tagName))(document.activeElement),len:history.length,live:live.textContent,btn:document.querySelector('.gl').textContent,done:[...done].length}}
},window.errs=[],addEventListener('error',e=>errs.push(e.message)),1)`;
const size = (w, h) => cmd({ cmd: "size", w, h });
async function open(hash = "", { keep = false, slug = SLUG } = {}) {
  if (!keep) { await cmd({ cmd: "load", url: `${ORIGIN}/` }); await ev("(localStorage.clear(),sessionStorage.clear(),1)"); } else await cmd({ cmd: "load", url: `${ORIGIN}/` });
  await cmd({ cmd: "load", url: `${ORIGIN}/${slug}${hash}` });
  await ev(SHIM); await ev(LIB); await sleep(60);
}
const shot = (n) => (SHOTS ? cmd({ cmd: "shot", out: join(OUT, `${n}.png`) }) : null);
const st = () => ev("T.st()");
const press = async (sel) => { await ev(`T.press(document.querySelector(${JSON.stringify(sel)}))`); await sleep(80); return st(); };
const TAB = { cmd: "key", code: 48, ch: "\t" }, ENTER = { cmd: "key", code: 36, ch: "\r" };
const LAMB = "d-lamb-chinjao-roosu", nth = (v) => `#views a[data-v="${v}"]`;
const SIZES = [["narrow", 390, 844], ["narrow320", 320, 568], ["land", 844, 390], ["tablet", 768, 1024], ["mid", 1024, 768], ["wide", 1280, 800]];

try {
  // 1. 見た目の基準（両テーマ × 幅 × 表示）
  for (const scheme of ["light", "dark"].filter((x) => PART === `look-${x}`)) {
    await cmd({ cmd: "scheme", v: scheme });
    for (const [name, w, h] of SIZES) {
      await size(w, h);
      for (const [vn, hash] of [["all", ""], ["ings", "#panel-ings"], ["dish", `#${LAMB}`]]) {
        await open(hash);
        const id = `${scheme}/${name} ${w}x${h}/${vn}`;
        const o = await ev("({over:document.documentElement.scrollWidth-innerWidth,text:T.text(),edge:T.edge(),hit:T.hit(),clip:T.clip(),fixed:T.fixed(),wide:wide.matches,errs})");
        check(`${id} 横のはみ出しなし`, o.over <= 0, o.over);
        check(`${id} 文字 4.5:1 以上`, o.text.n > 20 && !o.text.bad.length, { n: o.text.n, min: o.text.min, bad: o.text.bad });
        check(`${id} 文字は約 15px 以上`, !o.text.small.length, o.text.small);
        check(`${id} 縁 3:1 以上`, o.edge.n > 5 && !o.edge.bad.length, o.edge.bad);
        check(`${id} 当たり 48px 以上（開閉 44px）`, o.hit.n > 8 && !o.hit.bad.length, o.hit.bad);
        check(`${id} 切り替えとボタンの文字が切れない`, !o.clip.length, o.clip);
        check(`${id} 固定の帯は画面の 35% 以下`, o.fixed <= 0.35, o.fixed);
        if (vn === "dish") { await sleep(60); check(`${id} 直接開いても先頭から（上端の戻るが見える）`, (await st()).y === 0, (await st()).y); }
        if (vn === "ings" && h >= 720 && w < 1200) {
          const k = await ev("(scrollTo(0,document.documentElement.scrollHeight),[Math.round(tl.getBoundingClientRect().top-head()),stuck()])");
          check(`${id} 下まで送ってもタブが上端に残る`, k[1] && k[0] >= 0 && k[0] <= 7, k); await ev("(scrollTo(0,0),1)");
        }
        check(`${id} サイドバーは幅 840px 以上かつ高さ 501px 以上だけ`, o.wide === (w >= 840 && h >= 501));
        check(`${id} スクリプトのエラーなし`, !o.errs.length, o.errs);
        if (scheme === "light" || (vn !== "ings" && /^(narrow|wide)$/.test(name))) await shot(`${scheme}-${name}-${vn}`);
      }
    }
  }
  await cmd({ cmd: "scheme", v: "light" });

  // 1b. 最初の画面: 段取りの 1 行目が、下端のバーに隠れずに本文 2 行ぶん以上見える（行が短ければ全部）。低い画面と在庫 5 件が重なるときは行の頭まで
  for (const scheme of PART === "first" ? ["light", "dark"] : []) {
    await cmd({ cmd: "scheme", v: scheme });
    for (const slug of [SLUG, "2026-12-11-dinner", TIGHT]) for (const [w, h] of [[390, 844], [390, 664], [360, 740], [360, 640], [430, 932], [768, 1024], [1024, 768], [1280, 800]]) {
      await size(w, h); await open("", { slug });
      await ev("($('wake-tool').hidden=false,1)"); // 検査器は Wake Lock を持たないので、対応端末と同じ「調理モード」の行を出す
      if (slug === TIGHT && h < 700) continue; // 在庫 5 件で Safari のバーも出た画面は基準の外（標準 9.2）
      const floor = (slug === TIGHT && h < 800 && w < 600) || h === 640 ? 0 : 2; // 低い画面＋在庫 5 件と、360×640 は、行の頭が見えればよい
      const o = await ev("(()=>{const r=rows[0].getBoundingClientRect(),t=rows[0].querySelector('.txt'),b=t.getBoundingClientRect(),lh=parseFloat(getComputedStyle(t).lineHeight),d=dock.getBoundingClientRect().top;return{top:Math.round(r.top),dock:Math.round(d),lines:+((Math.min(b.bottom,d)-b.top)/lh).toFixed(1),all:+(b.height/lh).toFixed(1)}})()");
      check(`${scheme}/${w}x${h}/${slug} 最初の画面に段取りの 1 行目が見える（${floor ? `${floor} 行ぶん以上` : "行の頭"}）`, o.top < o.dock - 24 && o.lines >= Math.min(floor, o.all), o);
      if (slug === TIGHT && w === 390) await shot(`${scheme}-narrow-tight`);
      if (slug === SLUG && h === 664) await shot(`${scheme}-narrow-low`);
    }
  }
  await cmd({ cmd: "scheme", v: "light" });
  if (PART === "first") {
    // Safari のバーが出入りして高さだけが変わっても、題と余白は動かない（送る途中に本文が跳ねない）
    await size(390, 664); await open("");
    const top = "[doc.classList.contains('low'),Math.round(rows[0].getBoundingClientRect().top+scrollY)]";
    const a = await ev(top); await size(390, 800); const b = await ev(top);
    check("高さだけが変わっても、最初の画面の並びは変わらない", a[0] && b[0] && a[1] === b[1], [a, b]);
  }

  if (PART === "state") {
  // 2. 切り替えの状態（URL・履歴・題・選択中・通知・フォーカス）
  await size(390, 844); await open();
  let s = await st(); const len0 = s.len;
  check("開いた直後は全体", s.view === "all" && s.hash === "" && s.cur.join() === "all" && s.shown.join() === "all", s);
  await ev("(scrollTo(0,1500),1)"); await sleep(60);
  s = await press(nth(LAMB));
  check("料理へ: URL・表示・選択中・題・通知", s.hash === `#${LAMB}` && s.shown.join() === LAMB && s.cur.join() === LAMB && s.title.startsWith("ラムのチンジャオロース") && s.live.includes("表示しました"), s);
  check("料理へ: 先頭から見せ、見出しへフォーカス", s.y === 0 && s.act === `${LAMB}-h`, [s.y, s.act]);
  s = await press(nth("d-nameko-enoki-soup"));
  check("料理→料理は履歴を増やさない", s.len === len0 + 1 && s.view === "d-nameko-enoki-soup", [len0, s.len]);
  await ev("(history.back(),1)"); await sleep(250); s = await st();
  check("戻る操作 1 回で全体へ・元の位置へ", s.view === "all" && s.hash === "" && Math.abs(s.y - 1500) < 5, s);
  check("戻った後のフォーカスは見えている行", await ev("(r=>r.top>=topEdge()-1&&r.bottom<=dock.getBoundingClientRect().top+1)(document.activeElement.getBoundingClientRect())"), s.act);
  s = await press(nth("all"));
  check("選択中の全体をもう一度押すと先頭へ", s.y === 0, s.y);
  await size(390, 664); await open(); await ev("(scrollTo(0,1500),1)"); await sleep(60); await press(nth("all"));
  const tb = await ev("[Math.round(tl.getBoundingClientRect().top-head()),Math.round(tl.getBoundingClientRect().bottom),Math.round(dock.getBoundingClientRect().top)]");
  check("低い画面（390×664・Safari のバーが出た高さ）では、全体を押すとタブが帯の直下に出る", tb[0] >= 0 && tb[0] <= 8 && tb[1] < tb[2], tb);
  await size(390, 844);
  await open(`#${LAMB}`); s = await st(); const lenD = s.len;
  s = await press(nth("all"));
  check("料理の URL を直接開いて全体へ: ページの外へ出ない", s.view === "all" && s.hash === "" && s.len === lenD, s);
  await open("#nai"); s = await st();
  check("知らない # は全体", s.view === "all", s);
  await open(`#${LAMB}-step-3`); s = await st();
  check("手順の # はその行を帯に隠さず出す", s.view === LAMB && (await ev(`inView($('${LAMB}-step-3'))`)), s);

  // 3. 段取りと料理の行き来・完了の共有
  await open();
  await ev("(rows[6].querySelector('details').open=true,1)");
  s = await press("#r7 .tocard");
  check("段取りの行から、その料理の同じ手順へ", s.hash === `#${LAMB}-step-2` && s.act === `row:${LAMB}-step-2`, s);
  await ev("(rows.slice(0,6).forEach(r=>r.querySelector('input').click()),1)"); await sleep(60); s = await st();
  check("同じ完了が料理の表示にも出る", (await ev(`$('${LAMB}-step-1').querySelector('input').checked&&$('${LAMB}-step-1').classList.contains('done')`)) && s.done === 6, s.done);
  await ev(`($('${LAMB}-step-2').scrollIntoView({block:'center'}),label(),1)`);
  s = await press("#go-next");
  check("料理の表示で完了: 次がほかの料理なら段取りへ案内（待ち時間を飛ばさない）", s.done === 7 && s.btn === "8 番 セロリへ" && s.view === LAMB, s);
  await shot("light-narrow-dish-after7");
  await ev("(gn.click(),1)"); s = await st();
  check("続けて押しても 2 行目を完了にしない（0.5 秒）", s.done === 7 && s.view === LAMB, s);
  await sleep(520); const lenG = (await st()).len; await press("#go-next"); await sleep(250); s = await st();
  check("案内で段取りへ移っても、履歴に全体が 2 つ並ばない", s.len === lenG && s.hash === "" && (await ev("!(history.state&&history.state.sb)")), s);
  check("案内を押すと段取りの 8 番へ", s.view === "all" && s.act === "row:r8" && s.done === 7 && (await ev("inView(rows[7])")), s);
  s = await press("#go-next"); check("段取りで完了して次へ", s.done === 8, s.done);
  s = await press("#undo"); check("元に戻す", s.done === 7, s.done);
  await open("", { keep: true }); s = await st();
  check("読み直しても完了が残り、次の行が見える", s.done === 7 && (await ev("inView(rows[7])")), s);
  for (const [w, h] of [[390, 844], [320, 568]]) {
    await size(w, h); await ev("(clear(),rows.slice(0,11).forEach(r=>done.add(r.dataset.i)),paint(),next.scrollIntoView({block:'center'}),label(),1)");
    await sleep(60); await press("#go-next"); await sleep(600); if (!(await ev("!ub.hidden"))) { await press("#go-next"); await sleep(60); }
    const o = await ev("(()=>{const v=[...dock.children].filter(e=>e.id!=='pm'&&e.getBoundingClientRect().width>0).map(e=>e.getBoundingClientRect());return{undo:!ub.hidden,done:done.size,n:v.length,ok:v.every((r,i)=>r.left>=0&&r.right<=innerWidth&&(!i||r.left>=v[i-1].right+4))&&dock.querySelector('#go-next').scrollWidth<=gn.clientWidth+1}})()");
    check(`下端のバーは 2 桁の完了と「元に戻す」が重ならない ${w}px`, o.undo && o.done >= 12 && o.ok, o);
  }
  await size(390, 844); await ev("(paint(),1)");
  await press("#reset"); check("すべて外すの確認は「やめる」から", (await st()).act === "cf-no" && (await ev("getComputedStyle(dock).display==='none'")));
  s = await press("#cf-yes"); for (let k = 0; k < 10 && s.act !== "reset"; k++) { await sleep(50); s = await st(); } // close の知らせは非同期
  check("すべて外す", s.done === 0 && s.act === "reset", s);
  await ev("(rows.forEach(r=>r.querySelector('input').click()),1)"); s = await st();
  check("全部終えたら「すべて完了」", s.btn === "すべて完了" && s.done === 19, s.btn);

  // 4. 人数は表示をまたいで 1 つ
  await open(); await press("#inc"); s = await press(nth(LAMB));
  check("人数が料理の表示にも効く（280g → 420g）", await ev(`$('${LAMB}').querySelector('td.g').textContent==='420g'&&$('tools').closest('[data-view]').id==='${LAMB}'`));
  check("単独のカードへ人数を渡す", await ev(`$('${LAMB}').querySelector('a[data-rs]').href.endsWith('/lamb-chinjao-roosu?from=${SLUG}&serv=3')`));

  }

  // 5. キーボード（実キー）: 並び・Enter・輪・固定の帯に隠れない
  for (const [name, w, h] of PART.startsWith("keys") ? (PART === "keys-phone" ? SIZES.slice(0, 3) : SIZES.slice(3)) : []) {
    await size(w, h); await open();
    const seq = []; const hidden = []; const ring = [];
    for (let i = 0; i < 30; i++) {
      await cmd(TAB); await sleep(12);
      const look = () => ev(`(e=>{const r=e.getBoundingClientRect(),o=e.style.outline;e.style.outline='3px solid var(--focus)';const c=T.cr(T.rgb(getComputedStyle(e).outlineColor),T.bg(e.parentElement));e.style.outline=o;const inNav=nav.contains(e),fix=bar.contains(e)||inNav||dock.contains(e);return{d:[e.closest('.row')?e.closest('.row').id:e.id,e.tagName,Math.round(r.top),Math.round(r.bottom),Math.round(topEdge()),Math.round(dock.getBoundingClientRect().top)].join(' '),k:e.id||(inNav?'nav:'+e.dataset.v:e.closest('.row')?e.closest('.row').id+':'+e.tagName:e.tagName),ok:fix||(r.bottom>topEdge()&&r.top<dock.getBoundingClientRect().top&&(r.top>=topEdge()-1||r.height>200)),c}})(document.activeElement)`);
      // フォーカスした要素への送りは次の描画で起きるので、落ち着くまで最大 0.4 秒だけ待つ
      let o = await look(); for (let k = 0; k < 4 && !o.ok; k++) { await sleep(100); o = await look(); }
      seq.push(o.k); if (!o.ok) hidden.push(o.d); if (o.c < 3) ring.push([o.k, o.c]);
    }
    const want = ["nav-back", "nav:all", `nav:${LAMB}`, "nav:d-mushroom-garlic-pepper", "nav:d-celery-paprika-kurozu", "nav:d-nameko-enoki-soup", "dec", "inc"];
    check(`${name} Tab の順: 戻る → 切り替え → 人数 → 本文`, seq.slice(0, 8).join() === want.join(), seq.slice(0, 11));
    check(`${name} フォーカスが固定の帯に隠れない`, !hidden.length, hidden);
    check(`${name} フォーカスの輪は 3:1 以上`, !ring.length, ring);
  }
  if (PART === "keys-phone") {
  await size(390, 844); await open();
  for (let i = 0; i < 3; i++) await cmd(TAB);
  await cmd(ENTER); await sleep(100); const s = await st();
  check("切り替えを Enter で押せる", s.view === LAMB && s.act === `${LAMB}-h`, s);
  await cmd(TAB); await sleep(20);
  check("切り替えた後の Tab は、その料理の中の最初の操作へ（切り替えを通り直さない）", await ev(`$('${LAMB}').contains(document.activeElement)`), (await st()).act);
  }

  // 6. 読み上げの構造（AX ツリー）
  if (PART === "ax") {
  await size(390, 844);
  const ax = async () => (await cmd({ cmd: "ax" })).v;
  await open(); let t = await ax();
  const names = (r) => [r.title, r.desc].filter(Boolean).join(" ");
  const links = t.filter((r) => r.role === "AXLink" && r.cur === "page");
  check("AX: 選択中（page）は 1 つで全体", links.length === 1 && names(links[0]).includes("全体"), links.map(names));
  check("AX: 切り替えの navigation に名前", t.some((r) => r.sub === "AXLandmarkNavigation" && names(r).includes("献立の表示")));
  check("AX: banner・main が 1 つずつ", t.filter((r) => r.sub === "AXLandmarkBanner").length === 1 && t.filter((r) => r.sub === "AXLandmarkMain").length === 1);
  check("AX: 料理のリンクは全名で読める", t.some((r) => r.role === "AXLink" && names(r).includes("マッシュルームのにんにく黒こしょう炒め")));
  check("AX: 見えていない料理は木に無い", !t.some((r) => r.role === "AXHeading" && names(r).includes("ポイント")));
  check("AX: タブは 2 つ", t.filter((r) => r.role === "AXRadioButton" || r.sub === "AXTabButton").length === 2);
  await press(nth(LAMB)); t = await ax();
  const cur2 = t.filter((r) => r.role === "AXLink" && r.cur === "page");
  check("AX: 切り替えると選択中が料理へ移る", cur2.length === 1 && names(cur2[0]).includes("ラムのチンジャオロース"), cur2.map(names));
  const heads = t.filter((r) => r.role === "AXHeading").map((r) => `${r.value}:${names(r)}`);
  check("AX: h1 は献立名で 1 つ、料理名は h2、節は h3", heads.filter((x) => x.startsWith("1:")).length === 1 && heads.some((x) => x.startsWith("2:") && x.includes("ラム")) && heads.filter((x) => x.startsWith("3:")).length === 4, heads);

  // 7. スクリプトなし
  await cmd({ cmd: "js", v: false }); await cmd({ cmd: "load", url: `${ORIGIN}/` }); await cmd({ cmd: "load", url: `${ORIGIN}/${SLUG}` });
  t = await ax(); await shot("light-narrow-nojs"); await cmd({ cmd: "js", v: true });
  check("スクリプトなし: 全料理と材料が読める・効かない操作が出ない", t.filter((r) => r.role === "AXHeading" && /ポイント/.test(names(r))).length === 4 && t.some((r) => r.role === "AXHeading" && names(r).includes("材料の合計")) && !t.some((r) => /いまの手順へ|人数を増やす/.test(names(r))));
  }
} catch (e) {
  fails++; console.log(`ERROR ${e.stack}`);
}
close();
console.log(`${passes} PASS / ${fails} FAIL`);
process.exit(fails ? 1 : 0);
