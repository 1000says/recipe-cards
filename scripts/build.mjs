// recipes/*.json を読み、検証してから Worker が読む src/pages.generated.js を作る。
// 献立（menus/*.json）も検証して献立ページを作る（docs/menu-pages.md）。
// `--preview` を付けると dist/ にカード単体の HTML も書き出す（ブラウザで直接開いて確認する用）。
// wrangler.toml の [build] から呼ばれるので、デプロイのたびに必ず作り直される。

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { menuTitle, renderMenu, validateMenu } from "../src/menu.js";
import { renderCard, renderIndex, validateRecipe } from "../src/render.js";
import { renderMenuSidebar } from "../src/sidebar.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RECIPES_DIR = join(ROOT, "recipes");
const MENUS_DIR = join(ROOT, "menus");
// サイドバー形式のサンプルにする献立（docs/menu-pages-v1.5-draft.md・評価待ち）。本番の生成物には入れない
export const SAMPLE_MENU = "2026-12-26-dinner";
// 略称の付け方の案（主な食材・3 字以内）。サンプルだけに当て、menus/ の値は変えない
const SAMPLE_LABELS = { "mushroom-garlic-pepper": "きのこ", "celery-paprika-kurozu": "セロリ", "nameko-enoki-soup": "なめこ" };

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

/**
 * 献立を読み込んで検証する（menus/ が無ければ空）。1 件でも不正ならエラーを投げる。
 * @param {object[]} recipes 検証済みのレシピ
 */
/** 今日の日付（JST・YYYY-MM-DD）。 */
export function todayJst(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
}

export function loadMenus(recipes, dir = MENUS_DIR, { today = todayJst(), warn = console.warn } = {}) {
  if (!existsSync(dir)) return [];
  const bySlug = Object.fromEntries(recipes.map((r) => [r.slug, r]));
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const menus = [];
  const problems = [];
  for (const f of files) {
    let m;
    try {
      m = JSON.parse(readFileSync(join(dir, f), "utf8"));
    } catch (e) {
      problems.push(`menus/${f}: JSON として読めない（${e.message}）`);
      continue;
    }
    let errs = validateMenu(m, bySlug);
    // 過去の献立は、レシピの文面を直した後でもビルドを止めない（hash の不一致だけ警告にする）。
    // 止めると、レシピ 1 行の直しで全カードのデプロイが止まるため。本文はいまのレシピを表示する。
    if (m && typeof m.date === "string" && m.date < today) {
      const stale = errs.filter((e) => e.includes("hash が本文と一致しない"));
      if (stale.length) warn(`menus/${f}: 過去の献立の参照がレシピと食い違う（${stale.length} 件・警告のみ）`);
      errs = errs.filter((e) => !e.includes("hash が本文と一致しない"));
    }
    if (m && typeof m.slug === "string" && f !== `${m.slug}.json`) errs.push(`ファイル名は ${m.slug}.json にする`);
    if (m && bySlug[m.slug]) errs.push(`slug ${m.slug} が料理の slug と重なる`);
    if (errs.length) problems.push(...errs.map((e) => `menus/${f}: ${e}`));
    else menus.push(m);
  }
  if (problems.length) throw new Error(`献立の検証に失敗:\n  ${problems.join("\n  ")}`);
  // 一覧の並び: 新しい日付が上（同じ日は朝・昼・夕の逆順）
  const mealOrder = { breakfast: 0, lunch: 1, dinner: 2 };
  menus.sort((a, b) => b.date.localeCompare(a.date) || mealOrder[b.meal] - mealOrder[a.meal]);
  return menus;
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
  const menus = loadMenus(recipes);
  const bySlug = Object.fromEntries(recipes.map((r) => [r.slug, r]));
  // 一覧と戻る先に使う献立の一覧（新しい順）。short は「12月11日の夕食」（曜日を除く）
  const nav = menus.map((m) => {
    const title = menuTitle(m);
    return {
      slug: m.slug,
      title,
      short: title.replace(/（.）/, ""),
      names: m.dishes.map((d) => bySlug[d.recipe].title).join("／"),
      dishes: m.dishes.map((d) => ({ recipe: d.recipe, title: bySlug[d.recipe].title })),
    };
  });
  const pages = {};
  // 料理カードの戻る先＝その料理を含む最新の献立（無ければ一覧）
  for (const r of recipes) pages[r.slug] = renderCard(r, { menus: nav, home: nav.find((m) => m.dishes.some((d) => d.recipe === r.slug)) ?? null });
  for (const m of menus) pages[m.slug] = renderMenu(m, bySlug);
  const index = renderIndex(recipes, nav);
  // 一覧もナビのスクリプトを持つので、CSP のハッシュに含める
  const hashes = scriptHashes([...Object.values(pages), index].join("\n"));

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
    // サンプルは本番と別の書き出しにする（src/pages.generated.js には入れない＝本番の Worker からは見えない）
    const sample = menus.find((m) => m.slug === SAMPLE_MENU);
    if (sample) {
      const html = renderMenuSidebar({ ...sample, dishes: sample.dishes.map((d) => ({ ...d, label: SAMPLE_LABELS[d.recipe] ?? d.label })) }, bySlug);
      mkdirSync(join(dist, "preview", "sidebar"), { recursive: true });
      writeFileSync(join(dist, "preview", "sidebar", `${sample.slug}.html`), html);
      writeFileSync(
        join(ROOT, "src", "preview.generated.js"),
        "// 自動生成（scripts/build.mjs --preview）。プレビュー専用の Worker（src/preview-worker.js）だけが読む。\n" +
          `export const SAMPLES = ${JSON.stringify({ [sample.slug]: html })};\nexport const SAMPLE_HASHES = ${JSON.stringify(scriptHashes(html))};\n`,
      );
    }
  }
  return { count: recipes.length, menus: menus.length, slugs: Object.keys(pages) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { count, menus, slugs } = build({ preview: process.argv.includes("--preview") });
    console.log(`build: 料理 ${count} 件・献立 ${menus} 件（${slugs.join(", ")}）`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
