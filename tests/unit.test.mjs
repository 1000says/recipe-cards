// node --test で実行する単体テスト（依存パッケージなし）。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build, loadRecipes } from "../scripts/build.mjs";
import { aggregate, course, expiryLabel, ingredientKey, menuTitle, textHash, validateMenu } from "../src/menu.js";
import { esc, renderCard, validateRecipe } from "../src/render.js";

const LEGACY_SLUGS = ["pork-roast", "jerusalem-artichoke", "komatsuna-peas-salad"];
// 公開済みの料理カード（Todoist のコメントにリンク済み＝消さない・変えない）
const PUBLISHED = [...LEGACY_SLUGS, "morocco-ingen-goma-ae", "pork-apple-rosemary", "horse-tartare", "trevis-coppa-salad", "aji-carpaccio", "zucchini-frittata"];
const MENU = "2026-12-11-dinner";
// menus/ にある献立の全件。献立チャットの登録で 2 件目以降が足されても、試験が件数を前提にしないように使う。
const ALL_MENUS = readdirSync(new URL("../menus/", import.meta.url)).filter((f) => f.endsWith(".json")).sort()
  .map((f) => JSON.parse(readFileSync(new URL(`../menus/${f}`, import.meta.url), "utf8")));
const MENU_SLUGS = new Set(ALL_MENUS.map((x) => x.slug));
// その料理を含む最新の献立（日付が新しい順・同じ日は夕・昼・朝の順＝docs の仕様）。無ければ null
const MEAL_ORDER = { breakfast: 0, lunch: 1, dinner: 2 };
const latestWith = (slug) => ALL_MENUS.filter((x) => x.dishes.some((d) => d.recipe === slug))
  .sort((a, b) => b.date.localeCompare(a.date) || MEAL_ORDER[b.meal] - MEAL_ORDER[a.meal])[0] ?? null;
// 「12月11日の夕食」（曜日を除く）。MENU だけのときは手書きの値と照合し、写しの誤りも捕まえる
const shortOf = (mm) => (mm.slug === MENU ? "12月11日の夕食" : menuTitle(mm).replace(/（.）/, ""));
const legacyDir = new URL("./legacy/", import.meta.url);

build();
const recipesBySlug = Object.fromEntries(loadRecipes().map((r) => [r.slug, r]));
const readMenu = () => JSON.parse(readFileSync(new URL(`../menus/${MENU}.json`, import.meta.url), "utf8"));
const { PAGES, INDEX, SCRIPT_HASHES } = await import("../src/pages.generated.js");
const worker = (await import("../src/worker.js")).default;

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

