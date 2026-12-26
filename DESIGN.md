---
version: alpha
name: recipe-cards
description: 台所で置いて読むレシピカードと献立ページ。白い面と線で区切る落ち着いた茶系の配色。
colors:
  bg: "#ffffff"
  ink: "#1c1915"
  sub: "#4a4239"
  accent: "#a87f5d"
  accent-ink: "#7f5535"
  card: "#ffffff"
  line: "#d6ccbe"
  edge: "#958775"
  ctl: "#4a4239"
  focus: "#7f5535"
  dish-0: "#7d3c8c"
  dish-1: "#1f5f8b"
  dish-2: "#6e5100"
  dish-3: "#2f6b3a"
  soon: "#a3361f"
  done: "#f2ede6"
  next: "#fff3e2"
  bg-dark: "#14110c"
  ink-dark: "#f5efe3"
  sub-dark: "#c9bfae"
  accent-dark: "#b08968"
  accent-ink-dark: "#d9b48f"
  card-dark: "#1f1b15"
  line-dark: "#3d3529"
  edge-dark: "#857560"
  ctl-dark: "#c9bfae"
  focus-dark: "#d9b48f"
  dish-0-dark: "#d9a7e8"
  dish-1-dark: "#8cc4ec"
  dish-2-dark: "#e3c25a"
  dish-3-dark: "#93d39f"
  soon-dark: "#ffab91"
  done-dark: "#191612"
  next-dark: "#33291c"
typography:
  body:
    fontFamily: "-apple-system, Hiragino Sans, Noto Sans CJK JP, sans-serif"
    fontSize: 1.0625rem
    lineHeight: 1.75
  step:
    fontSize: 1.125rem
    lineHeight: 1.8
  step-next:
    fontSize: 1.3rem
    fontWeight: 600
  label:
    fontSize: 0.9375rem
    fontWeight: 700
rounded:
  control: 10px
  row: 12px
  dialog: 14px
spacing:
  target-min: 48px
  target-nav: 48px
  check-band: 52px
  dock-button: 52px
  back-bar-button: 52px
  appbar: 56px
motion:
  progress: 250ms
components:
  appbar:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    height: "{spacing.appbar}"
  button-solid:
    backgroundColor: "{colors.accent-ink}"
    textColor: "{colors.card}"
    rounded: "{rounded.control}"
  button-quiet:
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
  tab-selected:
    backgroundColor: "{colors.accent-ink}"
    textColor: "{colors.card}"
  row-next:
    backgroundColor: "{colors.next}"
    textColor: "{colors.ink}"
  row-done:
    backgroundColor: "{colors.done}"
    textColor: "{colors.sub}"
  back-bar:
    backgroundColor: "{colors.accent-ink}"
    textColor: "{colors.card}"
    rounded: "{rounded.control}"
---

# recipe-cards のデザイン

この先頭の値は `src/render.js`（`THEME_CSS`）と `src/menu.js`（`MENU_CSS`）の CSS 変数の写しです。
CSS が正本で、`npm test` が両者の一致を確かめます。画面の構成と標準は `docs/menu-pages.md` が持ちます。

## Overview

台所で端末を置いて、40〜60cm 離れて読む画面です。濡れた手で押すので、当たりを大きく取ります。
見慣れた形を優先し、独自の部品を作りません（`docs/menu-pages.md` §2.1 の対応表）。

## Colors

- ライトは白い背景に、縁（`edge`・背景と 3:1 以上）で区切ります。影は使いません。`line` は表の中など、弱い区切りだけに使います。
- ダークは影を使わず、面の明度差で区切ります。
- 文字は置かれる面ごとに 4.5:1 以上、操作部品の縁とフォーカスの輪は 3:1 以上です。
- `dish-0`〜`dish-3` は献立の料理の札の色です。必ず文字の札と組で使い、色だけで区別させません。

## Typography

- 端末の文字サイズに従うよう rem で指定します。ページ全体は端末の文字サイズの 106.25% です（既定 16px なら 17px）。
- 手順は 1.125rem、次にやる行は 1.3rem です。補足は 0.9375rem 以上、札と期限の印だけ 0.875rem です。

## Layout

- 上端のアプリバーは全ページ共通です。左端に戻る（行き先の名前つき）と題を置きます。隠れるメニュー（☰・ドロワー）は置きません。
- 料理カードは縦 1 ページで、材料 → 下処理 → 作り方 → ポイントの順に並べます。バーの 2 段目に、その 4 つへ飛ぶ切り替えを置き、下端に献立（無ければ一覧）へ戻る全幅のバーを置きます。
- 献立ページはサイドバー形式です。幅 840px 以上（高さ 501px 以上）は左に 272px のサイドバー、それ以外は上端の 2 段目に等分の切り替えを置きます。どちらも隠しません。下端に「完了して次へ」の全幅のバーを置きます。
- 献立を開いた最初の画面で、段取りの 1 行目が下端のバーに隠れないようにします。

## Shapes

- 角は操作部品 10px、段取りの行 12px、ダイアログ 14px です。ピル型（999px）は使いません。

## Motion

- 動きは献立の進みの帯（250ms）だけです。`prefers-reduced-motion: reduce` では動きを止めます。

## Components

- ボタンは塗り（`button-solid`）と縁（`button-quiet`）の 2 種だけです。
- フォーカスの輪は全ての操作部品に 3px（`focus`）と 2px の間です。

## Do's and Don'ts

- Do: 見えている操作部品は 48px 以上にする（人数の ± と切り替えを含む）。下端のバーのボタンは 52px にする。段取りの行の材料の開閉（`summary`）だけ 44px。
- Do: 色を足すときは、ここと CSS の両方を直し、`npm test` で面ごとのコントラストを確かめる。
- Don't: ページ側の CSS に色の値を直書きしない。
- Don't: 横スワイプだけで進む画面・浮いたピル型のボタン・意味を持たない飾りのバッジを作らない（料理の特徴の札〔塩のみ等〕は中身なので残す）。
