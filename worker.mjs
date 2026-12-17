import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const program = join(homedir(), "AppData/Local/Programs/magpie/magpie.exe");
const settings = join(homedir(), ".config/magpie/settings.json");
const labels = {
  codex: "GPT",
  "bailian-token-plan": "百炼",
  deepseek: "DS",
  openai: "OAI",
  "google-vertex": "Vertex",
};
const units = {
  "5 hours": "5 小时",
  "7 days": "7 天",
  "1 days": "1 天",
  Month: "月度",
  Weekly: "每周",
};
const round = (n) => Math.round(n * 10) / 10;
const fields = (obj, keys) =>
  Object.fromEntries(
    keys
      .split(" ")
      .filter((k) => obj[k] != null)
      .map((k) => [k, obj[k]]),
  );
const clean = (value) =>
  String(value || "")
    .replace(/(?:Bearer\s+|sk-|key=|token=)[^\s&,]+/gi, "***")
    .slice(0, 180);

export function aggregate(data, hidden) {
  const groups = new Map();
  for (const item of data) {
    const { provider, kind, name, plan = "", user = "" } = item;
    // Magpie uses the literal card type "plan" for subscriptions, including Free and Team.
    const cardType = kind === "subscription" ? "plan" : plan;
    if (hidden.includes([provider, user, cardType].join("|"))) continue;
    const key = JSON.stringify([provider, kind, kind === "balance" ? "" : plan]);
    if (!groups.has(key))
      groups.set(key, { key, provider, kind, name, plan, accounts: [], windows: [] });
    const group = groups.get(key);
    const windows = (item.windows || []).map((w) => {
      const window = fields(w, "name resetsAt display unlimited text balance unit");
      window.name = units[w.name] || w.name;
      if (!w.unlimited && !w.text && w.balance == null && Number.isFinite(w.remaining))
        window.remaining = w.remaining;
      return window;
    });
    group.accounts.push({
      ...fields(item, "user plan balance readAt asOf last"),
      windows,
      error: clean(item.error || item.readError),
    });
  }
  for (const group of groups.values()) {
    const samples = new Map();
    for (const account of group.accounts) {
      if (account.error && !account.asOf) continue;
      for (const w of account.windows) {
        if (!Number.isFinite(w.remaining)) continue;
        if (!samples.has(w.name)) samples.set(w.name, []);
        samples.get(w.name).push(w);
      }
    }
    for (const [name, values] of samples) {
      const remaining = round(values.reduce((sum, w) => sum + w.remaining, 0) / values.length);
      const reset = values.map((w) => Date.parse(w.resetsAt)).filter(Number.isFinite);
      group.windows.push({
        name,
        remaining,
        count: values.length,
        reset: reset.length ? Math.min(...reset) : null,
      });
    }
    group.windows.sort((a, b) => Number(b.name === "5 小时") - Number(a.name === "5 小时"));
    const balances = group.accounts.map((a) => a.balance).filter(Boolean);
    const other = group.accounts
      .flatMap((a) => a.windows)
      .find((w) => w.unlimited || w.display || w.balance != null);
    group.value = group.windows.length
      ? group.windows[0].remaining + "%"
      : balances.length
        ? balances.join(" / ")
        : other?.unlimited
          ? "∞"
          : (other?.display ?? (other?.balance != null ? other.balance + (other.unit || "") : "—"));
  }
  return [...groups.values()];
}

export function statusItems(state) {
  const { groups, problem, online, busy } = state;
  const items = groups.map((g) => {
    const value = g.windows[0]?.remaining;
    const name = labels[g.provider] || g.name;
    const multiple = groups.some((other) => other !== g && other.provider === g.provider);
    const label = multiple ? name + " " + (g.kind === "balance" ? "API" : g.plan) : name;
    const warnings = g.accounts.filter((a) => a.error).length;
    const details = g.windows.map((w) => {
      const minutes = Math.ceil((w.reset - Date.now()) / 60000);
      const reset =
        minutes > 0
          ? " · 最早重置 " +
            (minutes > 60 ? Math.ceil(minutes / 60) + "小时" : minutes + "分钟") +
            "后"
          : "";
      return w.name + " " + w.remaining + "%" + reset;
    });
    const read = g.accounts
      .map((a) => a.asOf || a.readAt)
      .filter(Boolean)
      .sort()
      .at(-1);
    const hint = [
      problem,
      g.name,
      g.plan,
      g.accounts.length + " 个账号",
      details.join(" · ") || g.value,
      warnings && warnings + " 个异常",
      read && "读取于 " + new Date(read).toLocaleTimeString("zh-CN"),
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      text: (label + " " + g.value).slice(0, 64),
      tooltip: hint.slice(0, 239) + " · 点击刷新全部额度",
      tone: value === 0 ? "danger" : warnings || problem || value < 20 ? "warning" : "neutral",
    };
  });
  if (!items.length)
    items.push({
      text: online ? "暂无额度" : "离线",
      tone: problem ? "warning" : "neutral",
      tooltip: problem || "点击刷新额度",
    });
  if (items.length > 8)
    items.splice(7, items.length - 7, {
      text: "+" + (items.length - 7),
      tooltip: "其余来源请查看侧栏 · 点击刷新",
      tone: "neutral",
    });
  if (busy) items[0] = { ...items[0], text: "刷新中…" };
  else if (!online && groups.length)
    items[0] = { ...items[0], text: "离线 · " + items[0].text.slice(0, 56) };
  return items;
}

