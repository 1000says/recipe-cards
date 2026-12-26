// プレビュー専用の Worker（wrangler.preview.toml・Worker 名は recipe-cards-preview）。本番の Worker とは別に配る。
// サンプルの献立だけをサイドバー形式で返し、ほかのページは本番と同じ応答を返す（中のリンクがプレビューの中で閉じる）。

import { SAMPLE_HASHES, SAMPLES } from "./preview.generated.js";
import worker, { csp } from "./worker.js";

const PREFIX = "/preview/sidebar";

export default {
  /** @param {Request} request @returns {Promise<Response>} */
  async fetch(request) {
    const url = new URL(request.url);
    const first = Object.keys(SAMPLES)[0];
    if (url.pathname === PREFIX || url.pathname === `${PREFIX}/`) return Response.redirect(`${url.origin}${PREFIX}/${first}`, 302);
    const key = url.pathname.replace(`${PREFIX}/`, "/").slice(1);
    const read = request.method === "GET" || request.method === "HEAD";
    const base = await worker.fetch(request);
    const headers = new Headers(base.headers);
    headers.set("x-robots-tag", "noindex, nofollow");
    if (!read || !Object.hasOwn(SAMPLES, key)) return new Response(base.body, { status: base.status, headers });
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set("content-security-policy", csp(SAMPLE_HASHES));
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", "no-referrer");
    headers.set("cache-control", "no-store");
    return new Response(request.method === "HEAD" ? null : SAMPLES[key], { headers });
  },
};
