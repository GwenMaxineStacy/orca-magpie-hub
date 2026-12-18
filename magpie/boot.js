window.bootPrefs = { lang: "zh", featuresOff: ["library"] };

(() => {
  const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const bridge = window.orca.plugin;
  const request = (input) => bridge.request("tray", { id, ...input }, { timeoutMs: 45000 });
  const local = window.fetch.bind(window);
  const pulse = () => request({ action: "pulse" }).catch(() => {});
  const release = () => request({ action: "close" }).catch(() => {});
  setInterval(() => { if (!document.hidden) pulse(); }, 10000);
  window.addEventListener("pagehide", release);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) release();
    else pulse();
  });
  window.fetch = async (url, options = {}) => {
    if (typeof url !== "string" || !url.startsWith("api/")) return local(url, options);
    const path = url.slice(4);
    const name = path.split("?")[0];
    if (name === "window/main") {
      const target = Object.fromEntries(new URLSearchParams(path.slice(name.length)));
      try {
        if (await window.openPanelPage?.(target)) return Response.json({});
        const result = await bridge.request("open", target, { timeoutMs: 30000 });
        if (result?.warning && typeof window.status === "function") window.status(result.warning, "warn");
        if (result?.error) throw new Error(result.error);
      } catch (error) {
        if (typeof window.status === "function") window.status(error.message, "err");
        return Response.json({ error: error.message }, { status: 502 });
      }
      return Response.json({});
    }
    if (["window/tint", "window/titlebar", "window/hide", "page-away", "update/using"].includes(name))
      return Response.json({});
    if (document.hidden) throw new DOMException("面板隐藏", "AbortError");
    options.signal?.throwIfAborted();
    const reply = await request(options.body === undefined ? { path } : { path, body: options.body });
    let { text, cursor } = reply;
    while (cursor) {
      options.signal?.throwIfAborted();
      const next = await request({ cursor });
      text += next.text;
      cursor = next.cursor;
    }
    options.signal?.throwIfAborted();
    const headers = new Headers({ "Content-Type": "application/json" });
    if (reply.reading) headers.set("X-Magpie-Reading", reply.reading);
    return new Response(reply.status === 204 ? null : text, { status: reply.status, headers });
  };
})();
