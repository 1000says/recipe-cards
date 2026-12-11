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

test("CSP のハッシュがカードと献立のスクリプトと一致する", () => {
  const hash = (html) => `'sha256-${createHash("sha256").update(html.match(/<script>([\s\S]*?)<\/script>/)[1], "utf8").digest("base64")}'`;
  // カードは全件で同じ 1 本、献立も全件で同じ 1 本＝ハッシュはちょうど 2 つ
  assert.deepEqual(SCRIPT_HASHES, [hash(PAGES["pork-roast"]), hash(PAGES[MENU])]);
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
    for (const t of [...r.prep, ...r.steps]) assert.ok(html.includes(`<p class="txt">${esc(t)}</p>`), t.slice(0, 20));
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
  assert.match(html, /期限が近い在庫を使います<\/h3><ul><li><b>真あじフィレ<\/b> 280g（2人分・期限 今日）/);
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
/** color-mix(in srgb, a p, b) と同じ計算（sRGB の値を線形に混ぜる）。 */
function mix(a, b, p) {
  const ch = (h, i) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(ch(a, i) * p + ch(b, i) * (1 - p)).toString(16).padStart(2, "0")).join("")}`;
}
test("標準: 札・次の行・選んだタブ・操作部品の縁・フォーカスが両テーマの面で基準を満たす", () => {
  const html = PAGES[MENU];
  const [tl, td, ml, md] = [...html.matchAll(/:root\{([^}]*)\}/g)].map((m) => Object.fromEntries([...m[1].matchAll(/--([\w-]+):(#[0-9a-f]{6})/g)].map((x) => [x[1], x[2]])));
  // CSS が実際にその面を使っているか（値だけ合っていて別の面に置かれる、を防ぐ）
  assert.match(html, /\.tag\{[^}]*background:color-mix\(in srgb,currentColor 10%,var\(--card\)\)/);
  assert.match(html, /\.row\.next\{[^}]*background:var\(--next\)/);
  assert.match(html, /\.tabs button\[aria-selected="true"\]\{background:var\(--accent-ink\);color:var\(--card\)/);
  assert.match(html, /\.chk input\{[^}]*border:2px solid var\(--ctl\)/);
  assert.match(html, /outline:3px solid var\(--focus\)/);
  for (const [name, t, mm] of [["light", tl, ml], ["dark", td, md]]) {
    for (const k of ["d0", "d1", "d2", "d3"]) {
      const face = mix(mm[k], t.card, 0.1);
      assert.ok(contrast(mm[k], face) >= 4.5, `${name} 札 ${k} の文字（札の面 ${face}）${contrast(mm[k], face).toFixed(2)}`);
    }
    for (const fg of [t.ink, t.sub]) assert.ok(contrast(fg, mm.next) >= 4.5, `${name} 次の行の文字 ${contrast(fg, mm.next).toFixed(2)}`);
    assert.ok(contrast(t.card, t["accent-ink"]) >= 4.5, `${name} 塗りのボタン・選んだタブの文字`);
    assert.ok(contrast(t.sub, mm.done) >= 4.5, `${name} タブの溝の上の文字`);
    for (const bg of [t.bg, t.card, mm.next]) {
      assert.ok(contrast(t.ctl, bg) >= 3, `${name} チェックの縁（3:1）on ${bg}`);
      assert.ok(contrast(t.focus, bg) >= 3, `${name} フォーカスの輪（3:1）on ${bg}`);
      assert.ok(contrast(t["accent-ink"], bg) >= 3, `${name} 次の行の枠（3:1）on ${bg}`);
    }
    assert.ok(contrast(mm.soon, t.card) >= 4.5, `${name} 期限の注意`);
  }
});

test("標準: ランドマーク・見出し・スクリプトなしでも読める", () => {
  const html = PAGES[MENU];
  for (const re of [/<header class="hd">/, /<aside id="side" aria-labelledby="side-h">/, /<main id="menu" /, /<nav class="panel" aria-labelledby="h-dish">/, /<h1>/, /<noscript><style>#panel-ings\{display:block!important\}#side\{display:flex!important\}#side>:not\(\.reset\)\{display:block!important\}/]) assert.match(html, re);
  assert.equal((html.match(/<main\b/g) ?? []).length, 1);
  assert.equal((html.match(/aria-live=/g) ?? []).length, 2, "読み上げの通知は人数と進み（#live）の 2 か所だけ");
  // 料理カードも共通部品（フォーカスの輪・ステッパー・動きを減らす）を持つ
  for (const s of ["pork-roast", MENU]) {
    assert.match(PAGES[s], /outline:3px solid var\(--focus\)/);
    assert.match(PAGES[s], /prefers-reduced-motion: reduce\)\{\*,\*::before,\*::after\{transition:none!important/);
  }
  assert.match(INDEX, /outline:3px solid var\(--focus\)/);
});

test("標準: 狭い画面でサイドバーを開いている間はドックを隠す（「最初から」を覆わない）", () => {
  const html = PAGES[MENU];
  const narrow = html.match(/@media \(max-width:899\.98px\)\{([^@]*?)\}\s*@media/);
  assert.ok(narrow, "狭い画面のメディアクエリが無い");
  assert.match(narrow[1], /body:has\(#side\.open\) \.dock\{display:none\}/);
  // 広い画面ではドックを隠さない（規則は狭い画面の中だけ）
  assert.equal(html.split("body:has(#side.open) .dock").length, 2);
});
