/* Zinarix Studio on an Android tablet: the page of the iPad app (plataformas/ipad/Web) talks to
   Swift with window.webkit.messageHandlers.zx.postMessage(...), which answers with a promise.
   Here the same call goes to Java (LocalActivity.java, object "ZxAndroid"), which answers with
   window.__zxReply(id, ok, value). Loaded before app.js (copiar-web.mjs adds it to index.html). */
'use strict';
(() => {
  const bridge = window.ZxAndroid;
  if (!bridge) return;
  window.zxDevice = 'android';
  const waiting = new Map();
  let seq = 0;
  window.__zxReply = (id, ok, value) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (ok) w.resolve(value);
    else w.reject(new Error(String(value)));
  };
  const zx = {
    postMessage(message) {
      return new Promise((resolve, reject) => {
        const id = 'c' + ++seq;
        waiting.set(id, { resolve, reject });
        try {
          bridge.post(id, JSON.stringify(message));
        } catch (e) {
          waiting.delete(id);
          reject(e);
        }
      });
    },
  };
  window.webkit = { messageHandlers: { zx } };
})();
