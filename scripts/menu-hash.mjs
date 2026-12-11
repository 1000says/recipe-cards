// 献立の段取りの参照に書く hash を出す（docs/menu-pages.md §3）。
// 使い方: node scripts/menu-hash.mjs <recipe-slug> prep|step <番号>
//         node scripts/menu-hash.mjs <recipe-slug>   … その料理の全行を一覧で出す

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { textHash } from "../src/menu.js";

const [slug, kind, num] = process.argv.slice(2);
if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
  console.error("使い方: node scripts/menu-hash.mjs <recipe-slug> [prep|step <番号>]");
  process.exit(2);
}
const ROOT = join(fileURLToPath(new URL("..", import.meta.url)));
const r = JSON.parse(readFileSync(join(ROOT, "recipes", `${slug}.json`), "utf8"));
const lists = { prep: r.prep, step: r.steps };
if (kind) {
  const text = lists[kind]?.[Number(num) - 1];
  if (text === undefined) {
    console.error(`${slug} の ${kind} ${num} が無い`);
    process.exit(1);
  }
  console.log(textHash(text));
} else {
  for (const [k, list] of Object.entries(lists)) list.forEach((t, i) => console.log(`${k}\t${i + 1}\t${textHash(t)}\t${t}`));
}