// Adapted from Magpie Usage's readings.js. Cached input is separate from fresh input.
function metrics(row) {
  const input = (row.in ?? row.input ?? 0) + (row.cache_read || 0) + (row.cache_write || 0);
  const output = row.out ?? row.output;
  const hit = input ? round((100 * (row.cache_read || 0)) / input) : null;
  const reasoning = row.reasoning || 0;
  const answerOnly = reasoning > 0 && !row.first_reasoning_ms;
  const start = answerOnly ? row.first_text_ms : row.first_reasoning_ms || row.ttft_ms;
  const span = row.ms - start;
  const count = answerOnly ? output - reasoning : output;
  const valid = start > 0 && span >= 100 && count > 0 && !row.canceled && row.status < 400;
  const speed = valid ? round((count * 1000) / span) : null;
  return { input, output, hit, speed };
}

function routeInfo(route) {
  const tries = (route.tries || []).map((t) => ({
    ...fields(t, "model effort status done ms served"),
    fail: clean(t.fail || t.error),
  }));
  const speed =
    route.liveMs > 0 && route.estTok > 0 ? round((route.estTok * 1000) / route.liveMs) : null;
  return {
    ...fields(route, "id time model served group effort done status ms estTok ttft provider"),
    tries,
    speed,
    error: clean(route.error),
  };
}

function summary(data) {
  const totals = (row) => ({
    ...fields(row, "calls cost unpriced cache_read cache_write"),
    ...metrics(row),
    speed: row.decode_ms > 0 ? round((row.decode_out * 1000) / row.decode_ms) : null,
  });
  const models = (data.models || []).map((m) => ({
    ...totals(m),
    name: m.model || m.name || m.id,
  }));
  return {
    ...totals(data),
    models: models.sort((a, b) => b.input + b.output - (a.input + a.output)),
  };
}

let origin = "http://127.0.0.1:3425";
async function discover() {
  try {
    const { stdout } = await promisify(execFile)(program, ["status", "--json"], {
      windowsHide: true,
      timeout: 3500,
    });
    const url = new URL(JSON.parse(stdout).url);
    if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.protocol === "http:")
      origin = url.origin;
  } catch {
    /* A stopped app can still be started from the panel. */
  }
}
async function get(path, timeout = 7000) {
  const response = await fetch(origin + path, {
    signal: AbortSignal.timeout(timeout),
    redirect: "error",
  });
  if (!response.ok) throw Error("网关 HTTP " + response.status);
  return response.json();
}

