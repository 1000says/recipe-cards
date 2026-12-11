// recipe-cards Worker。URL は https://recipe-cards.alook-gws.workers.dev/<slug>（Todoist のコメントから参照される）。
// slug を変えると Todoist のリンクが切れるので、既存の slug は消さない・変えない。

import { INDEX, PAGES, PREVIEW_SCRIPT_HASHES, PREVIEWS, SCRIPT_HASHES } from "./pages.generated.js";

// 外部リソースを一切読ませない（スタイルはインライン、スクリプトはハッシュで許可したものだけ）。
const csp = (hashes) =>
  [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `script-src ${hashes.join(" ") || "'none'"}`,
    "img-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": csp(SCRIPT_HASHES),
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "public, max-age=300",
};
// プレビュー（/preview/ui3・docs/ui3-proposal.md）は本番と別の CSP にし、検索に載せない
const PREVIEW_HEADERS = { ...HTML_HEADERS, "content-security-policy": csp(PREVIEW_SCRIPT_HASHES), "x-robots-tag": "noindex, nofollow" };

/** パスから返す HTML を決める（無ければ null）。 */
export function resolve(pathname) {
  const key = pathname.replace(/^\/+/, "");
  if (key === "") return INDEX;
  if (Object.prototype.hasOwnProperty.call(PAGES, key)) return PAGES[key];
  return Object.prototype.hasOwnProperty.call(PREVIEWS, key) ? PREVIEWS[key] : null;
}

export default {
  async fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);
    // 末尾のスラッシュ付き（/pork-roast/）は正規の URL へ寄せる
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      const target = url.pathname.replace(/\/+$/, "");
      if (resolve(target) !== null) return Response.redirect(`${url.origin}${target}`, 301);
    }
    const html = resolve(url.pathname);
    if (html === null) {
      return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    const key = url.pathname.replace(/^\/+/, "");
    const headers = Object.prototype.hasOwnProperty.call(PREVIEWS, key) && !Object.prototype.hasOwnProperty.call(PAGES, key) ? PREVIEW_HEADERS : HTML_HEADERS;
    return new Response(request.method === "HEAD" ? null : html, { headers });
  },
};
