import { attachPanel } from "./bridge.mjs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { focusMagpie } from "./foreground.mjs";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const program = join(homedir(), "AppData/Local/Programs/magpie/magpie.exe");
const settings = join(homedir(), ".config/magpie/settings.json");
// Magpie v0.1.6636 internal/provider/{subscription_usage,presets}.go
const labels = {
  "agy-quota": "AGY",
  codex: "GPT",
  "chatgpt-api": "GPT API",
  claude: "Claude",
  cursor: "Cursor",
  grok: "Grok",
  copilot: "Copilot",
  kiro: "Kiro",
  zcode: "ZCode",
  workbuddy: "WB",
  "workbuddy-ai": "WB AI",
  "commandcode-plan": "CmdPlan",
  qoder: "Qoder",
  "qoder-cn": "QoderCN",
  zed: "Zed",
  devin: "Devin",
  factory: "Factory",
  "mimo-app": "MiMo App",
  gemini: "Gemini",
  antigravity: "AGY",
  anthropic: "Anth",
  openai: "OAI",
  google: "Gem API",
  "google-vertex": "Vertex",
  deepseek: "DS",
  xai: "xAI",
  meta: "Meta",
  moonshot: "Kimi",
  "moonshot-cn": "KimiCN",
  "kimi-code": "KimiCode",
  "kimi-code-cn": "KimiCodeCN",
  zhipu: "GLM",
  zai: "Z.ai",
  minimax: "MM",
  "minimax-cn": "MMCN",
  stepfun: "Step",
  "stepfun-cn": "阶跃",
  xiaomi: "MiMo",
  longcat: "LC",
  teleai: "TeleAI",
  "baidu-qianfan": "千帆",
  "tencent-cloud": "腾讯云",
  huaweicloud: "华为云",
  volcengine: "火山",
  qwen: "Qwen",
  "qwen-cn": "千问",
  "qwen-token-plan": "QwenPlan",
  "bailian-token-plan": "百炼",
  "alibaba-token-plan": "阿里云",
  "qwencloud-token-plan": "千问云Plan",
  qwencloud: "千问云",
  mistral: "Mistral",
  voyage: "Voyage",
  groq: "Groq",
  bedrock: "AWS",
  "bedrock-mantle": "Mantle",
  azure: "Azure",
  "ollama-cloud": "Ollama云",
  nous: "Nous",
  openrouter: "OR",
  vercel: "Vercel",
  gmicloud: "GMI",
  nebius: "Nebius",
  synthetic: "Synth",
  aiand: "ai&",
  "opencode-go": "OC Go",
  clinepass: "Cline",
  "opencode-zen": "OC Zen",
  kilo: "Kilo",
  commandcode: "CmdCode",
  together: "Together",
  fireworks: "FW",
  "fireworks-nexus": "FW Nexus",
  siliconflow: "硅基",
  nvidia: "NIM",
  modelscope: "魔搭",
  aihubmix: "AHM",
  pipellm: "Pipe",
  "302ai": "302",
  cherryin: "Cherry",
  yylx: "鱼鱼",
  aigocode: "AIGo",
  typesafe: "Jev",
  "vercel-jev": "Vercel Jev",
  "cloudflare-jev": "CF Jev",
  "bailian-decision": "百炼决策",
  "qwen-decision": "千问决策",
  "volcengine-decision": "火山决策",
  "perplexity-decision": "PPLX",
  ollama: "Ollama",
  lmstudio: "LMS",
  omlx: "oMLX",
  gpustack: "GPUStack",
  "mlx-serve": "MLX",
  llamacpp: "llama.cpp",
  "remote-magpie": "远程喜鹊",
};
const gptPlans = {
  free: "GPT Free",
  go: "GPT Go",
  plus: "GPT Plus",
  team: "GPT Team",
  prolite: "Pro10x",
  pro: "Pro20x",
  promax: "Pro50x",
  self_serve_business_prolite: "GPT Business",
  self_serve_business_usage_based: "GPT Business 按量",
  enterprise: "GPT Enterprise",
  edu: "GPT Edu",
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
    // Match trayCardID and cardHideKind in Magpie's usage page.
    const balance = (item.balance || item.repeats) && !item.windows?.length && !plan;
    const cardType = item.spend ? "spend" : balance ? "balance" : "plan";
    const account = item.key || user;
    const id = account ? provider + "|" + account : provider;
    if (hidden.includes(id + "|" + cardType)) continue;
    if (item.key && user && hidden.includes([provider, user, cardType].join("|"))) continue;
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

function statusLabel(group, groups) {
  const { provider, kind, plan } = group;
  const name = Object.hasOwn(labels, provider) ? labels[provider] : group.name || provider;
  if (!groups.some((other) => other !== group && other.provider === provider)) return name;
  if (kind === "balance") return name + " API";
  if (!plan) return name;
  const key = plan.toLowerCase();
  if (provider === "codex" && Object.hasOwn(gptPlans, key)) return gptPlans[key];
  return name + " " + plan;
}

export function statusItems(state) {
  const { groups, problem, online, busy } = state;
  const items = groups.map((g) => {
    const periods = g.provider === "codex" && g.kind === "subscription"
      ? g.windows.filter((w) => w.name === "5 小时" || w.name === "7 天")
      : [];
    const agy = g.provider === "agy-quota";
    const weekly = agy && g.windows.find(w => /^Gemini\s*·\s*7d$/i.test(w.name));
    if (weekly) periods.push(weekly);
    const display = periods.length
      ? periods.map((w) => w.remaining + "%").join(" ")
      : agy ? "—" : g.value;
    const value = periods.length
      ? Math.min(...periods.map((w) => w.remaining))
      : agy ? undefined : g.windows[0]?.remaining;
    const label = statusLabel(g, groups);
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
      text: (label + " " + display).slice(0, 64),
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

export function statusSegments(items) {
  if (items.length < 5) return items;
  const segments = [];
  const suffix = " · 点击刷新全部额度";
  for (const item of items) {
    const text = item.text.replace(/^WB AI /, "WBAI ").replace(/^(GPT|WBAI|AGY|百炼|DS) (?=[¥$€£\d])/, "$1");
    const previous = segments.at(-1);
    if (previous && previous.tone === item.tone && previous.tooltip.endsWith(suffix) &&
        previous.text.length + text.length + 1 <= 64) {
      const tooltip = previous.tooltip.slice(0, -suffix.length) + " | " + item.tooltip;
      if (tooltip.length <= 256) {
        previous.text += " " + text;
        previous.tooltip = tooltip;
        continue;
      }
    }
    segments.push({ ...item, text });
  }
  return segments;
}

// Adapted from Magpie Usage's readings.js. Cached input is separate from fresh input.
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
    lastCheck = 0,
    stopped = false;
  const ready = discover();
  let retryQuota = false;
  async function publish() {
    const items = statusSegments(statusItems(state));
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
      const { usageCardsHidden, panelUsageHidden } = JSON.parse(await readFile(settings, "utf8"));
      const visible = cache.filter((item) => !item.off && !panelUsageHidden?.includes(item.provider));
      state.groups = aggregate(visible, usageCardsHidden || []);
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
  const pages = new Set([
    "agents", "providers", "groups", "plugins", "usage", "masking",
    "settings", "gateway", "routing", "artifacts", "library", "sessions",
  ]);
  let opening = Promise.resolve();
  orca.panels.handle("open", (target = {}) => {
    const { view = "" } = target;
    if (view !== "" && !pages.has(view)) return { error: "未知的 Magpie 页面" };
    // Serialize launches so a second destination never inherits the first one's result.
    opening = opening.then(async () => {
      try {
        await new Promise((resolve, reject) => {
          const child = spawn(program, view ? ["gui", view] : ["gui"], {
            detached: true, stdio: "ignore", windowsHide: false,
          });
          child.once("error", reject);
          child.once("spawn", () => {
            child.unref();
            resolve();
          });
        });
        background();
        if (process.platform === "win32" && !(await focusMagpie(program)))
          return { warning: "已启动 Magpie，未能确认主窗口位于前台。" };
        if (Object.keys(target).some(key => key !== "view"))
          return { warning: "已请求打开对应页面。请在 Magpie 中选择具体条目或筛选条件。" };
        return {};
      } catch (e) {
        return { error: e.code === "ENOENT" ? "找不到 Magpie 程序" : "启动 Magpie 失败" };
      }
    });
    return opening;
  });
  const closePanel = attachPanel(orca, program);
  background();
  timer = setInterval(background, 15000);
  stop = () => {
    stopped = true;
    clearInterval(timer);
    return closePanel();
  };
}
let stop;
export function deactivate() {
  return stop?.();
}
