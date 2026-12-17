const $ = (selector) => document.querySelector(selector);
const main = $("main");
const bridge = window.orca.plugin;
const names = {
  "bailian-token-plan": "bailian",
  "google-vertex": "vertexai",
  anthropic: "claude",
  google: "gemini",
};
const num = (n) => (Number.isFinite(n) ? n.toLocaleString("zh-CN") : "—");
const pct = (n) => (Number.isFinite(n) ? num(n) + "%" : "—");
const ms = (n) => (Number.isFinite(n) ? num(n / 1000) + " s" : "—");
const time = (t) => (t ? new Date(t).toLocaleTimeString("zh-CN") : "—");
const money = (n) =>
  Number.isFinite(n) ? "$" + n.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—";
const date = (t) =>
  new Date(t).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const speed = (n) => (Number.isFinite(n) ? num(n) + " tok/s" : "—");
const app = { tab: "quota", period: "today", filter: "全部" };
let state = { groups: [] },
  monitor = {},
  lastView = "",
  running = false,
  again = false,
  forceNext = false;
const expanded = new Map();
function el(tag, cls, ...children) {
  const node = document.createElement(tag);
  node.className = cls;
  node.append(...children.filter((x) => x !== null && x !== undefined && x !== false));
  return node;
}
const row = (...children) => el("div", "row", ...children);
const title = (text) => el("strong", "", text);
const note = (text) => el("small", "", text);
function logo(provider) {
  const paths = brandPaths[names[provider] || provider];
  if (!paths) return el("span", "badge", provider?.[0]?.toUpperCase() || "·");
  const canvas = el("canvas", "");
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  for (const [path, color] of paths) {
    ctx.fillStyle = color || getComputedStyle(document.body).color;
    ctx.fill(new Path2D(path));
  }
  return canvas;
}
function relative(t) {
  const mins = Math.ceil((Date.parse(t) - Date.now()) / 60000);
  if (!Number.isFinite(mins)) return "";
  if (mins <= 0) return "待更新";
  if (mins < 60) return mins + " 分钟后";
  if (mins < 1440) return Math.floor(mins / 60) + " 小时 " + (mins % 60) + " 分后";
  return Math.floor(mins / 1440) + " 天后";
}
function meter(n) {
  const bar = el("progress", n < 20 ? "low" : "");
  bar.max = 100;
  bar.value = n;
  return bar;
}
function fold(id, head, body, initial = false) {
  const details = el("details", "", el("summary", "", head), body);
  details.open = expanded.get(id) ?? initial;
  details.ontoggle = () => {
    if (details.isConnected) expanded.set(id, details.open);
  };
  return details;
}
function select(key, options) {
  const wrap = el("div", "choices");
  for (const [value, label] of options) {
    const btn = el("button", app[key] === value ? "selected" : "", label);
    btn.onclick = () => {
      app[key] = value;
      render();
      update();
    };
    wrap.append(btn);
  }
  return wrap;
}
function account(a, index) {
  const card = el(
    "article",
    "account",
    row(
      title(a.user || "账号 " + (index + 1)),
      a.plan && note(a.plan),
      a.last && el("small", "green", "最近使用"),
    ),
  );
  if (a.balance) card.append(title(a.balance));
  for (const w of a.windows) {
    const amount = w.unlimited
      ? "无限"
      : (w.display ?? (w.balance != null ? w.balance + (w.unit || "") : pct(w.remaining)));
    card.append(
      row(note(w.name), Number.isFinite(w.remaining) && meter(w.remaining), title(amount)),
    );
    if (w.resetsAt)
      card.append(el("small", "right", date(w.resetsAt) + " · " + relative(w.resetsAt)));
  }
  if (a.error) card.append(el("small", "warn", a.error));
  if (a.asOf || a.readAt)
    card.append(note((a.asOf ? "缓存于 " : "读取于 ") + date(a.asOf || a.readAt)));
  return card;
}
function quota() {
  const result = [
    select(
      "filter",
      ["全部", "订阅", "余额"].map((k) => [k, k]),
    ),
  ];
  for (const g of state.groups) {
    if (app.filter !== "全部" && (app.filter === "余额") !== (g.kind === "balance")) continue;
    const count = g.accounts.length;
    const header = row(
      logo(g.provider),
      title(g.name),
      g.kind !== "balance" && note(g.plan),
      el("small", "badge", count),
    );
    const overview = el("div", "grid");
    for (const w of g.windows) {
      overview.append(
        el(
          "div",
          "",
          row(note(w.name), el("b", "push", pct(w.remaining))),
          meter(w.remaining),
          w.count !== count && note(w.count + " 个有效读数"),
        ),
      );
    }
    if (!g.windows.length) overview.append(title(g.value));
    const problems = g.accounts.filter((a) => a.error).length;
    const head = el(
      "div",
      "group",
      header,
      overview,
      problems > 0 && el("small", "warn", problems + " 个账号读取异常"),
    );
    result.push(fold(g.key, head, el("div", "", ...g.accounts.map(account)), count > 1));
  }
  if (result.length === 1) result.push(note(state.online ? "暂无可见额度" : "等待 Magpie 连接"));
  return result;
}
const metric = (label, value) => el("div", "metric", note(label), title(value));
function performanceCard(r, live) {
  const elapsed = live ? r.ms || Date.now() - Date.parse(r.time) : r.ms;
  return el(
    "article",
    "",
    row(note(live ? "生成中 · 估算" : "最近请求"), title(r.served || r.model)),
    el("div", "speed", speed(r.speed)),
    el(
      "div",
      "grid",
      metric("首字延迟", ms(live ? r.ttft : r.ttft_ms)),
      metric("总耗时", ms(elapsed)),
      metric("输出 Token", num(live ? r.estTok : r.output)),
      metric("缓存命中", pct(r.hit)),
    ),
  );
}
function usage() {
  const active = monitor.active || [];
  const cards = active.map((r) => performanceCard(r, true));
  if (!cards.length && monitor.rows?.length) cards.push(performanceCard(monitor.rows[0], false));
  cards.push(
    select("period", [
      ["today", "今日"],
      ["7d", "近 7 天"],
      ["30d", "近 30 天"],
    ]),
  );
  const s = monitor.stats;
  if (!s || monitor.period !== app.period) return [...cards, note("等待统计数据")];
  const total = s.input + s.output;
  cards.push(
    el(
      "article",
      "grid",
      metric("估算费用", money(s.cost)),
      metric("请求次数", num(s.calls)),
      metric("总 Token", num(total)),
      metric("输入（含缓存）", num(s.input)),
      metric("输出", num(s.output)),
      metric("缓存读取", num(s.cache_read)),
      metric("缓存命中", pct(s.hit)),
      metric("平均速度", speed(s.speed)),
    ),
  );
  if (s.unpriced) cards.push(note(num(s.unpriced) + " 次请求缺少价格"));
  cards.push(title("模型排行 · Token 占比"));
  for (const m of s.models) {
    const tokens = m.input + m.output;
    const share = total ? Math.round((tokens / total) * 1000) / 10 : 0;
    cards.push(
      el(
        "article",
        "",
        row(title(m.name), el("span", "push", pct(share))),
        meter(share),
        note(
          num(m.calls) +
            " 次 · " +
            num(tokens) +
            " Token · " +
            money(m.cost) +
            " · " +
            speed(m.speed),
        ),
      ),
    );
  }
  return cards;
}
function route(r) {
  if (!r) return note("暂无对应路由记录");
  const chain = el(
    "div",
    "chain",
    row(logo(r.provider), title(r.group || r.model), note(r.effort)),
    note(r.done ? "已结束 · " + (r.status || "—") : "进行中"),
  );
  for (const t of r.tries) {
    chain.append(
      row(
        el("span", t.status >= 400 ? "warn" : "green", t.status || "…"),
        title(t.model),
        note(t.effort),
        note(ms(t.ms)),
      ),
    );
    if (t.fail) chain.append(el("small", "warn", t.fail));
  }
  if (r.served) chain.append(note("实际响应 · " + r.served));
  if (r.error) chain.append(el("small", "warn", r.error));
  return chain;
}
function requests() {
  const active = monitor.active || [];
  const list = [title(active.length ? "实时路由" : "最近路由")];
  for (const r of active.length ? active : [monitor.latest]) list.push(el("article", "", route(r)));
  const rows = monitor.rows || [];
  list.push(title("最近请求 · " + rows.length));
  for (const r of rows) {
    const heading = el(
      "div",
      "",
      row(
        note(time(r.t)),
        title(r.served || r.model),
        el("b", r.status >= 400 ? "warn" : "green", r.canceled ? "取消" : r.status || "—"),
      ),
      note(
        [
          speed(r.speed),
          "首字 " + ms(r.ttft_ms),
          "缓存 " + pct(r.hit),
          r.route?.tries.length > 1 ? "已回退" : "",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    const details = el(
      "div",
      "chain",
      note("请求 · " + (r.req || r.model)),
      note("响应 · " + (r.served || r.model)),
      note([r.providerName || r.provider, r.providerAccount, r.effort].filter(Boolean).join(" · ")),
      note("耗时 " + ms(r.ms) + " · 估算费用 " + (r.priced ? money(r.cost) : "—")),
      note(
        "输入 " + num(r.input) + " · 输出 " + num(r.output) + " · 缓存读取 " + num(r.cache_read),
      ),
      r.error && el("small", "warn", r.error),
      route(r.route),
    );
    list.push(fold(r.route_id || r.t, heading, details));
  }
  return list;
}
function render() {
  const tick = monitor.active?.length && app.tab === "speed" ? 1000 : 60000;
  const view = JSON.stringify([
    app,
    state,
    { ...monitor, updated: null },
    Math.floor(Date.now() / tick),
    document.documentElement.className,
  ]);
  if (lastView === view) return;
  const scroll = document.scrollingElement.scrollTop;
  $("#online").textContent = state.online ? "● 在线" : "○ 离线";
  $("#online").className = state.online ? "green" : "";
  if (!$("#launch").disabled) $("#launch").textContent = state.online ? "打开" : "启动";
  $("#notice").textContent = [state.problem, ...(app.tab === "quota" ? [] : monitor.errors || [])]
    .filter(Boolean)
    .join(" · ");
  for (const b of document.querySelectorAll("[data-tab]"))
    b.classList.toggle("active", b.dataset.tab === app.tab);
  main.replaceChildren(...{ quota, speed: usage, routes: requests }[app.tab]());
  $("footer").textContent = "更新于 " + time(app.tab === "quota" ? state.updated : monitor.updated);
  document.scrollingElement.scrollTop = scroll;
  lastView = view;
}
async function update(force = false) {
  if (document.hidden && !force) return;
  if (running) {
    again = true;
    forceNext ||= force;
    return;
  }
  running = true;
  const { tab, period } = app;
  const quotas = tab === "quota";
  try {
    const next = await bridge.request(
      force && (quotas || !state.online) ? "refresh" : "state",
      undefined,
      { timeoutMs: 30000 },
    );
    state = next;
    if (!quotas) {
      const data = await bridge.request("monitor", {
        period: tab === "speed" ? period : null,
        force,
      });
      if (tab === app.tab && period === app.period)
        monitor = { ...data, period, updated: Date.now() };
    }
    render();
  } catch (e) {
    $("#notice").textContent = "读取失败，请重试 · " + e.message;
    lastView = "";
  } finally {
    running = false;
    if (again) {
      const next = forceNext;
      again = forceNext = false;
      await update(next);
    }
  }
}
for (const button of document.querySelectorAll("[data-tab]")) {
  button.onclick = () => {
    app.tab = button.dataset.tab;
    render();
    document.scrollingElement.scrollTop = 0;
    update();
  };
}
$("#refresh").onclick = async () => {
  const btn = $("#refresh");
  btn.disabled = true;
  btn.textContent = "…";
  try {
    await update(true);
  } finally {
    btn.disabled = false;
    btn.textContent = "↻";
  }
};
$("#launch").onclick = async () => {
  const btn = $("#launch");
  btn.disabled = true;
  btn.textContent = state.online ? "打开中" : "启动中";
  try {
    state = await bridge.request("open", undefined, { timeoutMs: 30000 });
    render();
  } catch {
    $("#notice").textContent = "启动失败，请检查 Magpie 安装位置";
  } finally {
    btn.disabled = false;
    btn.textContent = state.online ? "打开" : "启动";
  }
};
document.addEventListener("visibilitychange", () => update());
setInterval(() => update(), 1200);
update();
