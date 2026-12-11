// node --test で実行する単体テスト（依存パッケージなし）。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build, loadRecipes } from "../scripts/build.mjs";
import { aggregate, expiryLabel, ingredientKey, menuTitle, textHash, validateMenu } from "../src/menu.js";
import { esc, renderCard, validateRecipe } from "../src/render.js";

const LEGACY_SLUGS = ["pork-roast", "jerusalem-artichoke", "komatsuna-peas-salad"];
// 公開済みの料理カード（Todoist のコメントにリンク済み＝消さない・変えない）
const PUBLISHED = [...LEGACY_SLUGS, "morocco-ingen-goma-ae", "pork-apple-rosemary", "horse-tartare", "trevis-coppa-salad", "aji-carpaccio", "zucchini-frittata"];
const MENU = "2026-12-11-dinner";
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
  const rows = [...html.matchAll(/<li class="row" data-i="([^"]+)"/g)].map((x) => x[1]);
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
  assert.match(html, /期限が近い在庫を使います<\/h2><ul role="list"><li><b>真あじフィレ<\/b> 280g（2人分・期限 今日）/);
  // 材料と在庫の表: 期限の印がある材料が先頭・調味料と油は畳む
  const ings = html.slice(html.indexOf('id="panel-ings"'));
  assert.match(ings, /<table><tr><td>真あじフィレ<span class="exp"><svg[^>]*>.*?<\/svg>期限 今日<\/span>/);
  const folded = ings.slice(ings.indexOf('<summary class="sub">'));
  for (const n of ["塩", "黒こしょう", "オリーブオイル", "レモン汁"]) assert.ok(folded.includes(`<td>${n}<`), n);
  assert.ok(!folded.includes("<td>エシャロット<"));
  assert.match(ings, /2人分で全量を使う/);
  // 期限の記録が無い材料には印を付けない（印はアジの 1 つだけ）
  assert.equal((html.match(/class="exp"/g) || []).length, 1);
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
  for (const re of [/<header class="appbar">/, /<main id="menu" /, /<nav aria-labelledby="dw-h">/, /<nav class="crumbs" aria-label="現在地">/, /<h1>/, /<noscript><style>#panel-ings\{display:block!important\}\.segs,\.dock,#reset,\.scale button\{display:none!important\}/]) assert.match(html, re);
  assert.equal((html.match(/<main\b/g) ?? []).length, 1);
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  const body = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  assert.doesNotMatch(body, /<h3\b/, "本文の見出しは h1 → h2（段を飛ばさない）");
  // ドロワーの中は h2「メニュー」→ h3「献立」「料理」
  assert.match(html, /<h2 id="dw-h">メニュー<\/h2>[\s\S]*<h3>献立<\/h3>/);
  assert.equal((html.match(/aria-live=/g) ?? []).length, 2, "読み上げの通知は人数と進み（#live）の 2 か所だけ");
  // list-style:none の一覧は Safari の VoiceOver で一覧として読まれないため role="list" を付ける
  assert.match(html, /<ol class="tl" role="list"/);
  assert.match(html, /<ul class="dishes" role="list">/);
  assert.match(INDEX, /<ul role="list">/);
  // チェックの名前に加えて、手順の本文を説明として読ませる。次の行は aria-current で伝える
  const rows = [...html.matchAll(/<input type="checkbox" aria-label="[^"]+" aria-describedby="(t\d+)">/g)];
  assert.equal(rows.length, 27);
  for (const [, id] of rows) assert.ok(html.includes(`<p class="txt" id="${id}">`), id);
  assert.match(html, /next\.setAttribute\('aria-current','step'\)/);
  assert.match(html, /role="progressbar" id="pm" aria-label="段取りの進み"[^>]*aria-valuetext="完了 0 \/ 27"/);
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
  assert.match(html, /html\{scroll-padding-top:calc\(var\(--bar-h\) \+ 8px\);scroll-padding-bottom:96px\}/);
  assert.match(INDEX, /html\{scroll-padding-top:72px\}/);
});

// ---- ナビゲーション（docs/menu-pages.md §2.1） -----------------------------------
test("ナビ: どのページにも同じ位置のアプリバー（左に戻る・右に ☰）とドロワーがある", () => {
  for (const [name, html] of [...Object.entries(PAGES), ["index", INDEX]]) {
    const bar = html.match(/<header class="appbar"><div class="bar">([\s\S]*?)<\/div>/)?.[1];
    assert.ok(bar, `${name} にアプリバーが無い`);
    assert.match(bar, /<a class="ib" id="nav-open" href="\/#menus" aria-label="メニューを開く">[\s\S]*<\/a>$/, `${name} の ☰ が右端に無い（スクリプトなしは一覧へのリンク）`);
    if (name !== "index") {
      assert.match(bar, /^<a class="ib back" id="nav-back" href="\//, `${name} の戻るが左端に無い`);
      // 本文の頭のパンくず（一覧 › … › いまのページ）。スクリプトなしでも戻れる
      assert.match(html, /<nav class="crumbs" aria-label="現在地"><ol><li><a href="\/">一覧<\/a><\/li>[\s\S]*?<li aria-current="page">/, `${name} にパンくずが無い`);
    }
    assert.match(html, /<dialog class="drawer" id="drawer" aria-labelledby="dw-h">/, `${name} にドロワーが無い`);
    // いまのページはドロワーに出ているときだけ印を付ける（献立に入っていない料理はドロワーに個別の行が無い）
    const inDrawer = name === "index" || name === MENU || readMenu().dishes.some((d) => d.recipe === name);
    const dwHtml = html.match(/<dialog class="drawer"[\s\S]*?<\/dialog>/)[0];
    assert.equal((dwHtml.match(/aria-current="page"/g) ?? []).length, inDrawer ? 1 : 0, `${name} のドロワーの「いまのページ」`);
  }
});

test("ナビ: 料理カードの戻る先はその料理を含む最新の献立（無ければ一覧）で、?from は照合してから使う", () => {
  const m = readMenu();
  const back = (s) => PAGES[s].match(/<a class="ib back" id="nav-back" href="([^"]+)" aria-label="([^"]+)"/).slice(1);
  for (const d of m.dishes) {
    assert.deepEqual(back(d.recipe), [`/${MENU}`, "12月11日の夕食へ戻る"], d.recipe);
    assert.match(PAGES[d.recipe], new RegExp(`<li><a href="/${MENU}" data-home="crumb">12月11日の夕食</a></li><li aria-current="page">`), `${d.recipe} のパンくず`);
    assert.match(PAGES[d.recipe], new RegExp(`<nav class="backto" aria-label="戻る"><a href="/${MENU}" data-home="back">12月11日の夕食へ戻る</a><a href="/">一覧へ</a></nav>`), `${d.recipe} の末尾の戻る`);
  }
  assert.match(PAGES["pork-roast"], /<nav class="backto" aria-label="戻る"><a href="\/">一覧へ戻る<\/a><\/nav>/);
  assert.deepEqual(back("pork-roast"), ["/", "一覧へ戻る"]);
  // 献立ページの料理へのリンクは ?from= で戻る先を渡す
  for (const d of m.dishes) assert.ok(PAGES[MENU].includes(`href="/${d.recipe}?from=${MENU}"`), d.recipe);
  // ?from の値は形と「この料理を含む献立」の一覧で照合してから href に使う（生の値を入れない）
  const nav = PAGES["pork-roast"].match(/<script>([^<]*nav-back[^<]*)<\/script>/)[1];
  assert.match(nav, /\.test\(from\)/);
  assert.match(nav, /Object\.hasOwn\(known,from\)\)return/);
  assert.match(nav, /querySelectorAll\('\[data-home\]'\)/, "?from で戻る先を変えたら、パンくずと末尾の戻るも同じ献立へ");
  assert.match(PAGES["aji-carpaccio"], /data-menus="\{&quot;2026-12-11-dinner&quot;:&quot;12月11日の夕食&quot;\}"/);
  // Worker は ?from 付きでも同じページを返す
  return worker.fetch(new Request(`https://recipe-cards.alook-gws.workers.dev/aji-carpaccio?from=${MENU}`)).then((r) => assert.equal(r.status, 200));
});

test("ナビ: ドロワーはモーダルで開き、開いている間は裏の操作（下端のバー）を止める", () => {
  const nav = PAGES[MENU].match(/<script>([^<]*showModal\(\);ob[^<]*)<\/script>/)?.[1] ?? "";
  assert.match(nav, /dw\.showModal\(\)/);
  assert.match(nav, /dw\.querySelector\('\[data-close\]'\)\.focus\(\)/, "開いたら「閉じる」へフォーカス（modern-web-guidance）");
  assert.match(nav, /dw\.addEventListener\('close',\(\)=>\{document\.documentElement\.classList\.remove\('lock'\);ob\.setAttribute\('aria-expanded','false'\);ob\.focus\(\)\}\)/, "閉じたら ☰ へフォーカスを戻す");
  assert.match(nav, /if\(e\.target===dw\)dw\.close\(\);else if\(e\.target\.closest\('a'\)\)dw\.close\(\)/, "背景・中のリンクを押すと閉じる（同じページ内のリンクで開いたまま残らない）");
  assert.match(nav, /addEventListener\('pageshow',\(\)=>\{if\(dw\.open\)dw\.close\(\);document\.querySelectorAll\('dialog\[open\]'\)\.forEach\(d=>d\.close\(\)\);document\.documentElement\.classList\.remove\('lock'\)\}\)/, "戻る操作（bfcache）で開いたまま・lock が残らない");
  assert.match(PAGES[MENU], /dialog\.drawer\{margin:0 0 0 auto/, "ドロワーは ☰ と同じ右から出る");
  assert.match(nav, /e\.stopPropagation\(\)/, "左右キーを裏のデッキへ流さない");
  // 開いている間（html.lock）は「次の行へ」を出さない（直前の重なり修正 3cd4db6 を新しい形へ引き継ぐ）
  assert.match(PAGES[MENU], /html\.lock \.dock\{display:none\}/);
  assert.match(PAGES[MENU], /html\.lock\{overflow:hidden\}/, "開いている間は背景をスクロールさせない");
  // 「最初から」は時間制限つきの 2 回押しをやめ、確認ダイアログにする
  assert.match(PAGES[MENU], /<dialog class="confirm" id="confirm" aria-labelledby="cf-h" aria-describedby="cf-d">/);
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

test("段取りの行から料理カードのその手順へ飛べ、人数と完了の操作を引き継ぐ", () => {
  const html = PAGES[MENU];
  const m = readMenu();
  // 行を開くと「◯◯のカードで見る」→ /料理?from=献立#step-n（料理カードの手順に同じ id がある）
  const links = [...html.matchAll(/<a class="tocard" href="\/([a-z-]+)\?from=([^#"]+)#(prep|step)-(\d+)" data-rs="(\d+)">/g)];
  assert.equal(links.length, 27);
  for (const [, recipe, from, kind, n] of links) {
    assert.equal(from, MENU);
    assert.ok(PAGES[recipe].includes(`<li id="${kind}-${n}">`), `${recipe} に ${kind}-${n} が無い`);
  }
  // 献立の料理のリンクも人数を渡せる（data-rs＝料理の元の人数。違うときだけ ?serv= を付ける）
  for (const d of m.dishes) assert.ok(html.includes(`href="/${d.recipe}?from=${MENU}" data-rs="${recipesBySlug[d.recipe].servings}"`), d.recipe);
  assert.match(html, /querySelectorAll\('a\[data-rs\]'\)\.forEach\(a=>\{const u=new URL\(a\.href\);if\(serv===Number\(a\.dataset\.rs\)\)u\.searchParams\.delete\('serv'\);else u\.searchParams\.set\('serv',serv\)/);
  // 料理カードは ?serv= を範囲で照合してから人数の初期値にする
  assert.match(PAGES["aji-carpaccio"], /Number\.isInteger\(q\)&&q>=MIN&&q<=MAX\?q:base/);
  // 下端のバー: 「いまの手順へ」（見えていなければ送るだけ）／「完了して次へ」（見えていれば完了）と「元に戻す」
  assert.match(html, /const t=!next\?'すべて完了':inView\(next\)\?'完了して次へ':'いまの手順へ';gn\.querySelector\('\.gl'\)\.textContent=t/);
  assert.match(html, /return b\.height>B-T&&\(b\.top>=T-1&&b\.top<=B-48\|\|b\.top<T&&b\.bottom>B\)/, "材料を開いて画面より高くなった行も完了にできる");
  assert.match(html, /if\(!inView\(next\)\)\{toNext\('center'\);next\.querySelector\('input'\)\.focus\(\{preventScroll:true\}\);return\}/, "見えていない手順を完了にしない");
  assert.match(html, /<button type="button" class="btn quiet" id="undo" hidden><svg[^>]*>.*?<\/svg><span>元に戻す<\/span><\/button>/);
  assert.match(html, /done\.delete\(undoId\)/);
  assert.doesNotMatch(html, /済の印|すべて済|済にする/, "文言は「完了」「チェックを外す」にそろえる");
  // 調理モードはページをまたいで保つ
  assert.match(PAGES["aji-carpaccio"], /sessionStorage\.getItem\('rc-wake'\)==='1'/);
  // 一覧の呼び名は「一覧」にそろえ、スライド式の名残（全 n 画面）を出さない
  assert.doesNotMatch(INDEX, /画面・/);
  assert.doesNotMatch(INDEX + PAGES[MENU], /トップ（一覧）/);
});


test("当たりと横向きのバーの高さ（実画面テストの失敗 2026-12-12 の再発防止）", () => {
  const html = PAGES[MENU];
  // パンくずの「一覧」は字が 2 文字で幅 39px だった。当たりの幅を 44px 以上にする（docs/menu-pages.md §14 #16）
  for (const page of [html, PAGES["pork-roast"]]) {
    const rule = page.match(/\.crumbs a\{([^}]*)\}/)?.[1] ?? "";
    assert.match(rule, /min-width:(4[4-9]|[5-9]\d)px/, "パンくずのリンクは幅も 44px 以上");
    assert.match(rule, /min-height:(4[4-9]|[5-9]\d)px/, "パンくずのリンクは高さ 44px 以上");
  }
  // 横向き（高さ 500px 以下）の 1 段のバーは 64px 以下。高さ＝段の上下の余白＋タブの枠と余白＋タブのボタン＋バーの下線
  const px = (re) => Number(html.match(re)?.[1]);
  const segsPad = px(/\(max-height:500px\) and \(min-width:480px\)\{[^@]*?\.segs\{[^}]*padding:(\d+)px \d+px/);
  const tabsPad = px(/\.tabs\{[^}]*padding:(\d+)px/);
  const tabH = px(/\.tabs button\{[^}]*min-height:(\d+)px/);
  const barH = 2 * segsPad + 2 * tabsPad + 2 + tabH + 1;
  assert.ok(Number.isFinite(barH), "横向きのバーの寸法を CSS から読めない");
  assert.ok(barH <= 64, `横向きのバーの高さ ${barH}px（64px 以下）`);
});

// ---- UI 作り直し第3弾のプレビュー（/preview/ui3・docs/ui3-proposal.md） -------------------
// 本番の画面は変えず、別のパスで候補を比べる。ここでは描画しないで確かめられることだけを見る
// （描画後の文字の大きさ・コントラスト・当たりの実測は scripts/ui-measure.mjs で管制塔が行う）。
const { PREVIEWS, PREVIEW_SCRIPT_HASHES } = await import("../src/pages.generated.js");
const { POSITIONS, LOOKS, PLUS_CSS, prefixLinks } = await import("../src/ui3.js");

test("ui3: 位置 5 候補 × 見た目 2 通りの、一覧・献立・全料理のページがある", () => {
  assert.deepEqual(POSITIONS.map((p) => p.id), ["now", "left", "sheet", "top", "back"]);
  assert.equal(LOOKS.length, 2);
  assert.ok(PREVIEWS["preview/ui3"], "候補の一覧が無い");
  for (const p of POSITIONS) for (const l of LOOKS) {
    const base = `preview/ui3/${p.id}/${l.id}`;
    for (const s of ["", ...PUBLISHED.map((x) => `/${x}`), `/${MENU}`]) assert.ok(PREVIEWS[base + s], `${base + s} が無い`);
  }
  assert.equal(Object.keys(PREVIEWS).length, 1 + POSITIONS.length * LOOKS.length * (1 + PUBLISHED.length + 1));
});

test("ui3: 本番のページにプレビューの部品が混ざらない（本番の HTML は変えない）", () => {
  for (const [name, html] of [...Object.entries(PAGES), ["index", INDEX]]) {
    assert.doesNotMatch(html, /preview\/ui3|ui3-note|name="robots"|class="drawer (?:left|sheet)"|id="cbar"|class="jump"/, `${name} にプレビューの部品がある`);
  }
  for (const k of Object.keys(PAGES)) assert.ok(!k.startsWith("preview/"), `本番のキーに ${k}`);
});

test("ui3: プレビューの中のリンクはプレビューの中に留まり、行き先が全部ある", () => {
  for (const [key, html] of Object.entries(PREVIEWS)) {
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/, `${key} に noindex が無い`);
    assert.doesNotMatch(html, /https?:\/\//, `${key} が外部を参照する`);
    for (const [, href] of html.matchAll(/href="([^"]*)"/g)) {
      if (href.startsWith("#")) continue;
      assert.ok(href.startsWith("/preview/ui3"), `${key} のリンク ${href} が本番へ抜ける`);
      const target = href.replace(/[?#].*$/, "").slice(1);
      assert.ok(PREVIEWS[target], `${key} のリンク ${href} の行き先が無い`);
    }
    // 戻る先を ?from で書き換えるスクリプトも、プレビューの中を指す
    assert.doesNotMatch(html, /'\/'\+from/, `${key} の ?from の書き換えが本番を指す`);
  }
  assert.equal(prefixLinks('<a href="/">a</a><a href="/#m">b</a><a href="/x?y=1#z">c</a><a href="/preview/ui3">d</a>', "/preview/ui3/now/cur"), '<a href="/preview/ui3/now/cur">a</a><a href="/preview/ui3/now/cur#m">b</a><a href="/preview/ui3/now/cur/x?y=1#z">c</a><a href="/preview/ui3">d</a>');
});

test("ui3: 候補ごとにメニューの位置が違う（A 右上・B 左上の文字つき・C 下端のバー・D と E 隠すメニューなし）", () => {
  const bar = (h) => h.match(/<header class="appbar"><div class="bar">([\s\S]*?)<\/div>/)[1];
  for (const l of LOOKS) {
    const pg = (pos, s) => PREVIEWS[`preview/ui3/${pos}/${l.id}/${s}`];
    for (const s of [MENU, "pork-roast"]) {
      assert.match(bar(pg("now", s)), /id="nav-open"[^>]*aria-label="メニューを開く">[\s\S]*<\/a>$/, `A ${s}`);
      assert.match(bar(pg("left", s)), /^<a class="ib back" id="nav-back"[\s\S]*?<\/a><a class="ib menu-l" id="nav-open" href="\/preview\/ui3\/left\/[a-z]+#menus">[\s\S]*<span>メニュー<\/span><\/a><p class="ttl">/, `B ${s} は左端に戻る、その右に文字つきのメニュー`);
      assert.match(pg("left", s), /<dialog class="drawer left" id="drawer"/, `B ${s} は左から出す`);
      assert.doesNotMatch(bar(pg("sheet", s)), /nav-open/, `C ${s} の上端にメニューを置かない`);
      assert.match(pg("sheet", s), /<dialog class="drawer sheet" id="drawer"/, `C ${s} は下から出す`);
      for (const pos of ["top", "back"]) assert.doesNotMatch(pg(pos, s), /id="nav-open"|<dialog class="drawer/, `${pos} ${s} に隠すメニューがある`);
      for (const pos of ["now", "left", "sheet", "top", "back"]) assert.match(bar(pg(pos, s)), /^<a class="ib back" id="nav-back"/, `${pos} ${s} の左端に戻るが無い`);
      for (const pos of ["now", "left", "sheet"]) assert.equal((pg(pos, s).match(/id="nav-open"/g) ?? []).length, 1, `${pos} ${s} のメニューのボタンは 1 つ`);
    }
    // C: 献立ページは「完了して次へ」と同じ下端のバーに置く（固定の帯を 2 段にしない）
    assert.match(pg("sheet", MENU), /<div class="dock" id="dock"><a class="btn quiet dmenu" id="nav-open" href="\/preview\/ui3\/sheet\/[a-z]+#menus">/);
    assert.match(pg("sheet", "pork-roast"), /<div class="cbar" id="cbar"><a class="cb" id="nav-open" href="\/preview\/ui3\/sheet\/[a-z]+#menus">[\s\S]*?<span>メニュー<\/span><\/a><a class="cb solid" href="#h-steps"><svg[\s\S]*?<span>作り方へ<\/span><\/a>/);
    assert.doesNotMatch(pg("sheet", MENU), /id="cbar"/, "献立ページに下端の帯が 2 段");
    // D・E: 料理カードは上端に節へ飛ぶ切り替え。行き先の見出しがある
    for (const pos of ["top", "back"]) {
      const jump = pg(pos, "pork-roast").match(/<nav class="jump"[\s\S]*?<\/nav>/)[0];
      for (const id of ["h-ing", "h-prep", "h-steps", "h-point"]) {
        assert.match(jump, new RegExp(`href="#${id}"><svg class="ico"[^>]*aria-hidden="true">[\\s\\S]*?</svg><span>`), `${pos} の ${id} にアイコンと文字の対`);
        assert.match(pg(pos, "pork-roast"), new RegExp(`<h2 id="${id}"`));
      }
    }
    // E: 料理カードの下端に全幅の「献立へ戻る」。戻る経路を減らす（パンくずと末尾の戻るリンクを外す）。D は残す
    const e = pg("back", "pork-apple-rosemary");
    assert.match(e, new RegExp(`<div class="cbar" id="cbar"><a class="cb solid home" href="/preview/ui3/back/${l.id}/${MENU}" data-home="back">[^<]*へ戻る</a></div>`));
    assert.doesNotMatch(e, /class="crumbs"|class="backto"/, "E にパンくずか末尾の戻るが残る");
    assert.match(pg("top", "pork-roast"), /class="crumbs"[\s\S]*class="backto"/, "D はパンくずと末尾の戻るを残す（E との違いを比べる）");
    assert.match(pg("back", "pork-roast"), /<a class="cb solid home" href="\/preview\/ui3\/back\/[a-z]+">一覧へ戻る<\/a>/, "献立に入っていない料理は一覧へ戻る");
    assert.doesNotMatch(pg("back", MENU), /id="cbar"/, "E の献立ページに下端の帯が 2 段");
  }
});

test("ui3: 各ページに候補の切り替えがあり、いまの候補に印が付く", () => {
  for (const p of POSITIONS) for (const l of LOOKS) {
    const html = PREVIEWS[`preview/ui3/${p.id}/${l.id}/${MENU}`];
    const sw = html.match(/<section class="ui3" id="ui3"[\s\S]*?<\/section>/)?.[0];
    assert.ok(sw, `${p.id}/${l.id} に切り替えが無い`);
    assert.equal((sw.match(/aria-current="page"/g) ?? []).length, 2, `${p.id}/${l.id} の印（位置 1・見た目 1）`);
    assert.match(sw, new RegExp(`href="/preview/ui3/${p.id}/${l.id}/${MENU}" aria-current="page"`));
    for (const q of POSITIONS) assert.match(sw, new RegExp(`href="/preview/ui3/${q.id}/${l.id}/${MENU}"`));
    assert.equal((sw.match(/（表示中）/g) ?? []).length, 2, `${p.id}/${l.id} の「表示中」の文字（枠だけで示さない）`);
    assert.doesNotMatch(html, /ui3-note/, "頭の注記は最初の 1 画面を取るので置かない");
  }
});

test("ui3: プレビューの献立はチェックの保存キーを本番と分ける（プレビューの操作が本番に出ない）", () => {
  assert.match(PAGES[MENU], /KEY='rc-menu:'\+slug/, "本番の保存キーが変わった");
  for (const p of POSITIONS) for (const l of LOOKS) {
    const html = PREVIEWS[`preview/ui3/${p.id}/${l.id}/${MENU}`];
    assert.match(html, /KEY='rc-ui3-menu:'\+slug/, `${p.id}/${l.id} の保存キー`);
    assert.doesNotMatch(html, /'rc-menu:'/, `${p.id}/${l.id} が本番の保存キーを使う`);
  }
});

test("ui3: プレビューは本番と別の CSP・noindex のヘッダーで返し、本番の CSP は変えない", async () => {
  const hashes = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
  for (const html of Object.values(PREVIEWS)) for (const h of hashes(html)) assert.ok(PREVIEW_SCRIPT_HASHES.includes(h));
  const prev = await worker.fetch(new Request(`https://x/preview/ui3/sheet/plus/${MENU}`));
  assert.equal(prev.status, 200);
  assert.equal(prev.headers.get("x-robots-tag"), "noindex, nofollow");
  for (const h of hashes(await prev.text())) assert.ok(prev.headers.get("content-security-policy").includes(h));
  const prod = await worker.fetch(new Request(`https://x/${MENU}`));
  assert.equal(prod.headers.get("x-robots-tag"), null);
  assert.ok(!PREVIEW_SCRIPT_HASHES.filter((h) => !SCRIPT_HASHES.includes(h)).some((h) => prod.headers.get("content-security-policy").includes(h)), "本番の CSP にプレビューのハッシュが入った");
  assert.equal((await worker.fetch(new Request("https://x/preview/ui3/zzz/cur"))).status, 404);
});

test("ui3: 見やすさの改善の色は面ごとに文字 4.5:1・縁 3:1 以上（算出）", () => {
  const vars = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
  const base = PREVIEWS[`preview/ui3/now/cur/${MENU}`];
  const baseL = vars(base.match(/:root\{([^}]*)\}/)[1]);
  const baseD = vars(base.match(/prefers-color-scheme: dark\)\{:root\{([^}]*)\}/)[1]);
  const plusL = { ...baseL, d0: "#7d3c8c", d1: "#1f5f8b", d2: "#6e5100", d3: "#2f6b3a", soon: "#a3361f", ...vars(PLUS_CSS.match(/\n:root\{([^}]*)\}/)[1]) };
  const plusD = { ...baseD, d0: "#d9a7e8", d1: "#8cc4ec", d2: "#e3c25a", d3: "#93d39f", soon: "#ffab91", ...vars(PLUS_CSS.match(/prefers-color-scheme: dark\)\{:root\{([^}]*)\}/)[1]) };
  for (const [name, t] of [["light", plusL], ["dark", plusD]]) {
    for (const s of ["bg", "card", "done", "next"]) {
      for (const f of ["ink", "sub", "accent-ink", "soon", "d0", "d1", "d2", "d3"]) assert.ok(contrast(t[f], t[s]) >= 4.5, `${name} ${f} on ${s} ${contrast(t[f], t[s]).toFixed(2)}`);
      assert.ok(contrast(t.edge, t[s]) >= 3, `${name} edge on ${s} ${contrast(t.edge, t[s]).toFixed(2)}`);
    }
    assert.ok(contrast(t.card, t["accent-ink"]) >= 4.5, `${name} 塗りのボタンの文字`);
  }
});

test("ui3: 見やすさの改善は補足の文字を 15px 以上（端末の既定 16px のとき）・当たりを 48px にする", () => {
  assert.match(PLUS_CSS, /html\{font-size:106\.25%\}/);
  // 補足の文字の最小は .875rem（16px × 106.25% × .875 ≈ 14.9px）。それより小さい指定を置かない
  for (const [, v] of PLUS_CSS.matchAll(/font-size:([\d.]+)rem/g)) assert.ok(Number(v) >= 0.875, `font-size:${v}rem`);
  for (const sel of [".crumbs", ".src", ".uses", ".dw h3", ".dw .dw-n", ".tabs .n", ".ph", ".foot", ".snote"]) assert.ok(PLUS_CSS.includes(sel), `${sel} の小さい文字を上げていない`);
  assert.match(PLUS_CSS, /\.btn,\.backto a,\.tocard\{min-height:48px\}/);
  assert.doesNotMatch(PLUS_CSS, /\.cb[,{]/, "plus は下端のバーの当たり（52px）を下げない");
  assert.match(PLUS_CSS, /\.appbar\{border-bottom-color:var\(--edge\)\}\.dock,\.cbar\{border-top-color:var\(--edge\)\}/, "固定の帯の縁も 3:1 の色に");
  assert.match(PLUS_CSS, /\.scale button\{width:48px;height:48px;font-size:1\.375rem\}/);
});
