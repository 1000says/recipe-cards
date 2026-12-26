// 変異検証: テストが欠陥を実際に捕まえるかを確かめる。
// 原本は書き換えず、一時フォルダへ写してから壊し、テストが FAIL になることを見る。
// 使い方: node tests/mutate.mjs（ブラウザの変異は Chrome が要る）／node tests/mutate.mjs unit（単体テストの変異だけ）

import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ONLY = process.argv[2];
const MUTANTS_ALL = [
  { name: "カード: 作り方を番号つきの一覧にしない", file: "src/render.js", from: '<ol class="steps" role="list">', to: '<div class="steps">', test: "unit" },
  { name: "カード: スクリプトなしで ± を隠さない", file: "src/render.js", from: "<noscript><style>.scale button{display:none}</style></noscript>", to: "", test: "unit" },
  { name: "献立: 画面より高い行を完了にできない", file: "src/menu-page.js", from: "return b.height>B-T&&", to: "return false&&b.height>B-T&&", test: "unit" },
  { name: "ナビ: 戻る操作（bfcache）で閉じない", file: "src/nav.js", from: "addEventListener('pageshow'", to: "addEventListener('pageshow-x'", test: "unit" },
  { name: "献立: 確認ダイアログ中に下端のバーを隠さない", file: "src/menu.js", from: "html.lock .dock{display:none}", to: "", test: "unit" },
  { name: "DESIGN.md の色を CSS とずらす", file: "DESIGN.md", from: 'dish-2: "#6e5100"', to: 'dish-2: "#6e5101"', test: "unit" },
  { name: "人数連動の丸めを変える", file: "src/render.js", from: "Math.round(b*serv/base*10)/10", to: "Math.round(b*serv/base)", test: "browser" },
  { name: "人数連動を止める", file: "src/render.js", from: "e.textContent=Math.round", to: "void Math.round", test: "browser" },
  { name: "ダークの背景を消す", file: "src/render.js", from: "--bg:#14110c;", to: "", test: "browser" },
  { name: "CSP のハッシュを外す", file: "src/worker.js", from: "hashes.join(\" \")", to: "\"'none'\"", test: "browser" },
  { name: "手順の文面を変える", file: "recipes/jerusalem-artichoke.json", from: "長ねぎも加えて焼く", to: "長ねぎも加えて炒める", test: "unit" },
  { name: "分量を変える", file: "recipes/pork-roast.json", from: "\"amount\": 8,", to: "\"amount\": 9,", test: "unit" },
  { name: "献立: hash の照合を外す", file: "src/menu.js", from: "if (it.hash !== textHash(text))", to: "if (false)", test: "unit" },
  { name: "献立: ちょうど 1 回の検査を外す", file: "src/menu.js", from: "if (n !== 1) errs.push", to: "if (false) errs.push", test: "unit" },
  { name: "献立: 作り方の順の検査を外す", file: "src/menu.js", from: "if (kind === \"step\" && (lastIdx", to: "if (false && (lastIdx", test: "unit" },
  { name: "献立: 在庫名の照合を外す", file: "src/menu.js", from: "if (!s || !names.has(s.name))", to: "if (!s)", test: "unit" },
  { name: "献立: 合算を料理ごとにする", file: "src/menu.js", from: "const name = ingredientKey(ing.name);", to: "const name = ingredientKey(ing.name) + d.recipe;", test: "unit" },
  { name: "献立: 済を保存しない", file: "src/menu-page.js", from: "localStorage.setItem(KEY,", to: "void(KEY,", test: "browser" },
  { name: "献立: タブを切り替えない", file: "src/menu-page.js", from: ".hidden=!on", to: ".hidden=false", test: "browser" },
  { name: "献立: 料理のリンクに人数を付けない（実画面）", file: "src/menu-page.js", from: "else u.searchParams.set('serv',serv)", to: "else void 0", test: "browser" },
  { name: "カード: ?serv= の人数を使わない（実画面）", file: "src/render.js", from: "setServ(Number.isInteger(q)&&q>=MIN&&q<=MAX?q:base)", to: "setServ(base)", test: "browser" },
  { name: "献立: 人数を連動させない", file: "src/menu-page.js", from: "e.textContent=Math.round(parseFloat(e.dataset.g)*serv/base*10)/10+e.dataset.u", to: "void 0", test: "browser" },
  { name: "献立: 開いた時に次の行まで送らない", file: "src/menu-page.js", from: "if(!el&&done.size&&next)next.scrollIntoView({block:'center'})", to: "void 0", test: "browser" },
  { name: "カード: 下端の戻るバーを出さない", file: "src/render.js", from: "${renderBackBar(home)}", to: "", test: "unit" },
  { name: "カード: 上端の切り替えを出さない", file: "src/render.js", from: "below: renderJump()", to: 'below: ""', test: "unit" },
  { name: "カード: 切り替えの行き先の id をずらす", file: "src/look.js", from: '{ id: "h-prep"', to: '{ id: "h-prepx"', test: "unit" },
  { name: "カード: 献立に入っていない料理も献立へ戻す", file: "src/look.js", from: 'label: "一覧へ戻る" }', to: 'label: "献立へ戻る" }', test: "unit" },
  { name: "カード: 戻るバーの下の余白を外す", file: "src/look.js", from: ".page:has(~.cbar){padding-bottom", to: ".page:has(~.cbarx){padding-bottom", test: "unit" },
  { name: "ナビ: ☰ を戻す", file: "src/nav.js", from: '<p class="ttl">${esc(title)}</p></div>${below}', to: '<p class="ttl">${esc(title)}</p><a class="ib" id="nav-open" href="/#menus">☰</a></div>${below}', test: "unit" },
  { name: "ナビ: ?from で戻るバーの文言を変えない", file: "src/nav.js", from: "a.dataset.home==='back'?known[from]+'へ戻る':known[from]", to: "a.textContent", test: "unit" },
  { name: "ナビ: ?from で戻るバーの行き先を変えない", file: "src/nav.js", from: "forEach(a=>{a.href='/'+from;", to: "forEach(a=>{", test: "unit" },
  { name: "ナビ: ?from の照合を外す", file: "src/nav.js", from: "if(!Object.hasOwn(known,from))return;", to: "", test: "unit" },
  { name: "ナビ: 戻る操作（bfcache）で lock を外さない", file: "src/nav.js", from: ".forEach(d=>d.close());document.documentElement.classList.remove('lock')", to: ".forEach(d=>d.close())", test: "unit" },
  { name: "見た目: 層を外す", file: "src/render.js", from: "${CARD_NAV_CSS}${LOOK_CSS}`;", to: "`;", test: "unit" },
  { name: "見た目: 縁を薄くする", file: "src/render.js", from: "--edge:#958775", to: "--edge:#b5a898", test: "unit" },
  { name: "見た目: 層で色を上書きする", file: "src/look.js", from: "html{font-size:106.25%}", to: ":root{--bg:#f6f2ec}html{font-size:106.25%}", test: "unit" },
  { name: "見た目: 補足の文字を小さくする", file: "src/look.js", from: ".exp{font-size:.875rem}", to: ".exp{font-size:.8rem}", test: "unit" },
  { name: "見た目: 人数の ± の当たりを 44px に戻す", file: "src/look.js", from: ".scale button{width:48px;height:48px;", to: ".scale button{width:44px;height:44px;", test: "unit" },
  { name: "Worker: 撤去したプレビューの経路を残す", file: "src/worker.js", from: 'const key = pathname.replace(/^\\/+/, "");', to: 'const key = pathname.replace(/^\\/+/, "").replace(/^preview\\/ui3\\/back\\/plus\\//, "");', test: "unit" },
  { name: "カード: 狭い画面で切り替えの余白を詰めない", file: "src/look.js", from: ".jump a{padding:2px 1px}", to: "", test: "unit" },
  { name: "カード: 材料のアイコンを献立のかごと違う形に戻す", file: "src/look.js", from: 'ing: \'<path d="M3 9h18l-2 11H5L3 9zM8 9l4-6 4 6"/>\'', to: 'ing: \'<path d="M5 8h14l-1.5 11h-11zM9 8V6a3 3 0 016 0v2"/>\'', test: "unit" },
  { name: "見た目: 調理モードのスイッチを 44px に戻す", file: "src/look.js", from: ".sw{min-height:48px}", to: "", test: "unit" },
  { name: "ナビ: ?from の献立の一覧を読まない（実画面）", file: "src/nav.js", from: "const known=JSON.parse(back.dataset.menus||'{}');", to: "const known={};", test: "browser" },
  { name: "カード: 飛び先の上の余白を外す（実画面の深いリンク）", file: "src/look.js", from: "html:has(.jump){scroll-padding-top:128px;", to: "html:has(.jump){scroll-padding-top:0;", test: "browser" },
  { name: "カード: 手順の行の飛び先に余白を二重に足す", file: "src/look.js", from: "html:has(.jump) ul.prep li,html:has(.jump) ol.steps li{scroll-margin-top:0}", to: "html:has(.jump) ul.prep li,html:has(.jump) ol.steps li{scroll-margin-top:128px}", test: "unit" },
  { name: "カード: 戻るバーを出さない（実画面）", file: "src/render.js", from: "${renderBackBar(home)}", to: "", test: "browser" },
  { name: "献立: 横向きの切り替えの帯を厚くする", file: "src/menu-page.js", from: ".views{padding-top:4px;padding-bottom:4px}", to: ".views{padding-top:8px;padding-bottom:8px}", test: "unit" },
  { name: "献立: 横向きで上端のバーを固定したままにする", file: "src/menu-page.js", from: ".appbar{position:static}", to: "", test: "unit" },
  { name: "献立: 切り替えの当たりを 44px にする", file: "src/menu-page.js", from: "min-height:52px;padding:2px;border:1.5px", to: "min-height:44px;padding:2px;border:1.5px", test: "unit" },
  { name: "献立: 選択中を伝えない", file: "src/menu-page.js", from: ' aria-current="page"', to: "", test: "unit" },
  { name: "献立: 料理の行の番号をずらす", file: "src/menu-page.js", from: "段取りの ${o.n} 番", to: "段取りの 1${o.n} 番", test: "unit" },
  { name: "献立: 説明文を段取りの前へ戻す", file: "src/menu-page.js", from: "#all>.lead{order:1;", to: "#all>.lead{", test: "unit" },
  { name: "献立: 在庫を 1 件 1 行に戻す", file: "src/menu-page.js", from: ".alert ul{display:flex;flex-wrap:wrap;gap:0 14px}", to: "", test: "unit" },
  { name: "献立: 低い画面で題を残す", file: "src/menu-page.js", from: "html.low #hd h1{position:absolute;", to: "html.low #hd h1{", test: "unit" },
  { name: "献立: 保存の鍵を変える（前の版のチェックが消える）", file: "src/menu-page.js", from: "'rc-menu:'", to: "'rc-menu2:'", test: "unit" },
  { name: "献立: 区分の長さを見ない", file: "src/menu.js", from: "[...c].length <= 3", to: "true", test: "unit" },
  { name: "アプリ: 料理の一覧を書き出さない", file: "src/menu-page.js", from: "\n${menuData}\n", to: "\n", test: "unit" },
  { name: "アプリ: 材料の表の略称の印を外す", file: "src/menu-page.js", from: '<span class="dn tag ', to: '<span class="dn ', test: "unit" },
  { name: "アプリ: 材料の表の id を変える", file: "src/menu-page.js", from: '<section id="panel-ings"', to: '<section id="p-ings"', test: "unit" },
  { name: "献立: 選んだ料理を見せない（実画面）", file: "src/menu-page.js", from: "views.forEach(x=>x.hidden=x.id!==v)", to: "void 0", test: "browser" },
  { name: "献立: 説明文を段取りの前へ戻す（実画面）", file: "src/menu-page.js", from: "#all>.lead{order:1;margin-top:24px}", to: "", test: "browser" },
  { name: "ファイル名と slug の照合を外す", file: "scripts/build.mjs", from: "f !== `${r.slug}.json`", to: "false", test: "unit" },
];
const MUTANTS = ONLY ? MUTANTS_ALL.filter((m) => m.test === ONLY) : MUTANTS_ALL;
// 0 件で「全変異を検出」と出さない（引数の誤り "--only unit" 等で恒真になるのを防ぐ・CE-04b ⑨）
if (MUTANTS.length === 0) {
  console.error(`変異が 0 件（引数 "${ONLY}" は unit / browser のどちらか）`);
  process.exit(2);
}

