import { randomUUID } from "node:crypto";
import { startWeb } from "./web.mjs";

// Only the tray's data and explicit user actions cross the worker boundary.
const reads = new Set([
  "state", "settings", "providers", "drift", "groups", "usage", "usage/requests",
  "usage/quotas", "usage/quotas/history", "usage/quotas/history/holds",
  "gateway/trace", "gateway/status", "gateway/groups", "models", "profiles", "usage/heatmap", "model-loads",
  "login/usage", "provider-keys", "claude/mode", "groups/savings", "agents-off",
  "caller-keys", "caller-keys/models", "caller-keys/account-windows", "caller-keys/mcp",
  "usage/requests/content", "usage/traffic", "usage/checkins/off", "sessions/reads",
  "sessions/progress", "sessions/one", "context/session",
  "masking/summary", "masking/records", "masking/record", "masking/sent", "masking/value",
  "plugins", "plugins/search", "plugins/listings", "plugins/github", "plugins/npm",
  "plugins/git", "plugins/page", "plugins/progress", "plugins/builtin", "plugins/updates",
  "plugins/counts", "plugins/changes",
  "plugins/agents", "groups/saved", "groups/saved/proof", "gateway/call",
  "lanes", "upstream", "privacy-model",
]);
const writes = new Set([
  "set", "usage/arrange", "usage/quotas/refresh", "settings/quota-left",
  "agents/arrange", "agents/rescan", "profile/apply", "settings/panel-usage", "groups/pick",
  "login/switch", "provider/arrange",
  "provider/key", "provider/save", "provider/delete", "provider/list", "provider/detect",
  "provider/test", "provider/teststop", "provider/on", "provider/off", "provider/move",
  "provider/accountname", "provider/accountweight", "provider/accountmodels", "provider/accountadded",
  "provider/keylisted", "provider/windowcap", "provider/accountcap", "provider/accountconcurrency",
  "provider/switchonly", "provider/keeplogin", "provider/autoswitch", "provider/restartapp",
  "provider/isolated", "provider/keepself", "provider/capstop", "provider/capcareful",
  "provider/agentaccount", "provider/route", "provider/affinity", "provider/sink",
  "providers/arrange", "providers/groups", "providers/groups/fold", "provider-keys",
  "keys/add", "keys/import", "keys/weight", "keys/on", "keys/off", "keys/use", "keys/plan",
  "keys/protocol", "keys/rename", "keys/remove", "keys/remove-many", "caller-keys/copy-key",
  "account-groups/save", "account-groups/remove", "settings/plugin-option", "settings/codex-client",
  "login/on", "login/off", "login/forget", "login/forget-many", "login/access-only",
  "login/renewed", "login/pi", "login/pi-off", "signin", "signin/claude-token", "signin/import",
  "plugin-signin", "plugin-signin/prompt",
  "groups/save", "groups/patterns", "groups/plan", "groups/preview", "groups/switch",
  "groups/show", "groups/template", "groups/refind", "groups/copy", "groups/delete",
  "groups/pin", "groups/arrange", "groups/history", "groups/restore",
  "masking/values", "masking/allow", "masking/clear", "settings/redact-actions",
  "plugins/add", "plugins/remove", "plugins/upgrade", "plugins/update", "plugins/off",
  "plugins/batch-off", "plugins/batch-remove", "plugins/options", "plugins/prefer",
  "plugins/check", "plugins/autoupdate", "plugins/mirror", "plugins/builtin", "plugins/registry",
  "plugins/like",
  "provider/models", "provider/unfetch", "provider/peekcert", "provider/balance",
  "groups/draft", "groups/replay", "groups/import", "groups/updates", "groups/passover",
  "groups/ofone", "groups/skip", "groups/defaults", "groups/found", "masking/preview",
  "agents-off", "sessions/reads",
]);
export function permitted(path, write) {
  if (typeof path !== "string" || /[#\\\s]/.test(path)) return false;
  const name = path.split("?")[0];
  if (/^icons\/[a-f0-9]{16}\.(svg|png|ico|webp|jpg|jpeg|gif)$/i.test(path)) return !write;
  if (/^signin\/[\w-]+\/(callback|cancel)$/.test(name)) return write;
  if (!write && /^signin\/[\w-]+$/.test(name) && !writes.has(name) && name !== "signin/export") return true;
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
    if (!permitted(path, body !== undefined)) {
      return { status: 403, text: JSON.stringify({ error: "侧栏暂不支持此操作，请在 Magpie 桌面端操作" }) };
    }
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
    let text;
    if (path.startsWith("icons/") && response.ok && body === undefined) {
      const formats = { svg: "svg+xml", png: "png", ico: "x-icon", webp: "webp", jpg: "jpeg", jpeg: "jpeg", gif: "gif" };
      const format = formats[path.split(".").pop().toLowerCase()];
      if (!format) return { status: 415, text: "{}" };
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 2097152) return { status: 413, text: "{}" };
      text = JSON.stringify({ src: "data:image/" + format + ";base64," + bytes.toString("base64") });
    } else {
      text = await response.text();
    }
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
