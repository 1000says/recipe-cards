// 変異検証: テストが欠陥を実際に捕まえるかを確かめる。
// 原本は書き換えず、一時フォルダへ写してから壊し、テストが FAIL になることを見る。
// 使い方: node tests/mutate.mjs（ブラウザの変異は Chrome が要る）

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MUTANTS = [
  { name: "scroll-snap を外す", file: "src/render.js", from: "scroll-snap-type:x mandatory;", to: "", test: "browser" },
  { name: "人数連動の丸めを変える", file: "src/render.js", from: "Math.round(b*serv/base*10)/10", to: "Math.round(b*serv/base)", test: "browser" },
  { name: "人数連動を止める", file: "src/render.js", from: "e.textContent=Math.round", to: "void Math.round", test: "browser" },
  { name: "ダークの背景を消す", file: "src/render.js", from: "--bg:#17140f;", to: "", test: "browser" },
  { name: "CSP のハッシュを外す", file: "src/worker.js", from: "SCRIPT_HASHES.join(\" \")", to: "\"'none'\"", test: "browser" },
  { name: "手順の文面を変える", file: "recipes/jerusalem-artichoke.json", from: "長ねぎも加えて焼く", to: "長ねぎも加えて炒める", test: "unit" },
  { name: "分量を変える", file: "recipes/pork-roast.json", from: "\"amount\": 8,", to: "\"amount\": 9,", test: "unit" },
  { name: "ファイル名と slug の照合を外す", file: "scripts/build.mjs", from: "f !== `${r.slug}.json`", to: "false", test: "unit" },
];

let survived = 0;
for (const m of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), "rc-mut-"));
  try {
    for (const p of ["src", "scripts", "tests", "recipes", "package.json"]) {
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
