// webkit.swift を組み立てて起動し、命令を送る小さな口。描くページはプレビュー用 Worker の応答（ヘッダ込み）を書き出したもの。
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ORIGIN = "https://recipe-cards-preview.invalid";
export const SLUG = "2026-12-26-dinner";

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
  const worker = (await import("../../src/preview-worker.js")).default;
  const { PAGES } = await import("../../src/pages.generated.js");
  mkdirSync(join(dir, "root"));
  for (const k of ["", ...Object.keys(PAGES)]) {
    const r = await worker.fetch(new Request(`${ORIGIN}/${k}`));
    writeFileSync(join(dir, "root", `${k || "index"}.html`), await r.text());
    if (k === SLUG) writeFileSync(join(dir, "root", "headers.json"), JSON.stringify(Object.fromEntries(r.headers)));
  }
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
