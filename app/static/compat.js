/* 古いブラウザ（Android アプリ内の WebView など。Chromium 80 以降）に足りない機能を補う。 */
"use strict";
if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, "at", { value(i) { return this[i < 0 ? this.length + i : i]; } });
}
if (!Element.prototype.replaceChildren) {
  Element.prototype.replaceChildren = function (...nodes) {
    while (this.lastChild) this.lastChild.remove();
    this.append(...nodes);
  };
}