// 流さない種類も含めて、置換する箇所が今のソースにあるかを先に見る（Chrome の無い環境でも空振りに気づける）
const missing = MUTANTS_ALL.filter((m) => !readFileSync(join(ROOT, m.file), "utf8").includes(m.from));
if (missing.length) {
  console.error(missing.map((m) => `置換アンカーが無い（空振り）: ${m.name}`).join("\n"));
  process.exit(2);
}

// 変異は一時フォルダごとに独立なので同時に流す（ブラウザは 1 件で Chrome を 2 つ使うので 2 件まで）
const LIMIT = { unit: 6, browser: 2 };
const run = (args, cwd) => new Promise((ok) => {
  let out = "";
  const c = spawn(process.execPath, args, { cwd, timeout: 240000 });
  c.stdout.on("data", (d) => (out += d));
  c.stderr.on("data", (d) => (out += d));
  c.on("close", (status) => ok({ status, out }));
});
let survived = 0;
async function mutate(m) {
  const dir = mkdtempSync(join(tmpdir(), "rc-mut-"));
  try {
    for (const p of ["src", "scripts", "tests", "recipes", "menus", "package.json", "DESIGN.md", "wrangler.toml"]) {
      cpSync(join(ROOT, p), join(dir, p), { recursive: true, filter: (s) => !s.includes("screens") });
    }
    const f = join(dir, m.file);
    const before = readFileSync(f, "utf8");
    if (!before.includes(m.from)) throw new Error(`置換アンカーが無い（空振り）: ${m.from}`);
    writeFileSync(f, before.replace(m.from, m.to));
    await run(["scripts/build.mjs"], dir);
    const args = m.test === "browser" ? ["tests/browser.mjs"] : ["--test", "tests/unit.test.mjs"];
    const { out, ...r } = await run(args, dir);
    const fails = out.split("\n").filter((l) => /^FAIL |^not ok|✖/.test(l)).slice(0, 2);
    // 確認が FAIL した行があるときだけ検出と数える。異常終了（例外で途中終了）は欠陥を捕まえた証拠にならない
    const killed = r.status !== 0 && fails.length > 0;
    if (!killed) survived++;
    const why = !killed && r.status !== 0 ? `（FAIL の行なしで終了コード ${r.status}＝異常終了: ${out.split("\n").find((l) => /^ERROR /.test(l)) ?? ""}）` : "";
    console.log(`${killed ? "検出" : "生存"}  ${m.name}${why}${fails.length ? ` — ${fails.join(" / ").slice(0, 160)}` : ""}`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
for (const kind of ["unit", "browser"]) {
  const queue = MUTANTS.filter((m) => m.test === kind);
  await Promise.all(Array.from({ length: LIMIT[kind] }, async () => {
    while (queue.length) await mutate(queue.shift());
  }));
}
console.log(`${MUTANTS.length} 件`);
console.log(survived ? `生存 ${survived} 件` : "全変異を検出");
process.exit(survived ? 1 : 0);
