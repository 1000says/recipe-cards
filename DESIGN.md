---
version: alpha
name: recipe-cards
description: 台所で置いて読むレシピカードと献立ページ。白い面と線で区切る落ち着いた茶系の配色。
colors:
  bg: "#f6f2ec"
  ink: "#231f1b"
  sub: "#5c544a"
  accent: "#a87f5d"
  accent-ink: "#7f5535"
  card: "#ffffff"
  line: "#d9cebf"
  ctl: "#5c544a"
  focus: "#7f5535"
  dish-0: "#7d3c8c"
  dish-1: "#1f5f8b"
  dish-2: "#6e5100"
  dish-3: "#2f6b3a"
  soon: "#a3361f"
  done: "#efe8de"
  next: "#fff6ec"
  bg-dark: "#17140f"
  ink-dark: "#f2ead9"
  sub-dark: "#a89c8a"
  accent-dark: "#b08968"
  accent-ink-dark: "#c9a27f"
  card-dark: "#221e17"
  line-dark: "#3a332a"
  ctl-dark: "#a89c8a"
  focus-dark: "#c9a27f"
  dish-0-dark: "#d9a7e8"
  dish-1-dark: "#8cc4ec"
  dish-2-dark: "#e3c25a"
  dish-3-dark: "#93d39f"
  soon-dark: "#ffab91"
  done-dark: "#1c1913"
  next-dark: "#30271c"
typography:
  body:
    fontFamily: "-apple-system, Hiragino Sans, Noto Sans CJK JP, sans-serif"
    fontSize: 1rem
    lineHeight: 1.7
  step:
    fontSize: 1.15rem
    lineHeight: 1.8
  step-next:
    fontSize: 1.35rem
    fontWeight: 600
  label:
    fontSize: 0.8rem
    fontWeight: 700
rounded:
  control: 10px
  row: 12px
  dialog: 14px
spacing:
  target-min: 44px
  target-nav: 48px
  check-band: 52px
  dock-button: 52px
  appbar: 56px
motion:
  drawer: 200ms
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
  drawer:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
---

# recipe-cards のデザイン

この先頭の値は `src/render.js`（`THEME_CSS`）と `src/menu.js`（`MENU_CSS`）の CSS 変数の写しです。
CSS が正本で、`npm test` が両者の一致を確かめます。画面の構成と標準は `docs/menu-pages.md` が持ちます。

## Overview

台所で端末を置いて、40〜60cm 離れて読む画面です。濡れた手で押すので、当たりを大きく取ります。
見慣れた形を優先し、独自の部品を作りません（`docs/menu-pages.md` §2.1 の対応表）。

## Colors

- ライトは白い面と線で区切ります。影は補助で、明るい台所の反射で消えても成り立ちます。
- ダークは影を使わず、面の明度差で区切ります。
- 文字は置かれる面ごとに 4.5:1 以上、操作部品の縁とフォーカスの輪は 3:1 以上です。
- `dish-0`〜`dish-3` は献立の料理の札の色です。必ず文字の札と組で使い、色だけで区別させません。

## Typography

- 端末の文字サイズに従うよう rem で指定します。
- 手順は 1.15rem、次にやる行は 1.35rem です。札・補足は 0.8rem 以上にします。

## Layout

- 上端のアプリバーは全ページ共通です。左端に戻る（行き先の名前つき）、右端に ☰ を置きます。
- 料理カードは縦 1 ページで、材料 → 下処理 → 作り方 → ポイントの順に並べます。
- 献立ページは、狭い画面でタブをバーの 2 段目に置き、下端に「次の行へ」の全幅のバーを置きます。

## Shapes

- 角は操作部品 10px、段取りの行 12px、ダイアログ 14px です。ピル型（999px）は使いません。

## Motion

- ドロワーは 200ms で右から出します。`prefers-reduced-motion: reduce` では動きを止めます。

## Components

- ボタンは塗り（`button-solid`）と縁（`button-quiet`）の 2 種だけです。
- フォーカスの輪は全ての操作部品に 3px（`focus`）と 2px の間です。

## Do's and Don'ts

- Do: 見えている操作部品はすべて 44×44px 以上にする。ナビの項目は 48px にする。
- Do: 色を足すときは、ここと CSS の両方を直し、`npm test` で面ごとのコントラストを確かめる。
- Don't: ページ側の CSS に色の値を直書きしない。
- Don't: 横スワイプだけで進む画面・浮いたピル型のボタン・意味を持たない飾りのバッジを作らない（料理の特徴の札〔塩のみ等〕は中身なので残す）。
