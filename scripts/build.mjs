// recipes/*.json を読み、検証してから Worker が読む src/pages.generated.js を作る。
// `--preview` を付けると dist/ にカード単体の HTML も書き出す（ブラウザで直接開いて確認する用）。
// wrangler.toml の [build] から呼ばれるので、デプロイのたびに必ず作り直される。

import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCard, renderIndex, validateRecipe } from "../src/render.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RECIPES_DIR = join(ROOT, "recipes");

/** レシピを読み込んで検証する。1 件でも不正ならエラーを投げる。 */
export function loadRecipes(dir = RECIPES_DIR) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const recipes = [];
  const problems = [];
  const seen = new Set();
  for (const f of files) {
    let r;
    try {
      r = JSON.parse(readFileSync(join(dir, f), "utf8"));
    } catch (e) {
      problems.push(`${f}: JSON として読めない（${e.message}）`);
      continue;
    }
    const errs = validateRecipe(r);
    if (r && typeof r.slug === "string" && f !== `${r.slug}.json`) errs.push(`ファイル名は ${r.slug}.json にする`);
    if (r && seen.has(r.slug)) errs.push(`slug ${r.slug} が重複`);
    if (errs.length) problems.push(...errs.map((e) => `${f}: ${e}`));
    else {
      seen.add(r.slug);
      recipes.push(r);
    }
  }
  if (problems.length) throw new Error(`レシピの検証に失敗:\n  ${problems.join("\n  ")}`);
  if (recipes.length === 0) throw new Error("レシピが 1 件もない");
  // 一覧の並び: order（任意）→ ファイル名順
  recipes.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
  return recipes;
}

/** インラインの <script> 本文から CSP 用のハッシュを集める。 */
export function scriptHashes(html) {
  const hashes = new Set();
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    hashes.add(`'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
  }
  return [...hashes];
}

export function build({ preview = false } = {}) {
  const recipes = loadRecipes();
  const pages = {};
  for (const r of recipes) pages[r.slug] = renderCard(r);
  const index = renderIndex(recipes);
  const hashes = scriptHashes(Object.values(pages).join("\n"));

  const out =
    "// 自動生成（scripts/build.mjs）。手で編集しない。元データは recipes/*.json。\n" +
    `export const PAGES = ${JSON.stringify(pages)};\n` +
    `export const INDEX = ${JSON.stringify(index)};\n` +
    `export const SCRIPT_HASHES = ${JSON.stringify(hashes)};\n`;
  writeFileSync(join(ROOT, "src", "pages.generated.js"), out);

  if (preview) {
    const dist = join(ROOT, "dist");
    mkdirSync(dist, { recursive: true });
    for (const [slug, html] of Object.entries(pages)) writeFileSync(join(dist, `${slug}.html`), html);
    writeFileSync(join(dist, "index.html"), index);
  }
  return { count: recipes.length, slugs: Object.keys(pages) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { count, slugs } = build({ preview: process.argv.includes("--preview") });
    console.log(`build: ${count} 件（${slugs.join(", ")}）`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
