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
{
  // flex の gap が効くかは @supports では判定できないため、実際に並べて測る
  const box = document.createElement("div");
  box.style.cssText = "display:flex;flex-direction:column;row-gap:1px;position:absolute";
  box.append(document.createElement("i"), document.createElement("i"));
  document.body.append(box);
  if (box.scrollHeight !== 1) document.documentElement.classList.add("no-flex-gap");
  box.remove();
}
try {
  new Function("a?.b ?? c"); // これより古いブラウザでは、ほかのファイルが構文エラーになって動かない
} catch (e) {
  document.getElementById("old").hidden = false;
}
