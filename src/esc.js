// HTML の本文・属性値に入れる文字列のエスケープ（render.js・nav.js・menu.js で共有する）。

/** HTML の本文・属性値に入れる文字列をエスケープする。 */
export function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
