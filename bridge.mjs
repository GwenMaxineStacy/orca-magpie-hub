import { randomUUID } from "node:crypto";
import { startWeb } from "./web.mjs";

// Only the tray's data and explicit user actions cross the worker boundary.
const reads = new Set([
  "state", "settings", "providers", "drift", "groups", "usage", "usage/requests",
  "usage/quotas", "usage/quotas/history", "usage/quotas/history/holds",
  "gateway/trace", "gateway/status", "gateway/groups", "models", "profiles", "usage/heatmap", "model-loads",
]);
const writes = new Set([
  "set", "usage/arrange", "usage/quotas/refresh", "settings/quota-left",
  "agents/arrange", "agents/rescan", "profile/apply", "settings/panel-usage", "groups/pick",
  "login/switch", "provider/arrange",
]);
export function permitted(path, write) {
  if (typeof path !== "string" || /[#\\\s]/.test(path)) return false;
  const name = path.split("?")[0];
  return (write ? writes : reads).has(name) || /^agent-models\/[\w-]+$/.test(name);
}

export function attachPanel(orca, program, start = startWeb) {
  const clients = new Map();
  const pending = new Map();
  let service;
  let disposed = false;
  let timer;
  function release() {
    if (clients.size) return;
    clearInterval(timer);
    timer = undefined;
    pending.clear();
    const current = service;
    service = undefined;
    return current?.then(web => web.close(), () => {});
  }
  function sweep() {
    const now = Date.now();
    for (const [id, until] of clients) if (until < now) clients.delete(id);
    for (const [id, entry] of pending) if (entry.until < now) pending.delete(id);
    return release();
  }
  orca.panels.handle("tray", async ({ id, action, path, body, cursor }) => {
    if (disposed || typeof id !== "string" || !id) throw Error("面板已关闭");
    if (action === "close") {
      clients.delete(id);
      await release();
      return null;
    }
    clients.set(id, Date.now() + 30000);
    timer ??= setInterval(sweep, 5000);
    if (action === "pulse") return null;
    if (cursor) {
      const entry = pending.get(cursor);
      if (!entry || entry.id !== id) throw Error("数据已过期");
      const text = entry.chunks.shift();
      if (!entry.chunks.length) pending.delete(cursor);
      return { text, cursor: entry.chunks.length ? cursor : null };
    }
    if (!permitted(path, body !== undefined)) return { status: 403, text: "{}" };
    const current = service ??= start(program);
    let web;
    try {
      web = await current;
    } catch (error) {
      if (service === current) service = undefined;
      throw error;
    }
    if (!web.alive() || current !== service || !clients.has(id)) {
      if (service === current && !web.alive()) service = undefined;
      throw Error("Magpie 服务已关闭");
    }
    const response = await web.request(path, body);
    const result = { status: response.status, reading: response.headers.get("X-Magpie-Reading") };
    // Orca caps a reply at 1 MiB. Split long traces before JSON escaping.
    let text = await response.text();
    if (response.ok && path.split("?")[0] === "gateway/trace") {
      const trace = JSON.parse(text);
      for (const route of trace.routes || []) {
        delete route.prompt;
        delete route.folder;
        delete route.sessionTitle;
      }
      text = JSON.stringify(trace);
    }
    const size = 150000;
    result.text = text.slice(0, size);
    if (text.length > size && clients.has(id)) {
      const chunks = [];
      for (let i = size; i < text.length; i += size) chunks.push(text.slice(i, i + size));
      result.cursor = randomUUID();
      pending.set(result.cursor, { id, chunks, until: Date.now() + 30000 });
    }
    return result;
  });
  return () => {
    disposed = true;
    clients.clear();
    return release();
  };
}
