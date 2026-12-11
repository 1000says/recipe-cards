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
  { name: "カード: パンくずを出さない", file: "src/render.js", from: '${ui3?.noCrumbs ? "" : crumbs}', to: "", test: "unit" },
  { name: "ナビ: 中のリンクでドロワーを閉じない", file: "src/nav.js", from: "else if(e.target.closest('a'))dw.close()", to: "", test: "unit" },
  { name: "献立: 画面より高い行を完了にできない", file: "src/menu.js", from: "return b.height>B-T&&", to: "return false&&b.height>B-T&&", test: "unit" },
  { name: "ナビ: 戻る操作（bfcache）で閉じない", file: "src/nav.js", from: "addEventListener('pageshow'", to: "addEventListener('pageshow-x'", test: "unit" },
  { name: "ナビ: 開いても「閉じる」へフォーカスしない", file: "src/nav.js", from: "dw.querySelector('[data-close]').focus()", to: "void 0", test: "unit" },
  { name: "献立: ドロワー中に下端のバーを隠さない", file: "src/menu.js", from: "html.lock .dock{display:none}", to: "", test: "unit" },
  { name: "DESIGN.md の色を CSS とずらす", file: "DESIGN.md", from: 'dish-2: "#6e5100"', to: 'dish-2: "#6e5101"', test: "unit" },
  { name: "人数連動の丸めを変える", file: "src/render.js", from: "Math.round(b*serv/base*10)/10", to: "Math.round(b*serv/base)", test: "browser" },
  { name: "人数連動を止める", file: "src/render.js", from: "e.textContent=Math.round", to: "void Math.round", test: "browser" },
  { name: "ダークの背景を消す", file: "src/render.js", from: "--bg:#17140f;", to: "", test: "browser" },
  { name: "CSP のハッシュを外す", file: "src/worker.js", from: "SCRIPT_HASHES.join(\" \")", to: "\"'none'\"", test: "browser" },
  { name: "手順の文面を変える", file: "recipes/jerusalem-artichoke.json", from: "長ねぎも加えて焼く", to: "長ねぎも加えて炒める", test: "unit" },
  { name: "分量を変える", file: "recipes/pork-roast.json", from: "\"amount\": 8,", to: "\"amount\": 9,", test: "unit" },
  { name: "献立: hash の照合を外す", file: "src/menu.js", from: "if (it.hash !== textHash(text))", to: "if (false)", test: "unit" },
  { name: "献立: ちょうど 1 回の検査を外す", file: "src/menu.js", from: "if (n !== 1) errs.push", to: "if (false) errs.push", test: "unit" },
  { name: "献立: 作り方の順の検査を外す", file: "src/menu.js", from: "if (kind === \"step\" && (lastIdx", to: "if (false && (lastIdx", test: "unit" },
  { name: "献立: 在庫名の照合を外す", file: "src/menu.js", from: "if (!s || !names.has(s.name))", to: "if (!s)", test: "unit" },
  { name: "献立: 合算を料理ごとにする", file: "src/menu.js", from: "const name = ingredientKey(ing.name);", to: "const name = ingredientKey(ing.name) + d.recipe;", test: "unit" },
  { name: "献立: 済を保存しない", file: "src/menu.js", from: "localStorage.setItem(KEY,", to: "void(KEY,", test: "browser" },
  { name: "献立: タブを切り替えない", file: "src/menu.js", from: ".hidden=!on", to: ".hidden=false", test: "browser" },
  { name: "献立: 人数を連動させない", file: "src/menu.js", from: "e.textContent=Math.round(b*serv/base*10)/10+e.dataset.u", to: "void 0", test: "browser" },
  { name: "献立: 次の行まで送らない", file: "src/menu.js", from: "next.scrollIntoView({block:'center'})", to: "void 0", test: "browser" },
  { name: "ナビ: パンくずの当たりの幅を外す", file: "src/nav.js", from: "justify-content:center;min-width:44px;min-height:44px", to: "min-height:44px", test: "unit" },
  { name: "献立: 横向きのバーの段の余白を戻す", file: "src/menu.js", from: ".segs{order:2;flex:0 1 440px;padding:4px 8px}", to: ".segs{order:2;flex:0 1 440px;padding:6px 8px}", test: "unit" },
  { name: "ui3: プレビューのリンクを本番へ抜けさせる", file: "src/ui3.js", from: "return `href=\"${base}/${rest}\"`;", to: "return m;", test: "unit" },
  { name: "ui3: ?from の書き換えを本番のまま残す", file: "src/ui3.js", from: ".replaceAll(\"'/'+from\", `'${base}/'+from`)", to: "", test: "unit" },
  { name: "ui3: noindex を外す", file: "src/ui3.js", from: '<meta name="robots" content="noindex,nofollow"><style>', to: "<style>", test: "unit" },
  { name: "ui3: 下端の候補でメニューを献立のバーに置かない", file: "src/ui3.js", from: 'parts.dockStart = openBtn("btn quiet dmenu");', to: 'parts.dockStart = "";', test: "unit" },
  { name: "ui3: 切り替えのアイコンを外す", file: "src/ui3.js", from: '${jIcon("prep")}<span>下処理</span>', to: "下処理", test: "unit" },
  { name: "ui3: 表示中の文字を外す", file: "src/ui3.js", from: "const NOW = '<span class=\"now\">（表示中）</span>';", to: "const NOW = '';", test: "unit" },
  { name: "ui3: 献立のチェックの保存キーを本番と共有する", file: "src/ui3.js", from: `.replaceAll("KEY='rc-menu:'+slug", "KEY='rc-ui3-menu:'+slug")`, to: "", test: "unit" },
  { name: "ui3: 改善の縁を薄くする", file: "src/ui3.js", from: "--edge:#958775", to: "--edge:#b5a898", test: "unit" },
  { name: "ui3: プレビューのヘッダーに noindex を付けない", file: "src/worker.js", from: ', "x-robots-tag": "noindex, nofollow" }', to: " }", test: "unit" },
  { name: "ui3: 本番の行き先にプレビューを混ぜる", file: "scripts/build.mjs", from: "const previews = buildUi3({ recipes, menus, nav, bySlug, ctx });", to: "const previews = buildUi3({ recipes, menus, nav, bySlug, ctx }); Object.assign(pages, previews);", test: "unit" },
  { name: "ファイル名と slug の照合を外す", file: "scripts/build.mjs", from: "f !== `${r.slug}.json`", to: "false", test: "unit" },
];
const MUTANTS = ONLY ? MUTANTS_ALL.filter((m) => m.test === ONLY) : MUTANTS_ALL;

let survived = 0;
for (const m of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), "rc-mut-"));
  try {
    for (const p of ["src", "scripts", "tests", "recipes", "menus", "package.json", "DESIGN.md"]) {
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
    const killed = r.status !== 0;
    if (!killed) survived++;
    console.log(`${killed ? "検出" : "生存"}  ${m.name}${fails.length ? ` — ${fails.join(" / ").slice(0, 160)}` : ""}`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
console.log(survived ? `生存 ${survived} 件` : "全変異を検出");
process.exit(survived ? 1 : 0);
