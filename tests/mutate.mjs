// 変異検証: テストが欠陥を実際に捕まえるかを確かめる。
// 原本は書き換えず、一時フォルダへ写してから壊し、テストが FAIL になることを見る。
// 使い方: node tests/mutate.mjs（ブラウザの変異は Chrome が要る）／node tests/mutate.mjs unit（単体テストの変異だけ）

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ONLY = process.argv[2];
const MUTANTS_ALL = [
  { name: "カード: 作り方を番号つきの一覧にしない", file: "src/render.js", from: '<ol class="steps" role="list">', to: '<div class="steps">', test: "unit" },
  { name: "カード: スクリプトなしで ± を隠さない", file: "src/render.js", from: "<noscript><style>.scale button{display:none}</style></noscript>", to: "", test: "unit" },
  { name: "献立: 画面より高い行を完了にできない", file: "src/menu.js", from: "return b.height>B-T&&", to: "return false&&b.height>B-T&&", test: "unit" },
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
  { name: "献立: 済を保存しない", file: "src/menu.js", from: "localStorage.setItem(KEY,", to: "void(KEY,", test: "browser" },
  { name: "献立: タブを切り替えない", file: "src/menu.js", from: ".hidden=!on", to: ".hidden=false", test: "browser" },
  { name: "献立: 料理のリンクに人数を付けない（実画面）", file: "src/menu.js", from: "else u.searchParams.set('serv',serv)", to: "else void 0", test: "browser" },
  { name: "カード: ?serv= の人数を使わない（実画面）", file: "src/render.js", from: "setServ(Number.isInteger(q)&&q>=MIN&&q<=MAX?q:base)", to: "setServ(base)", test: "browser" },
  { name: "献立: 人数を連動させない", file: "src/menu.js", from: "e.textContent=Math.round(b*serv/base*10)/10+e.dataset.u", to: "void 0", test: "browser" },
  { name: "献立: 次の行まで送らない", file: "src/menu.js", from: "next.scrollIntoView({block:'center'})", to: "void 0", test: "browser" },
  { name: "ナビ: パンくずの当たりの幅を外す", file: "src/nav.js", from: "justify-content:center;min-width:44px;min-height:44px", to: "min-height:44px", test: "unit" },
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
  { name: "献立: 横向きのバーの段の余白を戻す", file: "src/menu.js", from: ".segs{padding-top:2px;padding-bottom:2px}", to: ".segs{padding-top:4px;padding-bottom:4px}", test: "unit" },
  { name: "献立: 横向きのバーの段の余白の上書きを外す", file: "src/menu.js", from: "@media (max-height:500px) and (min-width:480px){.segs{padding-top:2px;padding-bottom:2px}}", to: "", test: "unit" },
  { name: "ファイル名と slug の照合を外す", file: "scripts/build.mjs", from: "f !== `${r.slug}.json`", to: "false", test: "unit" },
  { name: "サンプル: 本番の出力に混ぜる", file: "scripts/build.mjs", from: "const sample = menus.find", to: "writeFileSync(join(ROOT, \"src\", \"pages.generated.js\"), \"// preview/sidebar\\n\" + readFileSync(join(ROOT, \"src\", \"pages.generated.js\"), \"utf8\"));\n    const sample = menus.find", test: "unit" },
  { name: "サンプル: noindex を外す", file: "src/preview-worker.js", from: 'headers.set("x-robots-tag", "noindex, nofollow");', to: "", test: "unit" },
  { name: "サンプル: CSP を本番のハッシュのままにする", file: "src/preview-worker.js", from: "csp(SAMPLE_HASHES)", to: "csp([])", test: "unit" },
  { name: "サンプル: 選択中を伝えない", file: "src/sidebar.js", from: ' aria-current="page"', to: "", test: "unit" },
  { name: "サンプル: 料理の行の番号をずらす", file: "src/sidebar.js", from: "段取りの ${", to: "段取りの 1${", test: "unit" },
];
const MUTANTS = ONLY ? MUTANTS_ALL.filter((m) => m.test === ONLY) : MUTANTS_ALL;
// 0 件で「全変異を検出」と出さない（引数の誤り "--only unit" 等で恒真になるのを防ぐ・CE-04b ⑨）
if (MUTANTS.length === 0) {
  console.error(`変異が 0 件（引数 "${ONLY}" は unit / browser のどちらか）`);
  process.exit(2);
}

let survived = 0;
for (const m of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), "rc-mut-"));
  try {
    for (const p of ["src", "scripts", "tests", "recipes", "menus", "package.json", "DESIGN.md", "wrangler.toml", "wrangler.preview.toml"]) {
      cpSync(join(ROOT, p), join(dir, p), { recursive: true, filter: (s) => !s.includes("screens") });
    }
    const f = join(dir, m.file);
    const before = readFileSync(f, "utf8");
    if (!before.includes(m.from)) throw new Error(`置換アンカーが無い（空振り）: ${m.from}`);
    writeFileSync(f, before.replace(m.from, m.to));
    spawnSync(process.execPath, ["scripts/build.mjs", "--preview"], { cwd: dir });
    const args = m.test === "browser" ? ["tests/browser.mjs"] : ["--test", "tests/unit.test.mjs"];
    const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", timeout: 240000 });
    const out = `${r.stdout}${r.stderr}`;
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
console.log(survived ? `生存 ${survived} 件` : "全変異を検出");
process.exit(survived ? 1 : 0);
