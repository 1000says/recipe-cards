// webkit.swift を組み立てて起動し、命令を送る小さな口。描くページは本番の Worker の応答（ヘッダ込み）を書き出したもの。
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { loadMenus, loadRecipes } from "../../scripts/build.mjs";
import { aggregate, SEASONINGS } from "../../src/menu.js";
import { renderMenu } from "../../src/menu-page.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ORIGIN = "https://recipe-cards.invalid";
export const SLUG = "2026-12-26-dinner";
/** 最初の画面が最も窮屈になる献立（期限が近い在庫 5 件・長い説明文）。実物の献立を元に作る。本番の生成物には入れない。 */
export const TIGHT = "tight";
function tightHtml() {
  const recipes = Object.fromEntries(loadRecipes().map((r) => [r.slug, r]));
  const m = loadMenus(Object.values(recipes)).find((x) => x.slug === SLUG);
  const stock = aggregate(m, recipes).filter((r) => !SEASONINGS.has(r.name)).sort((a, b) => b.name.length - a.name.length).slice(0, 5).map((r) => ({ name: r.name, expires_on: "2026-12-20" }));
  return renderMenu({ ...m, stock, lead: m.lead.repeat(3) }, recipes);
}

/** 検査器を組み立てる（中身が同じなら前の物を使う）。 @returns {string} */
export function compile() {
  const src = join(HERE, "webkit.swift");
  const tmp = process.env.TMPDIR || tmpdir();
  const bin = join(tmp, `rc-webkit-${createHash("sha256").update(readFileSync(src)).digest("hex").slice(0, 12)}`);
  if (existsSync(bin)) return bin;
  const c = spawnSync("swiftc", ["-suppress-warnings", "-module-cache-path", join(tmp, "rc-webkit-mc"), src, "-o", `${bin}.${process.pid}`], { encoding: "utf8" });
  if (c.status !== 0) throw new Error(`swiftc: ${c.stderr}`);
  renameSync(`${bin}.${process.pid}`, bin);
  return bin;
}

/** @returns {Promise<{cmd:Function,ev:Function,close:Function}>} */
export async function start() {
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "rc-webkit-"));
  const worker = (await import("../../src/worker.js")).default;
  const { PAGES } = await import("../../src/pages.generated.js");
  mkdirSync(join(dir, "root"));
  for (const k of ["", ...Object.keys(PAGES)]) {
    const r = await worker.fetch(new Request(`${ORIGIN}/${k}`));
    writeFileSync(join(dir, "root", `${k || "index"}.html`), await r.text());
    if (k === SLUG) writeFileSync(join(dir, "root", "headers.json"), JSON.stringify(Object.fromEntries(r.headers)));
  }
  writeFileSync(join(dir, "root", `${TIGHT}.html`), tightHtml());
  const bin = compile();
  const p = spawn(bin, [join(dir, "root")], { stdio: ["pipe", "pipe", "ignore"] });
  const wait = [];
  createInterface({ input: p.stdout }).on("line", (l) => l.startsWith("@") && wait.shift()?.(JSON.parse(l.slice(1))));
  const cmd = (o) =>
    new Promise((ok, ng) => {
      const t = setTimeout(() => ng(new Error(`応答なし: ${JSON.stringify(o).slice(0, 120)}`)), 20000);
      wait.push((v) => (clearTimeout(t), ok(v)));
      p.stdin.write(`${JSON.stringify(o)}\n`);
    });
  const ev = async (src) => {
    const { v } = await cmd({ cmd: "eval", src: `(()=>{try{return JSON.stringify({v:(${src})})}catch(e){return JSON.stringify({e:String(e)})}})()` });
    const o = JSON.parse(v || '{"e":"空の応答"}');
    if (o.e) throw new Error(`${o.e} — ${src.slice(0, 160)}`);
    return o.v;
  };
  return { cmd, ev, close: () => p.stdin.end() };
}
