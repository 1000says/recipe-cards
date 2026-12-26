# recipe-cards

Todoist のタスクから開くレシピカードと献立ページです。Cloudflare Workers で配信します。

- 本番: https://recipe-cards.alook-gws.workers.dev/
- 本番の正本はこのリポジトリです。献立チャットの応急版（2026-12-07）は、このリポジトリからのデプロイで置き換えます。
- Cooking-RAG プロジェクトの配下にある独立したリポジトリです（親リポジトリの `.gitignore` で除外しています）。

## URL は変えない

Todoist「Meals/Foods」のタスクのコメントに、カードの URL を貼っています。
Worker 名と slug を変えると、そのリンクが切れます。

| URL | 内容 |
|---|---|
| `/` | 一覧 |
| `/pork-roast` | 豚ロースのロースト（塩だけ） |
| `/jerusalem-artichoke` | 焼き菊芋と長ねぎのマリネ風 |
| `/komatsuna-peas-salad` | 小松菜とグリーンピース、トレビスのサラダ |
| `/morocco-ingen-goma-ae` | モロッコいんげんの胡麻和え |
| `/pork-apple-rosemary` | 豚ロースのソテー りんごとローズマリーのソース |
| `/horse-tartare` | 馬肉のタルタル イタリア風 |
| `/trevis-coppa-salad` | トレビスと菊芋、コッパのサラダ |
| `/aji-carpaccio` | アジのカルパッチョ |
| `/zucchini-frittata` | ズッキーニのフリッタータ |
| `/2026-12-11-dinner`・`/2026-12-26-dinner` | 献立（1 食 1 ページ） |

- Worker 名は `recipe-cards` のままにします（`wrangler.toml`）。
- 公開済みの slug は消さず、名前も変えません。
- 末尾にスラッシュが付いた URL（`/pork-roast/`）は、付かない URL へ転送します。

## 献立ページ（1 食 1 リンク・2026-12-11〜）

その日の 1 食を、1 つの URL（`/<YYYY-MM-DD>-<breakfast|lunch|dinner>`）にまとめたページです。
設計・データの形・登録側（献立チャット）への要求は `docs/menu-pages.md` が正です。

- データは `menus/<slug>.json` です。料理の本文は持たず、`recipes/*.json` の行を参照します。
- 段取りは料理をまたいだ 1 本の手順です。全料理の全行がちょうど 1 回ずつ出ないと、ビルドが止まります。
- 参照には本文のハッシュを書きます。`node scripts/menu-hash.mjs <recipe-slug>` で全行のハッシュが出ます。
- レシピの文面を直すと、その料理を使う献立のハッシュが合わなくなり、ビルドが止まります。段取りを見直してハッシュを書き直します。
- Todoist は 1 食 1 タスクにし、タイトルを献立ページへのリンクにします。料理ごとのカードは残します。
- 画面の形（サイドバー形式の切り替え・下端のバー・料理カードの節の切り替えと戻るバー）とアクセシビリティの要件は、`docs/menu-pages.md` の 9 章が標準です。変えるときは 9 章と検査を同じ変更で直します。

## UI 第3弾の記録

採用の経緯は `docs/menu-pages.md` 15 章、候補と比較の記録は `docs/ui3-proposal.md` です。

## カードの仕様

- 料理カードは縦 1 ページです。材料 → 下処理 → 作り方（番号つき）→ ポイントの順で、下端の固定のバーから献立（無ければ一覧）へ戻れます。
- 表紙の −／＋ で人数を 1〜8 人分に変えると、材料のグラム数が連動します。
- 分量はグラムだけで書きます（体積の表記は使いません）。
- 端末の設定に合わせて、ダークとライトを切り替えます。
- 外部のフォント・画像・スクリプトは読み込みません。CSP で禁止しています。

## カードを追加する手順

レシピのデータ（`recipes/*.json`）とテンプレート（`src/render.js`）を分けています。
JSON を 1 つ足すだけで、カードと一覧の項目が増えます。

1. `recipes/<slug>.json` を作ります。ファイル名と `slug` は同じにします。
2. 検査とブラウザでの確認を通します。

   ```bash
   npm test              # 単体テスト（データの検証・文面・ルーティング）
   npm run test:browser  # 手元の Chrome で全カードを操作して確認
   npm run preview       # dist/<slug>.html を書き出す（ブラウザで直接開ける）
   ```

3. コミットして、デプロイします（下の「デプロイ」）。
4. `https://recipe-cards.alook-gws.workers.dev/<slug>` を開いて表示を確かめます。
5. Todoist の該当タスクのコメントに、その URL を貼ります。

### データの形

```json
{
  "slug": "pork-roast",
  "title": "豚ロースのロースト（塩だけ）",
  "kicker": "メイン ・ イタリアンの献立",
  "lead": "表紙の説明文",
  "badges": ["塩のみ", "芯温管理"],
  "servings": 2,
  "ingredients": [{ "name": "豚ロース塊", "amount": 500, "unit": "g" }],
  "prep": ["下処理 1", "下処理 2"],
  "steps": ["手順 1", "手順 2"],
  "point": "仕上げのポイント",
  "source": "出典（「出典: 」は自動で付きます）"
}
```