let timer;
export default function activate(orca) {
  const state = { online: false, busy: false, groups: [], problem: "", updated: 0 };
  const previous = new Map();
  let pending,
    forced,
    starting,
    lastCheck = 0,
    stopped = false;
  const ready = discover();
  let retryQuota = false;
  async function publish() {
    const items = statusItems(state);
    for (let index = 0; index < 8 && !stopped; index++) {
      const id = "quota-" + index;
      const patch = items[index] ? { id, visible: true, ...items[index] } : { id, visible: false };
      const key = JSON.stringify(patch);
      if (previous.get(id) === key) continue;
      await orca.host.call("statusBar.update", patch);
      previous.set(id, key);
    }
  }
  async function sync(force) {
    state.busy = force;
    let connected = false;
    try {
      await ready;
      if (force) await publish();
      const hello = await get("/api/hello", 2000);
      if (hello.name !== "magpie") throw Error("网关身份异常");
      connected = true;
      state.online = true;
      state.problem = "";
      if (force || retryQuota || Date.now() - state.updated >= 60000 || !state.updated) {
        const data = await get("/v1/magpie/quotas" + (force ? "" : "?kept=1"), 18000);
        if (!Array.isArray(data.data)) throw Error("额度格式异常");
        cache = data.data;
        retryQuota = false;
        state.updated = Date.now();
      }
    } catch (e) {
      state.online = connected;
      retryQuota = true;
      state.problem = connected ? "额度读取失败或超时" : "Magpie 连接失败或超时";
      if (cache.length) state.problem += " · 显示上次读数";
    }
    try {
      const { usageCardsHidden = [] } = JSON.parse(await readFile(settings, "utf8"));
      state.groups = aggregate(cache, usageCardsHidden || []);
    } catch {
      state.groups = [];
      state.problem = "无法读取 Magpie 隐藏设置";
    }
    state.busy = false;
    lastCheck = Date.now();
    await publish();
    return state;
  }
  let cache = [];
  function refresh(force = false) {
    if (forced) return forced;
    if (force) {
      forced = Promise.resolve(pending)
        .catch(() => {})
        .then(() => sync(true))
        .finally(() => {
          forced = null;
        });
      return forced;
    }
    if (!pending)
      pending = sync(false).finally(() => {
        pending = null;
      });
    return pending;
  }
  const background = () => refresh().catch(() => orca.log("状态栏更新失败"));
  orca.commands.register("refresh", async () => {
    await refresh(true);
    return state.problem || "额度已刷新";
  });
  orca.panels.handle("refresh", () => refresh(true));
  orca.panels.handle("state", () => (Date.now() - lastCheck > 14500 ? refresh() : state));
  orca.panels.handle("open", async () => {
    if (starting) return starting;
    starting = (async () => {
      try {
        await new Promise((resolve, reject) => {
          const child = spawn(program, [], { detached: true, stdio: "ignore", windowsHide: false });
          child.once("error", reject);
          child.once("spawn", () => {
            child.unref();
            resolve();
          });
        });
        for (let i = 0; i < 12; i++) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          try {
            if ((await get("/api/hello", 600)).name === "magpie") return refresh();
          } catch {}
        }
        return { ...state, problem: "已启动，等待网关连接" };
      } catch (e) {
        return {
          ...state,
          problem: e.code === "ENOENT" ? "找不到 Magpie 程序" : "启动 Magpie 失败",
        };
      }
    })().finally(() => {
      starting = null;
    });
    return starting;
  });
  const memo = new Map();
  async function recent(path, ttl, transform) {
    const saved = memo.get(path);
    if (saved && Date.now() < saved.expires) return saved.value;
    const value = get("/v1/magpie/" + path).then(transform);
    memo.set(path, { expires: Infinity, value });
    try {
      return await value;
    } catch (e) {
      memo.delete(path);
      throw e;
    } finally {
      if (memo.has(path)) memo.get(path).expires = Date.now() + ttl;
    }
  }
  orca.panels.handle("monitor", async (input) => {
    const period = ["today", "7d", "30d"].includes(input?.period) ? input.period : null;
    if (!state.online) return { rows: [], active: [], latest: null, stats: null, errors: [] };
    if (input?.force) memo.clear();
    const [trace, history, stats] = await Promise.allSettled([
      recent("trace", 850, (d) => (d.routes || []).map(routeInfo)),
      recent("usage/requests?limit=30", 4500, (d) =>
        (d.rows || [])
          .map((r) => ({
            ...fields(
              r,
              "t route_id providerName provider providerAccount model req served effort status ms ttft_ms cache_read cost priced canceled",
            ),
            ...metrics(r),
            error: clean(r.error || r.fail),
          }))
          .sort((a, b) => Date.parse(b.t) - Date.parse(a.t))
          .slice(0, 30),
      ),
      period ? recent("usage?period=" + period, 29500, summary) : null,
    ]);
    const routes = trace.value || [];
    const rows = (history.value || []).map((r) => ({
      ...r,
      route: routes.find((t) => t.id && t.id === r.route_id) || null,
    }));
    return {
      rows,
      active: routes.filter((t) => !t.done),
      latest: routes[0] || null,
      stats: stats.value || null,
      errors: [trace, history, stats].flatMap((r, i) =>
        r.status === "rejected" ? [["路由", "请求", "统计"][i] + "读取失败"] : [],
      ),
    };
  });
  background();
  timer = setInterval(background, 15000);
  stop = () => {
    stopped = true;
    clearInterval(timer);
  };
}
let stop;
export function deactivate() {
  stop?.();
}
