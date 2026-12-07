// node --test で実行する単体テスト（依存パッケージなし）。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build, loadRecipes } from "../scripts/build.mjs";
import { esc, renderCard, validateRecipe } from "../src/render.js";

const LEGACY_SLUGS = ["pork-roast", "jerusalem-artichoke", "komatsuna-peas-salad"];
const legacyDir = new URL("./legacy/", import.meta.url);

build();
const { PAGES, INDEX, SCRIPT_HASHES } = await import("../src/pages.generated.js");
const worker = (await import("../src/worker.js")).default;

/** 画面に出る文字（タグ・script・style を除く）と分量データを取り出す。 */
function visible(html) {
  const grams = [...html.matchAll(/data-g="([^"]+)" data-u="([^"]+)"/g)].map((m) => `${m[1]}${m[2]}`);
  const text = html
    .replace(/<wbr>/g, "")
    // 人数を変えたときだけ出る注記（レシピ本文ではない）は比較から外す
    .replace(/<div class="meta" id="note" hidden>[^<]*<\/div>/g, "")
    .replace(/<script>[\s\S]*?<\/script>/g, "")
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return { text, grams };
}

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const l = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test("既存の slug 3 件と一覧がすべて生成される", () => {
  for (const s of LEGACY_SLUGS) assert.ok(PAGES[s], `${s} が無い`);
  for (const s of LEGACY_SLUGS) assert.ok(INDEX.includes(`href="/${s}"`), `一覧に ${s} が無い`);
});

test("カードの文面と分量が応急版（移管元）と一致する", () => {
  for (const s of LEGACY_SLUGS) {
    const legacy = visible(readFileSync(new URL(`${s}.html`, legacyDir), "utf8"));
    const now = visible(PAGES[s]);
    assert.equal(now.text, legacy.text, `${s} の文面が違う`);
    assert.deepEqual(now.grams, legacy.grams, `${s} の分量が違う`);
  }
});

test("外部リソースを参照しない", () => {
  for (const html of [...Object.values(PAGES), INDEX]) {
    assert.doesNotMatch(html, /https?:\/\//);
    assert.doesNotMatch(html, /\bsrc=|@import|url\(|<link\b/);
  }
});

test("ダーク・ライト両方で文字のコントラストが AA を満たす", () => {
  const css = PAGES["pork-roast"];
  const light = Object.fromEntries([...css.match(/:root\{([^}]*)\}/)[1].matchAll(/--([\w-]+):(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
  const darkBlock = css.match(/prefers-color-scheme: dark\)\{:root\{([^}]*)\}/)[1];
  const dark = Object.fromEntries([...darkBlock.matchAll(/--([\w-]+):(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
  for (const [name, t] of [["light", light], ["dark", dark]]) {
    for (const bg of [t.bg, t.card]) {
      assert.ok(contrast(t.ink, bg) >= 4.5, `${name} ink`);
      assert.ok(contrast(t.sub, bg) >= 4.5, `${name} sub ${contrast(t.sub, bg).toFixed(2)}`);
      assert.ok(contrast(t["accent-ink"], bg) >= 4.5, `${name} accent-ink ${contrast(t["accent-ink"], bg).toFixed(2)}`);
    }
    // --accent は 64px の手順番号（大きな文字＝3:1）と飾りにだけ使う
    assert.ok(contrast(t.accent, t.bg) >= 3, `${name} accent ${contrast(t.accent, t.bg).toFixed(2)}`);
  }
});

test("CSP のハッシュがカードのスクリプトと一致する", () => {
  const body = PAGES["pork-roast"].match(/<script>([\s\S]*?)<\/script>/)[1];
  const h = `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
  assert.deepEqual(SCRIPT_HASHES, [h]);
});

test("Worker のルーティング", async () => {
  const get = (p, init) => worker.fetch(new Request(`https://recipe-cards.alook-gws.workers.dev${p}`, init));
  for (const p of ["/", ...LEGACY_SLUGS.map((s) => `/${s}`)]) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get("content-type"), /text\/html; charset=utf-8/);
    assert.match(res.headers.get("content-security-policy"), /default-src 'none'/);
  }
  assert.equal((await get("/pork-roast")).headers.get("content-security-policy").includes(SCRIPT_HASHES[0]), true);
  for (const p of ["/nope", "/__proto__", "/constructor", "/toString", "/pork-roast.html"]) {
    assert.equal((await get(p)).status, 404, p);
  }
  const red = await get("/pork-roast/");
  assert.equal(red.status, 301);
  assert.equal(red.headers.get("location"), "https://recipe-cards.alook-gws.workers.dev/pork-roast");
  assert.equal((await get("/nope/")).status, 404);
  assert.equal((await get("/", { method: "POST" })).status, 405);
  const head = await get("/pork-roast", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("不正なレシピは検証で落ちる", () => {
  const ok = JSON.parse(readFileSync(new URL("../recipes/pork-roast.json", import.meta.url), "utf8"));
  assert.deepEqual(validateRecipe(ok), []);
  const bad = [
    { ...ok, slug: "Pork Roast" },
    { ...ok, steps: [] },
    { ...ok, servings: 0 },
    { ...ok, ingredients: [{ name: "牛乳", amount: 200, unit: "ml" }] },
    { ...ok, ingredients: [{ name: "塩", amount: -1, unit: "g" }] },
    { ...ok, title: "" },
  ];
  for (const r of bad) assert.ok(validateRecipe(r).length > 0, JSON.stringify(r).slice(0, 60));
});

test("ファイル名と slug の不一致・重複はビルドで落ちる", () => {
  const dir = mkdtempSync(join(tmpdir(), "rc-"));
  const ok = JSON.parse(readFileSync(new URL("../recipes/pork-roast.json", import.meta.url), "utf8"));
  writeFileSync(join(dir, "other-name.json"), JSON.stringify(ok));
  assert.throws(() => loadRecipes(dir), /pork-roast\.json にする/);
});

test("見出しの文節区切り（助詞・括弧の前後では切らない）", async () => {
  const { phrase } = await import("../src/render.js");
  const h = phrase("小松菜とグリーンピース、トレビスのサラダ");
  assert.equal(h.replace(/<wbr>/g, ""), "小松菜とグリーンピース、トレビスのサラダ");
  assert.ok(h.includes("<wbr>"));
  assert.doesNotMatch(h, /<wbr>[とのを、]/);
  assert.doesNotMatch(h, /グリー<wbr>|ピー<wbr>ス/);
  assert.doesNotMatch(phrase("豚ロースのロースト（塩だけ）"), /（<wbr>|<wbr>）|豚<wbr>/);
  assert.doesNotMatch(phrase("焼き菊芋と長ねぎのマリネ風"), /マリ<wbr>|ネ<wbr>風/);
});

test("文面はエスケープされる", () => {
  assert.equal(esc(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  const ok = JSON.parse(readFileSync(new URL("../recipes/pork-roast.json", import.meta.url), "utf8"));
  const html = renderCard({ ...ok, title: "<script>alert(1)</script>" });
  assert.ok(!html.includes("<script>alert(1)"));
});