- `slug` は英小文字・数字・ハイフンだけです。
- `servings` は材料の分量の基準になる人数です（1〜8）。
- `unit` は `g` だけを受け付けます。
- 一覧の並び順を決めたいときは、任意で `"order": 1` のように数を書きます。無ければファイル名の順です。
- ビルドが検証し、1 件でも不正があればデプロイが止まります。

### 文面の正

レシピ本文の正は、Cooking-RAG の MCP に登録したレシピです。カードの文面は、それと食い違わないようにします。
移管時の 3 件は、応急版の文面と一字一句同じです（`tests/legacy/` と突き合わせるテストがあります）。
文面を直すときは、そのテストの元ファイル（`tests/legacy/<slug>.html`）も直すか、テストの対象から外します。

## デプロイ

Mac から wrangler で行います（Cloudflare Workers。Pages は使いません）。

```bash
cd ~/dev/Cooking-RAG/recipe-cards
npm test && npm run test:sidebar && npm run test:browser
npx wrangler@4 whoami   # alook-gws@1000says.com のアカウントか確かめる
npx wrangler@4 deploy   # [build] で scripts/build.mjs が走り、recipes/ から作り直す
```

- 認証は wrangler の OAuth（`~/Library/Preferences/.wrangler/config/`）です。API トークンはリポジトリに置きません。
- `src/pages.generated.js` と `dist/` は生成物です。コミットしません。

### 戻し方

デプロイの前に、いま本番で動いている版の ID を控えます。

```bash
npx wrangler@4 deployments status   # 現在の版を直接示す。Version ID を控える（list は古い順で、一番上は現在の版ではない）
```

表示がおかしいときは、控えた版へ戻します。戻した後に一覧と各 URL を開いて確かめます。

```bash
npx wrangler@4 rollback <控えた Version ID>
```

- 本番の正はこのリポジトリです。作成・登録・デプロイは、原則として Claude Code が行います。
- 登録完了はカードURLが200を返すことまで。Claude Code の作業が登録のタイミングに間に合わない場合は、リミットの有無を問わず献立チャット（Muse）が作成・公開まで代替し、突き合わせは後から行う（2026-12-11 本人の指示）。

## ファイル構成

| パス | 役割 |
|---|---|
| `recipes/*.json` | レシピのデータ（1 件 1 ファイル） |
| `menus/*.json` | 献立のデータ（1 食 1 ファイル） |
| `src/menu.js` | 献立の検証・材料の合算・献立の色と部品の CSS |
| `src/menu-page.js` | 献立ページの HTML（サイドバー形式） |
| `scripts/menu-hash.mjs` | 献立の参照に書くハッシュを出す |
| `docs/menu-pages.md` | 献立ページの設計 |
| `docs/menu-pages-v1.5-draft.md` | サイドバー形式の改訂案（反映済みの記録。画面の記録は `docs/ui4-sidebar/`） |
| `tests/sidebar/` | 献立ページの実検査（`npm run test:sidebar`。macOS の WebKit で描く） |
| `src/look.js` | 見やすさの層（文字・行間・当たり・縁）と、料理カードの節の切り替え・戻るバー |
| `docs/ui3-proposal.md` | UI の候補と比較の記録（第3弾・採用済み） |
| `scripts/ui-measure.mjs` | 描画した画面の文字・行間・コントラスト・当たり・固定帯を測る（Chrome が要る。測る URL を引数で渡す。`docs/ui3-proposal.md` 3.1 の例はプレビューの URL で、今は 404） |
| `src/render.js` | カードと一覧の HTML を作るテンプレート・データの検証 |
| `src/worker.js` | Worker 本体（ルーティング・CSP などのヘッダ） |
| `scripts/build.mjs` | データを検証し、`src/pages.generated.js` を作る |
| `tests/unit.test.mjs` | 単体テスト |
| `tests/browser.mjs` | 実画面テスト（Chrome をパイプで操作。ネットワークに出ない） |
| `tests/mutate.mjs` | 変異検証（テストが欠陥を捕まえるかの確認） |
| `tests/legacy/` | 移管元（応急版）のカード HTML |

## 実画面テストの中身

`tests/browser.mjs` は、本番と同じ URL への要求を横取りし、`src/worker.js` の応答を返します。
CSP などのヘッダも本番と同じ条件で確かめます。ライトとダークの両方で次を見ます。

- 一覧の全ページのリンクと、そこからカードへの移動
- 料理カードの縦の並び（材料 → 下処理 → 作り方 → ポイント）
- 節の切り替え・戻るバー・確認ダイアログ・コントラスト・Tab の順・当たり・AX ツリー・強制カラー（観点の正本は `docs/menu-pages.md` 13.2）
- 人数を 1・4・8 人分にしたときのグラム数、下限と上限
- 幅 320px で横にはみ出さないこと
- コンソールのエラーと CSP 違反が無いこと
- 献立ページ: 全体と料理の切り替え、開いた最初の画面で段取りの 1 行目が隠れないこと、タブの切り替え（矢印キーを含む）、段取りのチェックと保存・「チェックをすべて外す」、「いまの手順へ／完了して次へ」と「元に戻す」、行から料理の表示の同じ手順へ移ること、行の下の材料と合算の表の人数連動、料理カードへの移動、320px で横にはみ出さないこと

Chrome はサンドボックスの外で動かす必要があります（Claude Code のサンドボックス内では起動できません）。