// レシピの本文（題・説明・札・材料・下処理・作り方・ポイント・出典）を順に取り出す。
// 料理カードはスライド式から縦 1 ページへ組み替えたので、画面の操作の文字（「左右にスワイプ」「前へ／次へ」等）は比べず、
// 本文と分量が移管元から 1 字も変わっていないことを確かめる（docs/menu-pages.md §2.4）。
const plain = (h) => h.replace(/<wbr>/g, "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
const all = (h, re) => [...h.matchAll(re)].map((m) => plain(m[1]));
function recipeContent(html, legacy) {
  const prepUl = legacy ? html.match(/<h2>下処理<\/h2><ul>([\s\S]*?)<\/ul>/)[1] : html.match(/<ul class="prep">([\s\S]*?)<\/ul>/)[1];
  return {
    title: plain(html.match(/<h1>([\s\S]*?)<\/h1>/)[1]),
    lead: plain(html.match(legacy ? /<h1>[\s\S]*?<\/h1><div class="meta">([\s\S]*?)<\/div>/ : /<h1>[\s\S]*?<\/h1><p class="meta">([\s\S]*?)<\/p>/)[1]),
    badges: all(html, legacy ? /<span class="badge">([\s\S]*?)<\/span>/g : /<li class="badge">([\s\S]*?)<\/li>/g),
    rows: all(html, /<tr>([\s\S]*?)<\/tr>/g),
    prep: all(prepUl, /<li(?: id="prep-\d+")?>([\s\S]*?)<\/li>/g),
    steps: all(html, legacy ? /class="steptext">([\s\S]*?)<\/div>/g : /class="steptext">([\s\S]*?)<\/span>/g),
    point: plain(html.match(legacy ? /class="point">([\s\S]*?)<\/div>/ : /<p class="point">([\s\S]*?)<\/p>/)[1]),
    source: plain(html.match(/出典: ([^<]*)</)[1]),
    grams: [...html.matchAll(/data-g="([^"]+)" data-u="([^"]+)"/g)].map((m) => `${m[1]}${m[2]}`),
  };
}

test("カードの本文と分量が応急版（移管元）と一致する", () => {
  for (const s of LEGACY_SLUGS) {
    const legacy = recipeContent(readFileSync(new URL(`${s}.html`, legacyDir), "utf8"), true);
    const now = recipeContent(PAGES[s], false);
    assert.ok(legacy.steps.length >= 3 && legacy.rows.length >= 3 && legacy.prep.length >= 1, `${s} の移管元から本文を取り出せていない`);
    assert.deepEqual(now, legacy, `${s} の本文か分量が違う`);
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

test("CSP のハッシュがカード・献立・共通ナビのスクリプトと一致する", () => {
  const hashes = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
  // カード 1 本・献立 1 本・共通ナビ 1 本（全ページで同じ）＝ハッシュはちょうど 3 つ。一覧のナビも含む
  const all = new Set([...hashes(PAGES["pork-roast"]), ...hashes(PAGES[MENU]), ...hashes(INDEX)]);
  assert.equal(all.size, 3);
  assert.deepEqual([...SCRIPT_HASHES].sort(), [...all].sort());
  for (const html of [...Object.values(PAGES), INDEX]) for (const h of hashes(html)) assert.ok(SCRIPT_HASHES.includes(h));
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

// ---- 献立ページ（docs/menu-pages.md） -----------------------------------------

test("公開済みの料理カード 9 件と献立ページが生成され、一覧に載る", () => {
  for (const s of [...PUBLISHED, MENU]) {
    assert.ok(PAGES[s], `${s} が無い`);
    assert.ok(INDEX.includes(`href="/${s}"`), `一覧に ${s} が無い`);
  }
  // 一覧では献立が料理より上
  assert.ok(INDEX.indexOf(`href="/${MENU}"`) < INDEX.indexOf('href="/pork-roast"'));
  assert.ok(INDEX.replace(/<wbr>/g, "").includes("12月11日（金）の夕食"));
});

test("今日の献立は 4 品で、段取りに全料理の全行がちょうど 1 回ずつ出る", () => {
  const m = readMenu();
  assert.deepEqual(validateMenu(m, recipesBySlug), []);
  assert.deepEqual(m.dishes.map((d) => d.recipe), ["pork-apple-rosemary", "aji-carpaccio", "zucchini-frittata", "trevis-coppa-salad"]);
  const html = PAGES[MENU];
  const rows = [...html.matchAll(/<li class="row" data-i="([^"]+)" id="r\d+"/g)].map((x) => x[1]);
  const expected = m.dishes.flatMap((d) => {
    const r = recipesBySlug[d.recipe];
    return [...r.prep.map((_, i) => `${d.recipe}:prep:${i + 1}`), ...r.steps.map((_, i) => `${d.recipe}:step:${i + 1}`)];
  });
  assert.equal(rows.length, 27);
  assert.deepEqual([...rows].sort(), [...expected].sort());
  // 段取りの各行の本文は、料理カードと同じ文（献立は本文を持たない）
  for (const d of m.dishes) {
    const r = recipesBySlug[d.recipe];
    for (const t of [...r.prep, ...r.steps]) assert.ok(new RegExp(`<p class="txt" id="t\\d+">${esc(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</p>`).test(html), t.slice(0, 20));
  }
  assert.match(html, /data-dishes="pork-apple-rosemary aji-carpaccio zucchini-frittata trevis-coppa-salad"/);
  assert.match(html, /data-date="2026-12-11" data-meal="dinner"/);
});

test("材料の合算と在庫の期限の印", () => {
  const m = readMenu();
  const agg = Object.fromEntries(aggregate(m, recipesBySlug).map((r) => [r.name, r]));
  assert.equal(agg["エシャロット"].amount, 80);
  assert.deepEqual(agg["エシャロット"].uses.map((u) => u.amount), [30, 20, 30]);
  assert.equal(agg["オリーブオイル"].amount, 57);
  assert.equal(agg["塩"].amount, 9);
  assert.equal(agg["レモン汁"].amount, 22);
  assert.equal(agg["真あじフィレ"].amount, 280);
  assert.equal(ingredientKey("豚ロース肉（1.5cm厚・2枚）"), "豚ロース肉");
  assert.deepEqual(expiryLabel("2026-12-11", "2026-12-11"), { text: "期限 今日", soon: true });
  assert.deepEqual(expiryLabel("2026-12-11", "2026-12-14"), { text: "期限 あと3日", soon: false });
  assert.deepEqual(expiryLabel("2026-12-11", "2026-12-10"), { text: "期限切れ（1日前）", soon: true });
  assert.equal(expiryLabel("2026-12-11", undefined), null);
  const html = PAGES[MENU];
  assert.match(html, /期限が近い在庫を使います<span class="nb">（2人分）<\/span><\/span><\/h2><ul role="list"><li><b>真あじフィレ<\/b> 280g・今日<\/li>/);
  assert.match(html, /html\.low #hd h1\{position:absolute;/, "Safari のバーが出た低い画面では、上端のバーと同じ題を画面から外す");
  // 材料と在庫の表: 期限の印がある材料が先頭・調味料と油は畳む
  const ings = html.match(/<section id="panel-ings"[\s\S]*?<\/section>/)[0];
  assert.match(ings, /<table><tr><td>真あじフィレ<span class="exp"><svg[^>]*>.*?<\/svg>期限 今日<\/span>/);
  const folded = ings.slice(ings.indexOf('<summary class="sub">'));
  for (const n of ["塩", "黒こしょう", "オリーブオイル", "レモン汁"]) assert.ok(folded.includes(`<td>${n}<`), n);
  assert.ok(!folded.includes("<td>エシャロット<"));
  assert.match(ings, /2人分で全量を使う/);
  // 期限の記録が無い材料には印を付けない（印はアジの 1 つだけ）
  assert.equal((ings.match(/class="exp"/g) || []).length, 1);
  assert.equal(menuTitle(m), "12月11日（金）の夕食");
});

test("献立の検証は壊れた参照・欠落・重複・順の入れ替え・在庫名の不一致を落とす", () => {
  const ok = readMenu();
  const clone = () => JSON.parse(JSON.stringify(ok));
  const cases = {
    "hash の不一致（レシピを直した）": (m) => { m.timeline[0].items[0].hash = "00000000"; },
    "行の欠落": (m) => { m.timeline[2].items.pop(); },
    "行の重複": (m) => { m.timeline[2].items.push({ ...m.timeline[2].items[0] }); },
    "作り方の順の入れ替え": (m) => { const it = m.timeline[1].items; [it[0], it[1]] = [it[1], it[0]]; },
    "在庫名が材料に無い": (m) => { m.stock[0].name = "アジ"; },
    "期限が日付でない": (m) => { m.stock[0].expires_on = "今日"; },
    "slug と日付の不一致": (m) => { m.slug = "2026-12-12-dinner"; },
    "食事の値が不正": (m) => { m.meal = "supper"; },
    "料理が recipes に無い": (m) => { m.dishes[0].recipe = "nope"; },
    "段の順が逆": (m) => { [m.timeline[0], m.timeline[1]] = [m.timeline[1], m.timeline[0]]; },
    "prep と step を両方持つ": (m) => { m.timeline[0].items[0].step = 1; },
    "存在しない番号": (m) => { m.timeline[0].items[0].prep = 99; },
    "料理が 5 品": (m) => { m.dishes.push({ recipe: "pork-roast", label: "肉" }); },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const m = clone();
    mutate(m);
    assert.ok(validateMenu(m, recipesBySlug).length > 0, name);
  }
  // 下処理どうしの順は自由（独立した作業）
  const m = clone();
  const items = m.timeline[0].items;
  const i1 = items.findIndex((x) => x.dish === "trevis-coppa-salad" && x.prep === 1);
  const i2 = items.findIndex((x) => x.dish === "trevis-coppa-salad" && x.prep === 2);
  [items[i1], items[i2]] = [items[i2], items[i1]];
  assert.deepEqual(validateMenu(m, recipesBySlug), []);
  assert.equal(textHash("a"), "ca978112");
});

test("献立と料理の slug が重なるとビルドで落ちる・ファイル名の不一致も落ちる", async () => {
  const { loadMenus } = await import("../scripts/build.mjs");
  const recipes = loadRecipes();
  const dir = mkdtempSync(join(tmpdir(), "rc-menu-"));
  writeFileSync(join(dir, "other.json"), JSON.stringify(readMenu()));
  assert.throws(() => loadMenus(recipes, dir), /2026-12-11-dinner\.json にする/);
  assert.deepEqual(loadMenus(recipes, join(dir, "none")), []);
});

test("献立ページの札の色はライト・ダークで AA（4.5:1）を満たす", () => {
  const html = PAGES[MENU];
  const blocks = [...html.matchAll(/:root\{([^}]*)\}/g)].map((m) => Object.fromEntries([...m[1].matchAll(/--([\w-]+):(#[0-9a-f]{6})/g)].map((x) => [x[1], x[2]])));
  // [0]=テーマ ライト・[1]=テーマ ダーク・[2]=献立 ライト・[3]=献立 ダーク
  const [tl, td, ml, md] = blocks;
  for (const [name, t, mm] of [["light", tl, ml], ["dark", td, md]]) {
    for (const k of ["d0", "d1", "d2", "d3", "soon"]) {
      for (const bg of [t.bg, t.card, mm.done]) assert.ok(contrast(mm[k], bg) >= 4.5, `${name} ${k} on ${bg} ${contrast(mm[k], bg).toFixed(2)}`);
    }
    for (const fg of [t.ink, t.sub]) assert.ok(contrast(fg, mm.done) >= 4.5, `${name} 済の行の文字 ${contrast(fg, mm.done).toFixed(2)}`);
  }
});

test("献立ページのルーティング（200・CSP に献立のハッシュ）", async () => {
  const res = await worker.fetch(new Request(`https://recipe-cards.alook-gws.workers.dev/${MENU}`));
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy");
  for (const h of SCRIPT_HASHES) assert.ok(csp.includes(h));
  assert.equal((await worker.fetch(new Request(`https://recipe-cards.alook-gws.workers.dev/${MENU}/`))).status, 301);
});

test("過去の献立は hash の不一致を警告にとどめ、今日以降の献立はビルドを止める", async () => {
  const { loadMenus } = await import("../scripts/build.mjs");
  const recipes = loadRecipes();
  const dir = mkdtempSync(join(tmpdir(), "rc-menu-"));
  const m = readMenu();
  m.timeline[0].items[0].hash = "00000000";
  writeFileSync(join(dir, `${MENU}.json`), JSON.stringify(m));
  const warns = [];
  assert.equal(loadMenus(recipes, dir, { today: "2026-12-12", warn: (w) => warns.push(w) }).length, 1);
  assert.equal(warns.length, 1);
  assert.throws(() => loadMenus(recipes, dir, { today: "2026-12-11", warn: () => {} }), /hash が本文と一致しない/);
  // 過去でも hash 以外の誤り（行の欠落）は止める
  m.timeline[0].items[0].hash = readMenu().timeline[0].items[0].hash;
  m.timeline[2].items.pop();
  writeFileSync(join(dir, `${MENU}.json`), JSON.stringify(m));
  assert.throws(() => loadMenus(recipes, dir, { today: "2026-12-12", warn: () => {} }), /ちょうど 1 回/);
});

test("今日の献立の仕上げは豚を最後に盛る（焼きたてを出す）", () => {
  const fin = readMenu().timeline.find((p) => p.phase === "仕上げ").items;
  const last = fin[fin.length - 1];
  assert.equal(last.dish, "pork-apple-rosemary");
  assert.equal(last.step, 6);
});

// ---- 標準（docs/menu-pages.md §9）: 面ごとのコントラスト ------------------------
const vars = (html) => [...html.matchAll(/:root\{([^}]*)\}/g)].map((m) => Object.fromEntries([...m[1].matchAll(/--([\w-]+):(#[0-9a-f]{6})/g)].map((x) => [x[1], x[2]])));

test("標準: 料理の略称・次の行・選んだタブ・操作部品・フォーカスが両テーマの面で基準を満たす", () => {
  const html = PAGES[MENU];
  const [tl, td, ml, md] = vars(html);
  // CSS が実際にその面を使っているか（値だけ合っていて別の面に置かれる、を防ぐ）
  assert.match(html, /\.row\.next\{[^}]*background:var\(--next\)/);
  assert.match(html, /\.tabs button\[aria-selected="true"\]\{background:var\(--accent-ink\);color:var\(--card\)/);
  assert.match(html, /\.chk input\{[^}]*accent-color:var\(--accent-ink\)/, "チェックは端末の標準の部品（色だけ合わせる）");
  assert.match(html, /\.btn\.solid\{background:var\(--accent-ink\);color:var\(--card\)\}/);
  assert.match(html, /<div class="dock" id="dock">[^]*?<button type="button" class="btn solid" id="go-next">/, "「次の行へ」は下端の全幅バーの塗りのボタン");
  assert.match(html, /outline:3px solid var\(--focus\)/);
  for (const [name, t, mm] of [["light", tl, ml], ["dark", td, md]]) {
    for (const k of ["d0", "d1", "d2", "d3"]) {
      for (const bg of [t.card, mm.next, mm.done, t.bg]) assert.ok(contrast(mm[k], bg) >= 4.5, `${name} 料理の略称 ${k} on ${bg} ${contrast(mm[k], bg).toFixed(2)}`);
    }
    for (const fg of [t.ink, t.sub]) assert.ok(contrast(fg, mm.next) >= 4.5, `${name} 次の行の文字 ${contrast(fg, mm.next).toFixed(2)}`);
    assert.ok(contrast(t.card, t["accent-ink"]) >= 4.5, `${name} 塗りのボタン・選んだタブ・次の行へ の文字`);
    assert.ok(contrast(t.sub, mm.done) >= 4.5, `${name} タブの溝の上の文字`);
    for (const bg of [t.bg, t.card, mm.next]) {
      assert.ok(contrast(t.focus, bg) >= 3, `${name} フォーカスの輪（3:1）on ${bg}`);
      assert.ok(contrast(t["accent-ink"], bg) >= 3, `${name} 次の行の枠・チェックの塗り（3:1）on ${bg}`);
      assert.ok(contrast(t.ctl, bg) >= 3, `${name} 控えめなボタンの縁（3:1）on ${bg}`);
    }
    assert.ok(contrast(mm.soon, t.card) >= 4.5, `${name} 期限の注意`);
  }
});

test("標準: ランドマーク・見出し・一覧の意味・スクリプトなしでも読める", () => {
  const html = PAGES[MENU];
  for (const re of [/<header class="appbar">/, /<main id="menu" /, /<nav class="views" id="views" aria-label="献立の表示">/, /<h1 id="h-menu" tabindex="-1">/, /<noscript><style>\[data-view\]\[hidden\],#panel-ings\[hidden\]\{display:block!important\}\.tabs,\.dock,#reset,\.scale button\{display:none!important\}/]) assert.match(html, re);
  assert.equal((html.match(/<main\b/g) ?? []).length, 1);
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  const body = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  // 見出しは h1（献立）→ h2（段・材料の合計・料理名）→ h3（料理の中の節）。段を飛ばさない
  let level = 1;
  for (const [, h] of body.matchAll(/<h([1-6])\b/g)) { assert.ok(Number(h) <= level + 1, `h${level} の次が h${h}`); level = Number(h); }
  assert.doesNotMatch(body.slice(0, body.indexOf('class="dv"')), /<h3\b/, "全体の表示は h2 まで");
  assert.equal((html.match(/aria-live=/g) ?? []).length, 2, "読み上げの通知は人数と進み（#live）の 2 か所だけ");
  // list-style:none の一覧は Safari の VoiceOver で一覧として読まれないため role="list" を付ける
  assert.match(html, /<ol class="tl" role="list"/);
  assert.match(html, /<nav class="views"[^>]*><ul role="list">/);
  assert.match(INDEX, /<ul role="list">/);
  // チェックの名前に加えて、手順の本文を説明として読ませる。次の行は aria-current で伝える
  const rows = [...html.matchAll(/<input type="checkbox" aria-label="[^"]+" aria-describedby="([\w-]+)">/g)];
  assert.equal(rows.length, 27 * 2, "段取りの行と、料理の表示の行");
  for (const [, id] of rows) assert.ok(html.includes(`<p class="txt" id="${id}">`), id);
  assert.match(html, /r\.setAttribute\('aria-current','step'\)/);
  assert.match(html, /role="progressbar" id="pm" aria-label="手順の進み"[^>]*aria-valuetext="完了 0 \/ 27"/);
  // 料理カードも共通部品（フォーカスの輪・ステッパー・動きを減らす）を持ち、作り方の画面に見出しがある
  for (const s of ["pork-roast", MENU]) {
    assert.match(PAGES[s], /outline:3px solid var\(--focus\)/);
    assert.match(PAGES[s], /prefers-reduced-motion: reduce\)\{\*,\*::before,\*::after\{transition:none!important/);
  }
  // 料理カードは縦 1 ページ: main 1 つ・h1 1 つ → h2（材料・下処理・作り方・ポイント）。作り方は番号つきの一覧
  for (const s of PUBLISHED) {
    const h = PAGES[s];
    assert.equal((h.match(/<main\b/g) ?? []).length, 1, s);
    assert.equal((h.match(/<h1\b/g) ?? []).length, 1, s);
    assert.deepEqual([...h.matchAll(/<h2 id="h-[a-z]+">([^<（]*)/g)].map((x) => x[1]), ["材料", "下処理", "作り方", "ポイント"], s);
    assert.match(h, /<ol class="steps" role="list">/, s);
    assert.doesNotMatch(h, /scroll-snap|class="slide"|id="prev"|id="next"/, `${s} にスライド式の名残がある`);
    assert.match(h, /<noscript><style>\.scale button\{display:none\}<\/style><\/noscript>/, `${s} スクリプトなしで効かない ± を出さない`);
    assert.match(h, /<div class="tool" id="wake-tool" hidden>/, `${s} 調理モード（対応端末だけ出す）`);
  }
  assert.match(INDEX, /outline:3px solid var\(--focus\)/);
});

test("標準: 強制カラーで状態が消えない・フォーカスが固定部品に隠れない", () => {
  const html = PAGES[MENU];
  const fc = html.match(/@media \(forced-colors: active\)\{\.tabs[^@]*/)?.[0] ?? "";
  assert.match(fc, /\.tabs button\[aria-selected="true"\]\{outline:3px solid CanvasText/, "選んだタブは背景だけでなく枠でも示す");
  assert.match(fc, /\.thin i\{background:CanvasText;forced-color-adjust:none\}/, "進みの線が消えない");
  assert.match(fc, /\.row\.next\{outline:2px solid CanvasText\}/);
  // 上端のバーと下端の「次の行へ」の下にフォーカスが隠れないよう、スクロールの余白を取る（WCAG 2.4.11）
  assert.match(html, /html\{scroll-padding-top:calc\(var\(--top\) \+ 8px\);scroll-padding-bottom:calc\(88px \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.match(html, /forced-colors: active\)\{\.views a\[aria-current\]\{outline:3px solid CanvasText/, "選んだ表示も枠で示す");
  assert.match(INDEX, /html\{scroll-padding-top:72px\}/);
});

// ---- ナビゲーション（docs/menu-pages.md §2・v1.4.0＝UI 第3弾の候補 E） ----------------------------
// 隠れるメニュー（☰・ドロワー）は置かない。戻るは上端の左端。料理カードは上端の 2 段目に節へ飛ぶ切り替え、下端に全幅の戻るバー
const barOf = (h) => h.match(/<header class="appbar"><div class="bar">([\s\S]*?)<\/div>/)?.[1];

test("ナビ: どのページも上端のバーは左端の戻る（一覧は無し）と題だけで、隠れるメニューもドロワーも無い", () => {
  for (const [name, html] of [...Object.entries(PAGES), ["index", INDEX]]) {
    const bar = barOf(html);
    assert.ok(bar, `${name} にアプリバーが無い`);
    if (name === "index") assert.match(bar, /^<p class="ttl">レシピカード<\/p>$/, "一覧のバーは題だけ");
    else assert.match(bar, /^<a class="ib back" id="nav-back" href="\/[^"]*" aria-label="[^"]+へ戻る"[^>]*><svg[\s\S]*?<\/svg><span>[^<]+<\/span><\/a><p class="ttl">[^<]+<\/p>$/, `${name} のバーが「戻る・題」でない`);
    assert.doesNotMatch(html, /id="nav-open"|<dialog class="drawer|id="drawer"|aria-labelledby="dw-h"|href="\/#menus"|\.dw\b|dialog\.drawer|preview\/ui3|ui3/, `${name} に ☰・ドロワー・プレビューの名残がある`);
  }
  // 現在地は、献立ページは表示の切り替え（aria-current）、料理カードは上端の題で示す。パンくずはどのページにも置かない
  assert.doesNotMatch(PAGES[MENU] + INDEX, /crumbs/);
  for (const s of PUBLISHED) assert.doesNotMatch(PAGES[s], /class="crumbs"|class="backto"/, `${s} にパンくずか末尾の戻るがある`);
});

test("ナビ: 料理カードの上端の切り替えは材料・下処理・作り方・ポイントの 4 つで、行き先の見出しが実在し、アイコンと文字が対", () => {
  for (const s of PUBLISHED) {
    const h = PAGES[s];
    const head = h.match(/<header class="appbar">[\s\S]*?<\/header>/)[0];
    const jump = head.match(/<\/div><nav class="jump" aria-label="この料理の中">([\s\S]*?)<\/nav><\/header>$/)?.[1];
    assert.ok(jump, `${s} の切り替えがバーの 2 段目に無い`);
    const links = [...jump.matchAll(/<a href="#([\w-]+)"><svg class="ico"[^>]*aria-hidden="true">[\s\S]*?<\/svg><span>([^<]+)<\/span><\/a>/g)].map((x) => [x[1], x[2]]);
    assert.deepEqual(links, [["h-ing", "材料"], ["h-prep", "下処理"], ["h-steps", "作り方"], ["h-point", "ポイント"]], s);
    for (const [id] of links) assert.equal((h.match(new RegExp(`<h2 id="${id}"`, "g")) ?? []).length, 1, `${s} の行き先 #${id}`);
  }
  // 切り替えの当たりは 48px・4 列。上端に固定した帯に見出しが隠れないよう、飛んだ先の余白を取る（横向きは固定を外す）
  const h = PAGES["pork-roast"];
  assert.match(h, /\.jump\{display:grid;grid-template-columns:repeat\(4,1fr\)/);
  assert.match(h, /\.jump a\{[^}]*min-height:48px/);
  assert.match(h, /html:has\(\.jump\)\{scroll-padding-top:128px;scroll-padding-bottom:calc\(80px \+ env\(safe-area-inset-bottom\)\)\}/);
  // 手順の行（#step-n・#prep-n）は html の余白だけで止める（行の scroll-margin を足すと 256px の位置に止まる・@uiux-reviewer 再確認 minor 3）
  assert.equal((h.match(/html:has\(\.jump\) ul\.prep li,html:has\(\.jump\) ol\.steps li\{scroll-margin-top:0\}/g) ?? []).length, 2, "縦と横向きの両方で 0");
  assert.doesNotMatch(h, /html:has\(\.jump\) ol\.steps li\{scroll-margin-top:[1-9]/);
  assert.match(h, /@media \(max-height:500px\)\{\.appbar:has\(\.jump\)\{position:static\}/);
  // 幅 320px でも「ポイント」（約 15.9px × 4 字）が省略されないよう、360px 未満では余白だけを詰める（文字は .9375rem のまま・算出・実画面テストで確かめる）
  assert.match(h, /@media \(max-width:359\.98px\)\{\.jump\{gap:2px;[^}]*\}\.jump a\{padding:2px 1px\}\}/);
  // 同じ「材料」は献立のタブと料理カードの切り替えで同じアイコン（かご）にする（@uiux-reviewer U9-3）
  const basket = '<path d="M3 9h18l-2 11H5L3 9zM8 9l4-6 4 6"/>';
  assert.ok(PAGES[readMenu().slug].includes(basket), "献立のタブにかごのアイコン");
  assert.match(h, new RegExp(`<a href="#h-ing"><svg class="ico"[^>]*>${basket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</svg>`), "料理カードの「材料」も同じかご");
  // 調理モードのスイッチも当たり 48px（DESIGN.md の target-min）
  assert.match(h, /\.sw\{min-height:48px\}/);
});

test("ナビ: 料理カードの下端の戻るバーは、その料理を含む最新の献立へ（無ければ一覧へ）・本文の下に余白・ダイアログ中は隠す", () => {
  const m = readMenu();
  const back = (s) => PAGES[s].match(/<a class="ib back" id="nav-back" href="([^"]+)" aria-label="([^"]+)"/).slice(1);
  for (const d of m.dishes) {
    const home = latestWith(d.recipe);
    assert.deepEqual(back(d.recipe), [`/${home.slug}`, `${shortOf(home)}へ戻る`], d.recipe);
    assert.match(PAGES[d.recipe], new RegExp(`</main><p class="sr" id="live" aria-live="polite"></p><div class="cbar" id="cbar"><a class="cb solid home" href="/${home.slug}" data-home="back">${shortOf(home)}へ戻る</a></div>`), `${d.recipe} の戻るバー（main の後ろ＝本文の下の余白の対象）`);
  }
  assert.deepEqual(back("pork-roast"), ["/", "一覧へ戻る"]);
  assert.match(PAGES["pork-roast"], /<div class="cbar" id="cbar"><a class="cb solid home" href="\/">一覧へ戻る<\/a><\/div>/, "献立に入っていない料理は一覧へ戻る（?from で書き換えない）");
  for (const s of PUBLISHED) assert.equal((PAGES[s].match(/id="cbar"/g) ?? []).length, 1, s);
  assert.doesNotMatch(PAGES[MENU], /id="cbar"/, "献立ページは下端の帯を 2 段にしない");
  const h = PAGES["pork-roast"];
  assert.match(h, /\.cb\{[^}]*min-height:52px/, "戻るバーの当たりは 52px");
  assert.match(h, /\.page:has\(~\.cbar\)\{padding-bottom:calc\(104px \+ env\(safe-area-inset-bottom\)\)\}/, "本文の最後が戻るバーに隠れない");
  assert.match(h, /html\.lock \.cbar\{display:none\}/);
  // 献立ページの料理へのリンクは ?from= で戻る先を渡す
  for (const d of m.dishes) assert.ok(PAGES[MENU].includes(`href="/${d.recipe}?from=${MENU}"`), d.recipe);
  // data-menus はその料理を含む献立の全件（新しい順）。MENU だけのときは従来の文字列そのもの
  const ajiMenus = ALL_MENUS.filter((x) => x.dishes.some((d) => d.recipe === "aji-carpaccio"))
    .sort((a, b) => b.date.localeCompare(a.date) || MEAL_ORDER[b.meal] - MEAL_ORDER[a.meal]);
  assert.ok(PAGES["aji-carpaccio"].includes(`data-menus="{${ajiMenus.map((x) => `&quot;${x.slug}&quot;:&quot;${shortOf(x)}&quot;`).join(",")}}"`), "aji-carpaccio の data-menus");
  return worker.fetch(new Request(`https://recipe-cards.alook-gws.workers.dev/aji-carpaccio?from=${MENU}`)).then((r) => assert.equal(r.status, 200));
});

// 共通スクリプトを、最小の偽の DOM の上で実際に動かす（文字列の照合だけでは機能の死を検出できないため）
function runNav(html, search) {
  const src = html.match(/<script>([^<]*nav-back[^<]*)<\/script>/)[1];
  const span = { textContent: "" };
  const backEl = html.match(/<a class="ib back" id="nav-back" href="([^"]+)" aria-label="([^"]+)"(?: data-menus="([^"]*)")?/);
  const unq = (s) => s.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  const back = { href: backEl[1], label: backEl[2], dataset: { menus: backEl[3] ? unq(backEl[3]) : undefined }, querySelector: () => span, setAttribute(k, v) { if (k === "aria-label") this.label = v; } };
  const homes = [...html.matchAll(/<a[^>]*href="([^"]+)" data-home="(\w+)">([^<]*)<\/a>/g)].map((x) => ({ href: x[1], dataset: { home: x[2] }, textContent: x[3] }));
  const listeners = {};
  const docEl = { classList: { removed: [], remove(c) { this.removed.push(c); } } };
  const document = {
    documentElement: docEl,
    getElementById: (id) => (id === "nav-back" ? back : null),
    querySelectorAll: (sel) => (sel === "[data-home]" ? homes : sel === "dialog[open]" ? [{ close() { listeners.closed = (listeners.closed ?? 0) + 1; } }] : []),
    addEventListener() {},
  };
  new Function("document", "location", "navigator", "addEventListener", "sessionStorage", src)(document, { search }, {}, (t, f) => { listeners[t] = f; }, {});
  return { back, span, homes, listeners, docEl };
}

test("ナビ: ?from=<献立> で、上端の戻ると下端の戻るバーの行き先と文言が変わる（照合に通らない値は使わない）", () => {
  // 料理が 2 つの献立に入っている場面を作る（献立はいま 1 件なので、data-menus に架空の 2 件目を足す）。
  // 照合に通る ?from なら、上端の戻ると下端の戻るバーの両方を、既定（最新の献立）から ?from の献立へ書き換える
  const OTHER = "2026-12-04-dinner";
  const home = latestWith("aji-carpaccio");  // ?from が使えないときの戻る先（MENU だけなら MENU）
  const two = PAGES["aji-carpaccio"].replace(/data-menus="\{[^"]*\}"/, `data-menus="{&quot;${MENU}&quot;:&quot;12月11日の夕食&quot;,&quot;${OTHER}&quot;:&quot;12月4日の夕食&quot;}"`);
  assert.notEqual(two, PAGES["aji-carpaccio"], "data-menus の形が変わった（テストの前提）");
  const ok = runNav(two, `?from=${OTHER}`);
  assert.equal(ok.back.href, `/${OTHER}`);
  assert.equal(ok.span.textContent, "12月4日の夕食");
  assert.equal(ok.back.label, "12月4日の夕食へ戻る");
  assert.deepEqual(ok.homes.map((a) => [a.href, a.textContent]), [[`/${OTHER}`, "12月4日の夕食へ戻る"]], "戻るバーも同じ献立へ");
  const same = runNav(PAGES["aji-carpaccio"], `?from=${MENU}`);
  assert.deepEqual(same.homes.map((a) => [a.href, a.textContent]), [[`/${MENU}`, "12月11日の夕食へ戻る"]]);
  if (home.slug !== MENU) {  // 新しい献立が足されたとき: ?from が無ければ最新の献立へ
    const dflt = runNav(PAGES["aji-carpaccio"], "");
    assert.deepEqual(dflt.homes.map((a) => [a.href, a.textContent]), [[`/${home.slug}`, `${shortOf(home)}へ戻る`]]);
  }
  // 形が違う・この料理を含まない献立・ドメインの外は書き換えない
  for (const q of ["?from=//evil.example", "?from=2026-12-12-dinner", "?from=javascript:alert(1)"]) {
    const ng = runNav(PAGES["aji-carpaccio"], q);
    assert.equal(ng.back.href, `/${home.slug}`, q);
    assert.deepEqual(ng.homes.map((a) => a.textContent), [`${shortOf(home)}へ戻る`], q);
    assert.equal(ng.span.textContent, "", q);
  }
  // 献立に入っていない料理は ?from があっても一覧へ戻る（data-menus が空）
  const none = runNav(PAGES["pork-roast"], `?from=${MENU}`);
  assert.equal(none.back.href, "/");
  assert.equal(none.homes.length, 0);
  // bfcache から戻ったとき、開いたままのダイアログ（献立の確認）と lock を外す（ドロワーを外しても残す処理）
  const p = runNav(PAGES[MENU], "");
  assert.equal(typeof p.listeners.pageshow, "function", "pageshow の処理が無い");
  p.listeners.pageshow();
  assert.equal(p.listeners.closed, 1);
  assert.deepEqual(p.docEl.classList.removed, ["lock"]);
});

test("ナビ: 献立の確認はモーダルのダイアログで、開いている間は裏の操作（下端のバー）を止める", () => {
  assert.match(PAGES[MENU], /html\.lock \.dock\{display:none\}/);
  assert.match(PAGES[MENU], /html\.lock\{overflow:hidden\}/, "開いている間は背景をスクロールさせない");
  // 「最初から」は時間制限つきの 2 回押しをやめ、確認ダイアログにする
  assert.match(PAGES[MENU], /<dialog class="confirm" id="confirm" aria-labelledby="cf-h" aria-describedby="cf-d">/);
  assert.match(PAGES[MENU], /doc\.classList\.add\('lock'\);cf\.returnValue='';cf\.showModal\(\)/);
  assert.doesNotMatch(PAGES[MENU], /setTimeout\(disarm/);
});

// ---- DESIGN.md（google-labs-code/design.md の形式）と CSS の一致 ------------------------
test("DESIGN.md の色の値が CSS の変数と一致する（CSS が正本）", () => {
  const md = readFileSync(new URL("../DESIGN.md", import.meta.url), "utf8");
  const fm = md.match(/^---\n([\s\S]*?)\n---\n/)[1];
  const colors = Object.fromEntries([...fm.match(/\ncolors:\n((?:  [\w-]+: "#[0-9a-f]{6}"\n)+)/)[1].matchAll(/  ([\w-]+): "(#[0-9a-f]{6})"/g)].map((m) => [m[1], m[2]]));
  const [tl, td, ml, md2] = vars(PAGES[MENU]);
  // CSS の名前 → DESIGN.md の名前（料理の札 d0〜d3 は dish-0〜dish-3）
  const name = (k) => k.replace(/^d(\d)$/, "dish-$1");
  const want = {};
  for (const [t, suffix] of [[{ ...tl, ...ml }, ""], [{ ...td, ...md2 }, "-dark"]]) for (const [k, v] of Object.entries(t)) want[`${name(k)}${suffix}`] = v;
  assert.ok(Object.keys(want).length >= 30, `CSS の色の数が少なすぎる（${Object.keys(want).length}）`);
  assert.deepEqual(colors, want);
});

test("段取りの行から料理の表示のその手順へ飛べ、カードへは人数を引き継ぐ", () => {
  const html = PAGES[MENU];
  const m = readMenu();
  // 行を開くと「◯◯の手順をまとめて見る」→ 同じページの #d-<料理>-step-n
  const links = [...html.matchAll(/<a class="tocard" href="#(d-[a-z-]+-(?:prep|step)-\d+)">/g)];
  assert.equal(links.length, 27);
  for (const [, id] of links) assert.equal((html.match(new RegExp(`<li class="row"[^>]* id="${id}"`, "g")) ?? []).length, 1, id);
  // 料理の表示からカードへは人数を渡せる（data-rs＝料理の元の人数。違うときだけ ?serv= を付ける）
  for (const d of m.dishes) assert.ok(html.includes(`href="/${d.recipe}?from=${MENU}" data-rs="${recipesBySlug[d.recipe].servings}"`), d.recipe);
  assert.match(html, /querySelectorAll\('a\[data-rs\]'\)\.forEach\(a=>\{const u=new URL\(a\.href\);if\(serv===Number\(a\.dataset\.rs\)\)u\.searchParams\.delete\('serv'\);else u\.searchParams\.set\('serv',serv\)/);
  // 料理カードは ?serv= を範囲で照合してから人数の初期値にする
  assert.match(PAGES["aji-carpaccio"], /Number\.isInteger\(q\)&&q>=MIN&&q<=MAX\?q:base/);
  // 下端のバー: 「いまの手順へ」（見えていなければ送るだけ）／「完了して次へ」（見えていれば完了）と「元に戻す」
  assert.match(html, /!next\?'すべて完了':!m\?next\.querySelector\('\.no'\)\.textContent\+' 番 '\+next\.dataset\.l\+'へ':ok\?'完了して次へ':'いまの手順へ'/);
  assert.match(html, /return b\.height>B-T&&\(b\.top>=T-1&&b\.top<=B-48\|\|b\.top<T&&b\.bottom>B\)/, "材料を開いて画面より高くなった行も完了にできる");
  assert.match(html, /if\(!inView\(m\)\)\{toNext\(\);m\.querySelector\('input'\)\.focus\(\{preventScroll:true\}\);return\}/, "見えていない手順を完了にしない");
  assert.match(html, /<button type="button" class="btn quiet" id="undo" hidden><svg[^>]*>.*?<\/svg><span>元に戻す<\/span><\/button>/);
  assert.match(html, /const id=undoId;done\.delete\(id\)/);
  assert.doesNotMatch(html, /済の印|すべて済|済にする/, "文言は「完了」「チェックを外す」にそろえる");
  // 調理モードはページをまたいで保つ
  assert.match(PAGES["aji-carpaccio"], /sessionStorage\.getItem\('rc-wake'\)==='1'/);
  // 一覧の呼び名は「一覧」にそろえ、スライド式の名残（全 n 画面）を出さない
  assert.doesNotMatch(INDEX, /画面・/);
  assert.doesNotMatch(INDEX + PAGES[MENU], /トップ（一覧）/);
});


test("当たりと横向きの切り替えの高さ（実画面テストの失敗 2026-12-12 の再発防止）", () => {
  const html = PAGES[MENU];
  // 切り替えの当たりは狭い画面 52px・横向き 48px・サイドバー 56px。節へ飛ぶ 4 つも 52px
  assert.match(html, /\.views a\{display:flex;[^}]*min-height:52px/);
  assert.match(html, /\.views a\{display:grid;[^}]*min-height:56px/);
  assert.match(html, /\.secs a\{[^}]*min-height:52px/);
  // 横向き（高さ 500px 以下）は上端のバーの固定を外し、固定の帯を切り替え 1 段（64px 以下）にする
  const low = html.match(/@media \(max-height:500px\)\{:root\{--ab:0px;--top:60px\}([^@]*)/)[1];
  assert.match(low, /\.appbar\{position:static\}/);
  const pad = [...low.matchAll(/\.views\{padding-top:(\d+)px;padding-bottom:(\d+)px\}/g)].flatMap((x) => [Number(x[1]), Number(x[2])]);
  const h = Number(low.match(/\.views a\{min-height:(\d+)px\}/)[1]);
  assert.ok(h >= 48 && pad.length === 2 && h + pad[0] + pad[1] + 1 <= 64, `切り替えの帯 ${h}＋${pad}`);
});

test("最初の画面: 1 列の画面では、長さの決まらない説明文を段取りの後ろに置く（ISS: 段取りの 1 行目が下端のバーに隠れた）", () => {
  for (const slug of MENU_SLUGS) {
    const css = PAGES[slug].match(/<style>([\s\S]*?)<\/style>/)[1];
    assert.match(css, /@media not all and \(min-width:1200px\) and \(min-height:501px\)\{#all\{display:flex;flex-direction:column\}[^@]*#all>\.lead\{order:1;/, slug);
    assert.match(css, /\.alert ul\{display:flex;flex-wrap:wrap;/, "在庫は 1 件 1 行にせず流し込む");
  }
});

test("アプリ（献立チャット）が読む印: 料理の一覧・略称・材料の表がそろう（menu_today.py と同じ読み方）", () => {
  for (const m of ALL_MENUS) {
    const html = PAGES[m.slug];
    const uls = [...html.matchAll(/<ul class="dishes" hidden>([\s\S]*?)<\/ul>/g)];
    assert.equal(uls.length, 1, m.slug);
    const got = [...uls[0][1].matchAll(/<a href="\/([^"]+)"><span class="tag">([^<]+)<\/span><span class="t">([^<]+)<\/span><span class="c">([^<]+)<\/span><\/a>/g)].map((x) => x.slice(1, 5));
    assert.deepEqual(got, m.dishes.map((d) => [d.recipe, d.label, esc(recipesBySlug[d.recipe].title), recipesBySlug[d.recipe].kicker.split(" ・ ")[0]]), m.slug);
    const ings = html.match(/<section id="panel-ings"[\s\S]*?<\/section>/)[0];
    const rows = [...ings.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((x) => x[1]);
    assert.equal(rows.length, aggregate(m, recipesBySlug).length, m.slug);
    const labels = new Set(m.dishes.map((d) => d.label));
    for (const r of rows) {
      const tags = [...r.matchAll(/<span class="dn tag d\d">([^<]+)<\/span>/g)].map((x) => x[1]);
      assert.ok(tags.length >= 1 && tags.every((t) => labels.has(t)), r.slice(0, 80));
      assert.match(r, /<td class="g"><span data-g="[\d.]+" data-u="[^"]+">/);
    }
    // 最初の p.lead は献立の説明（アプリは最初の 1 つを読む）
    assert.equal(html.match(/<p class="lead">([^<]*)<\/p>/)[1], esc(m.lead));
  }
});

// ---- 見た目（UI 第3弾で採用した「見やすさの改善」・src/look.js・docs/menu-pages.md §9） -------------------
// 描画後の文字の大きさ・コントラスト・当たりの実測は、実画面テスト（tests/browser.mjs）と scripts/ui-measure.mjs が行う。
const { LOOK_CSS, CARD_NAV_CSS, JUMPS } = await import("../src/look.js");
const { SB_CSS } = await import("../src/menu-page.js");

test("見た目: 色の変数は THEME_CSS と MENU_CSS だけが持ち、後ろの層で上書きしない（色の検査が実際の値を読むように）", () => {
  assert.doesNotMatch(LOOK_CSS + CARD_NAV_CSS, /:root|--[\w-]+:#/, "層に色の変数がある");
  assert.doesNotMatch(SB_CSS, /#[0-9a-f]{3,8}\b|rgba?\(/i, "配置の層は色の変数だけを使う");
  for (const [name, html] of [...Object.entries(PAGES), ["index", INDEX]]) {
    const n = (html.match(/:root\{/g) ?? []).length;
    assert.equal(n, MENU_SLUGS.has(name) ? 7 : 2, `${name} の :root の数（ライトとダーク × THEME［＋MENU］＋献立は寸法の 3 つ）`);
    // 層はページの CSS の最後にある
    const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
    if (MENU_SLUGS.has(name)) assert.ok(css.includes(LOOK_CSS.trim() + SB_CSS), `${name} は見た目の層の直後に配置（サイドバー）の層`);
    else assert.ok(css.trimEnd().endsWith(LOOK_CSS.trim()), `${name} の CSS の最後が見た目の層でない`);
    assert.equal(css.includes(CARD_NAV_CSS.trim()), !MENU_SLUGS.has(name) && name !== "index", `${name} の切り替えと戻るバーの CSS（料理カードだけ）`);
  }
});

test("見た目: 文字・縁・部品の色は面ごとに文字 4.5:1・縁 3:1 以上（ライト・ダーク）", () => {
  const [tl, td, ml, md] = vars(PAGES[MENU]);
  assert.equal(tl.bg, "#ffffff", "ライトの背景は白（面の重なりを減らす）");
  for (const [name, t] of [["light", { ...tl, ...ml }], ["dark", { ...td, ...md }]]) {
    for (const s of ["bg", "card", "done", "next"]) {
      for (const f of ["ink", "sub", "accent-ink", "soon", "d0", "d1", "d2", "d3"]) assert.ok(contrast(t[f], t[s]) >= 4.5, `${name} ${f} on ${s} ${contrast(t[f], t[s]).toFixed(2)}`);
      assert.ok(contrast(t.edge, t[s]) >= 3, `${name} edge on ${s} ${contrast(t.edge, t[s]).toFixed(2)}`);
    }
    assert.ok(contrast(t.card, t["accent-ink"]) >= 4.5, `${name} 塗りのボタン・戻るバーの文字`);
  }
  // 縁は実際に --edge で引く（値だけ合っていて使われない、を防ぐ）
  assert.match(LOOK_CSS, /\.row,ul\[role=list\]>li>a,\.point,\.tabs,\.tools,\.alert\{border-color:var\(--edge\)\}/);
  assert.match(LOOK_CSS, /\.appbar\{border-bottom-color:var\(--edge\)\}\.dock,\.cbar\{border-top-color:var\(--edge\)\}/, "固定の帯の縁も 3:1 の色に");
  assert.match(THEME_CSS_OF(PAGES["pork-roast"]), /--raise:none/, "影は使わない");
});
const THEME_CSS_OF = (h) => h.match(/:root\{[^}]*\}/)[0];

test("見た目: 補足の文字は約 15px 以上（端末の既定 16px のとき）・当たりは 48px（下端のバーは 52px）", () => {
  assert.match(LOOK_CSS, /^\nhtml\{font-size:106\.25%\}/);
  // 補足の文字の最小は .875rem（16px × 106.25% × .875 ≈ 14.9px）。それより小さい指定を置かない
  for (const [, v] of (LOOK_CSS + CARD_NAV_CSS).matchAll(/font-size:([\d.]+)rem/g)) assert.ok(Number(v) >= 0.875, `font-size:${v}rem`);
  for (const sel of [".src", ".uses", ".tabs .n", ".ph", ".foot", ".snote", ".dock .dc", ".svnote"]) assert.ok(LOOK_CSS.includes(sel), `${sel} の小さい文字を上げていない`);
  assert.match(LOOK_CSS, /\.btn,\.tocard\{min-height:48px\}/);
  assert.match(LOOK_CSS, /\.scale button\{width:48px;height:48px;font-size:1\.375rem\}/);
  assert.match(LOOK_CSS, /\.tabs button\{min-height:48px;font-size:1rem\}/);
  assert.match(LOOK_CSS, /\.chk input\{width:28px;height:28px\}/);
  assert.doesNotMatch(LOOK_CSS, /\.cb[,{]/, "見た目の層は戻るバーの当たり（52px）を下げない");
  assert.deepEqual(JUMPS.map((j) => j.id), ["h-ing", "h-prep", "h-steps", "h-point"]);
});

test("Worker: 撤去したプレビュー（/preview/ui3）は 404 で、本番の応答に noindex を付けない", async () => {
  for (const p of ["/preview/ui3", "/preview/ui3/back/plus", `/preview/ui3/back/plus/${MENU}`, "/preview/ui3/back/plus/pork-roast"]) {
    assert.equal((await worker.fetch(new Request(`https://x${p}`))).status, 404, p);
  }
  const prod = await worker.fetch(new Request(`https://x/${MENU}`));
  assert.equal(prod.status, 200);
  assert.equal(prod.headers.get("x-robots-tag"), null);
  const mod = await import("../src/pages.generated.js");
  assert.equal(mod.PREVIEWS, undefined, "生成物にプレビューが残っている");
});

// ---- 献立ページのサイドバー（docs/menu-pages.md 9 章） ------------------------------------
test("サイドバー: 評価用のサンプルの経路と名残が本番に無い", async () => {
  const gen = readFileSync(new URL("../src/pages.generated.js", import.meta.url), "utf8");
  assert.doesNotMatch(gen, /rc-sb-menu:|preview\/sidebar|noindex/);
  for (const p of ["/preview/sidebar", "/preview/sidebar/2026-12-26-dinner"]) assert.equal((await worker.fetch(new Request(`https://x${p}`))).status, 404);
});

test("サイドバー: 切り替えは全体＋全料理のリンクで、選択中は 1 つ・行き先が実在し・全名を持つ", () => {
  for (const m of ALL_MENUS) {
    const html = PAGES[m.slug];
    const nav = html.match(/<nav class="views"[\s\S]*?<\/nav>/)[0];
    assert.match(nav, /aria-label="献立の表示"/);
    assert.equal((nav.match(/<a /g) ?? []).length, m.dishes.length + 1);
    assert.equal((nav.match(/aria-current="page"/g) ?? []).length, 1);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((x) => x[1]);
    assert.equal(new Set(ids).size, ids.length, "id の重複");
    for (const h of [...html.matchAll(/href="#([^"]+)"/g)].map((x) => x[1])) assert.ok(ids.includes(h), `行き先が無い: #${h}`);
    for (const d of m.dishes) assert.ok(nav.includes(`data-t="${esc(recipesBySlug[d.recipe].title)}"`), d.recipe);
    const kinds = [...nav.matchAll(/<span class="vc">([^<]*)</g)].map((x) => x[1]);
    assert.ok(kinds.every((k) => k && [...k].length <= 3), `${m.slug}: ${kinds}`);
    // 略称は料理ごとに違う（アプリが略称で料理を引く）
    assert.equal(new Set(m.dishes.map((d) => d.label)).size, m.dishes.length, m.slug);
  }
});

test("サイドバー: 料理の表示の行は、段取りの行と 1 対 1 で同じ番号を持つ", () => {
  for (const m of ALL_MENUS) {
    const html = PAGES[m.slug];
    const total = m.dishes.reduce((n, d) => n + recipesBySlug[d.recipe].prep.length + recipesBySlug[d.recipe].steps.length, 0);
    const count = {};
    for (const [, i] of html.matchAll(/<li class="row"[^>]*data-i="([^"]+)"/g)) count[i] = (count[i] ?? 0) + 1;
    assert.equal(Object.keys(count).length, total);
    assert.ok(Object.values(count).every((n) => n === 2), JSON.stringify(count));
    // 段取り n 番の行と、料理の表示の「段取りの n 番」が同じ手順を指す
    for (const [, key, n] of html.matchAll(/<li class="row" data-i="([^"]+)" id="r(\d+)"/g)) {
      const [slug, kind, k] = key.split(":");
      const own = html.split(`id="d-${slug}-${kind}-${k}"`)[1].split("</li>")[0];
      assert.ok(own.includes(`段取りの ${n} 番<`), `${key} → ${n}`);
    }
  }
});

test("サイドバー: 完了の保存先は前の版と同じ鍵・同じ形（配備の後もチェックが残る）", () => {
  const html = PAGES[MENU];
  assert.match(html, /const KEY='rc-menu:'\+root\.dataset\.slug/);
  assert.match(html, /localStorage\.setItem\(KEY,JSON\.stringify\(\[\.\.\.done\]\)\)/);
  assert.match(html, /<li class="row" data-i="[a-z-]+:(?:prep|step):\d+" id="r1"/);
});

test("サイドバー: 札に入らない区分は「料理」にする（登録は止めない）", () => {
  for (const [kicker, want] of [["主菜 ・ 中華", "主菜"], ["汁物・中華", "汁物"], ["イタリアンの献立", "料理"], [" ・ 和食", "料理"]]) assert.equal(course({ kicker }), want, kicker);
});
