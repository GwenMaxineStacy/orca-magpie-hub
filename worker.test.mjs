import test from "node:test";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { attachPanel, permitted } from "./bridge.mjs";
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs/promises";
import child from "node:child_process";
import { EventEmitter } from "node:events";
import activate, { aggregate, statusItems, statusSegments, deactivate } from "./worker.mjs";

test("五项额度压缩间距，保留 DS 完整金额、明细和独立告警色", () => {
  const items = ["GPT 70.1% 30.3%", "WB AI 100%", "AGY 87.9%", "百炼 8.5%", "DS ¥76.77"]
    .map((text, index) => ({
      text,
      tooltip: text + " · 点击刷新全部额度",
      tone: index === 2 || index === 3 ? "warning" : "neutral",
    }));
  const segments = statusSegments(items);
  assert.deepEqual(segments.map(item => item.text), ["GPT70.1% 30.3% WBAI100%", "AGY87.9% 百炼8.5%", "DS¥76.77"]);
  assert.deepEqual(segments.map(item => item.tone), ["neutral", "warning", "neutral"]);
  for (const item of items) assert.ok(segments.some(segment => segment.tooltip.includes(item.text)));
  assert.equal(statusSegments(items.slice(0, 4))[0].text, "GPT 70.1% 30.3%");
  const long = items.map(item => ({ ...item, tooltip: "x".repeat(200) + " · 点击刷新全部额度" }));
  const separate = statusSegments(long);
  assert.deepEqual(separate.map(item => item.text), ["GPT70.1% 30.3%", "WBAI100%", "AGY87.9%", "百炼8.5%", "DS¥76.77"]);
  assert.deepEqual(separate.map(item => item.tooltip), long.map(item => item.tooltip));
});

test("AGY 底栏和告警只取 Gemini 周额度", () => {
  const windows = [
    { name: "Gemini · 5h", remaining: 1 },
    { name: "Claude & GPT · 7d", remaining: 80 },
  ];
  const item = { provider: "agy-quota", kind: "subscription", name: "agy", windows };
  const current = () => statusItems({ groups: aggregate([item], []), online: true })[0];
  assert.equal(current().text, "AGY —");
  windows.push({ name: "Gemini · 7d", remaining: 83.5 });
  assert.equal(current().text, "AGY 83.5%");
  assert.equal(current().tone, "neutral");
  windows[2].remaining = 0;
  assert.equal(current().tone, "danger");
});

test("缓存图标只接受 Magpie 的只读图片路径", () => {
  const path = "icons/0123456789abcdef.svg";
  assert.equal(permitted(path, false), true);
  assert.equal(permitted(path, true), false);
  assert.equal(permitted(path + "?url=x", false), false);
  assert.equal(permitted("icons/../settings.json", false), false);
});

test("detail requests respect endpoint and method boundaries", () => {
  const reads = [
    "masking/sent?key=123", "plugins/search?q=a%26b", "usage/requests/content?id=1",
    "signin/abc-1", "groups/saved?period=today", "plugins/agents", "gateway/call?id=1",
  ];
  for (const path of reads) {
    assert.equal(permitted(path, false), true, path);
    assert.equal(permitted(path, true), false, path);
  }
  for (const path of ["agents-off", "sessions/reads"]) {
    assert.equal(permitted(path, true), true, path);
    assert.equal(permitted(path, false), true, path);
  }
  const writes = [
    "provider/key", "provider/save", "groups/save", "masking/values", "plugins/add",
    "signin/abc-1/callback", "groups/replay", "provider/models", "masking/preview",
  ];
  for (const path of writes) {
    assert.equal(permitted(path, true), true, path);
    assert.equal(permitted(path, false), false, path);
  }
  for (const path of ["window/quit", "plugins/../window/quit", "signin/export", "provider/key#fragment"]) {
    assert.equal(permitted(path, true), false, path);
    assert.equal(permitted(path, false), false, path);
  }
});

const account = (user, remaining, plan = "team") => ({
  provider: "codex",
  name: "ChatGPT",
  kind: "subscription",
  user,
  plan,
  windows: [
    { name: "5 hours", remaining },
    { name: "7 days", remaining: 85 },
  ],
});
const accounts = [account("a", 0), account("b", 99), account("c", 100, "free")];
const hidden = ["codex|c|plan"];
test("侧栏读取省略 undefined 字段，写入保留 JSON 请求体", async () => {
  const calls = [];
  const plugin = {
    async request(name, input) {
      assert.equal(name, "tray");
      assert.ok(input.id);
      const { id, ...payload } = input;
      assert.deepEqual(payload, JSON.parse(JSON.stringify(payload)), "input: Invalid input");
      calls.push(payload);
      return { status: 200, text: "{}" };
    },
  };
  const window = { orca: { plugin }, fetch, addEventListener() {} };
  const boot = await fs.readFile(new URL("./magpie/boot.js", import.meta.url), "utf8");
  runInNewContext(boot, {
    window, document: { addEventListener() {} }, crypto: webcrypto, Headers, Response, setInterval() {},
  });
  await window.fetch("api/state", { method: "GET", body: undefined });
  await window.fetch("api/usage/quotas");
  const body = JSON.stringify({ model: "demo" });
  await window.fetch("api/set", { method: "POST", body });
  assert.deepEqual(calls, [{ path: "state" }, { path: "usage/quotas" }, { path: "set", body }]);
});

test("跳转保留目标和编码参数，普通主窗口没有目标", async () => {
  const calls = [];
  const plugin = { async request(name, target) { calls.push([name, { ...target }]); } };
  const window = { orca: { plugin }, fetch, addEventListener() {} };
  const boot = await fs.readFile(new URL("./magpie/boot.js", import.meta.url), "utf8");
  runInNewContext(boot, {
    window, document: { addEventListener() {} }, crypto: webcrypto, URLSearchParams, Response, setInterval() {},
  });
  await window.fetch("api/window/main");
  const pages = [];
  window.openPanelPage = async target => {
    if (target.view === "settings") return false;
    pages.push({ ...target });
    return true;
  };
  await window.fetch("api/window/main?view=providers&edit=a%2Bb%26c");
  await window.fetch("api/window/main?view=usage&tab=requests&provider=x&computer=y");
  await window.fetch("api/window/main?view=groups&newgroup=demo%2Fabc");
  await window.fetch("api/window/main?view=plugins&q=test%2Bname");
  await window.fetch("api/window/main?view=masking&key=123");
  await window.fetch("api/window/main?view=gateway&connect=1");
  await window.fetch("api/window/main?view=settings");
  assert.deepEqual(pages, [
    { view: "providers", edit: "a+b&c" },
    { view: "usage", tab: "requests", provider: "x", computer: "y" },
    { view: "groups", newgroup: "demo/abc" },
    { view: "plugins", q: "test+name" },
    { view: "masking", key: "123" },
    { view: "gateway", connect: "1" },
  ]);
  assert.deepEqual(calls, [["open", {}], ["open", { view: "settings" }]]);
  window.openPanelPage = async () => { throw Error("模拟跳转失败"); };
  assert.equal((await window.fetch("api/window/main?view=plugins")).status, 502);
  assert.equal(calls.length, 2);
});

test("多个侧栏共享服务，分段读取路由，最后一个关闭才退出", async (t) => {
  const handlers = {};
  let starts = 0;
  let exits = 0;
  const text = JSON.stringify({ routes: [{ model: "路由".repeat(180000) }] });
  const stop = attachPanel({
    panels: { handle(name, fn) { handlers[name] = fn; } },
  }, "mock", async () => {
    starts++;
    return {
      alive: () => true,
      request: async () => new Response(JSON.stringify({
        routes: [{ model: "路由".repeat(180000), prompt: "private" }],
      })),
      close: async () => { exits++; },
    };
  });
  t.after(stop);
  const [first] = await Promise.all(["one", "two"].map(id =>
    handlers.tray({ id, path: "gateway/trace?after=0" })
  ));
  assert.equal(starts, 1);
  let { cursor } = first;
  await assert.rejects(handlers.tray({ id: "two", cursor }));
  let result = first.text;
  while (cursor) {
    const next = await handlers.tray({ id: "one", cursor });
    result += next.text;
    cursor = next.cursor;
  }
  assert.equal(result, text);
  await handlers.tray({ id: "one", action: "close" });
  assert.equal(exits, 0);
  await handlers.tray({ id: "two", action: "close" });
  assert.equal(exits, 1);
});
test("只隐藏选中的订阅卡，同套餐的其他账号仍可见", () => {
  const groups = aggregate([...accounts, account("d", 60, "free")], hidden);
  const free = groups.find((group) => group.plan === "free");
  assert.deepEqual(free.accounts.map((item) => item.user), ["d"]);
});
test("隐藏账号先过滤，同订阅各周期各自平均，保留零值", () => {
  const groups = aggregate(accounts, hidden);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].accounts.length, 2);
  assert.deepEqual(
    groups[0].windows.map((w) => w.remaining),
    [49.5, 85],
  );
  assert.equal(aggregate(accounts, []).length, 2);
  assert.equal(statusItems({ groups, online: true })[0].text, "GPT 49.5% 85%");
});
test("GPT 独立显示各周期，周额度耗尽时提示，缺失时省略", () => {
  const item = account("a", 80);
  const status = () => statusItems({ groups: aggregate([item], []), online: true })[0];
  item.windows[1].remaining = 0;
  item.windows.reverse();
  assert.equal(status().text, "GPT 80% 0%");
  assert.equal(status().tone, "danger");
  item.windows.pop();
  assert.equal(status().text, "GPT 0%");
  item.windows = [{ name: "5 hours", remaining: 80 }];
  assert.equal(status().text, "GPT 80%");
});
test("可见的 GPT 套餐分别标名，同档账号按周期汇总", () => {
  const data = ["go", "plus", "team", "prolite", "pro", "promax"].map(
    (plan, i) => account(plan, 10 * (i + 1), plan),
  );
  data.push(account("second", 60, "plus"));
  const items = statusItems({ groups: aggregate(data, []), online: true });
  assert.deepEqual(items.map((item) => item.text), [
    "GPT Go 10% 85%",
    "GPT Plus 40% 85%",
    "GPT Team 30% 85%",
    "Pro10x 40% 85%",
    "Pro20x 50% 85%",
    "Pro50x 60% 85%",
  ]);
});
test("按供应商 ID 简写，未知和自定义来源显示全名", () => {
  const data = [
    { provider: "openrouter", name: "OpenRouter" },
    { provider: "custom-1", name: "我的模型服务" },
    { provider: "constructor", name: "Custom Provider" },
  ].map((entry) => ({ ...entry, kind: "balance", balance: "¥2" }));
  const items = statusItems({ groups: aggregate(data, []), online: true });
  assert.deepEqual(items.map((item) => item.text), ["OR ¥2", "我的模型服务 ¥2", "Custom Provider ¥2"]);
});
test("来源独立，缺失读数和错误不会变成零", () => {
  const groups = aggregate(
    [
      account("a", 80),
      { ...account("b", 0), error: "offline" },
      { provider: "deepseek", name: "DeepSeek", kind: "balance", balance: "¥30" },
      { provider: "kimi", name: "Kimi", kind: "balance", balance: "¥2" },
    ],
    [],
  );
  assert.deepEqual(
    groups.map((g) => g.value),
    ["80%", "¥30", "¥2"],
  );
  assert.equal(statusItems({ groups: [...groups, ...groups, ...groups], online: true }).length, 8);
});
test("模拟 Worker 启动、合并刷新和离线恢复", async (t) => {
  const actions = {},
    items = {},
    urls = [];
  t.mock.method(fs, "readFile", async () => JSON.stringify({ usageCardsHidden: hidden }));
  t.mock.method(child, "execFile", (...args) => args.at(-1)(new Error("mock")));
  syncBuiltinESMExports();
  t.after(() => {
    deactivate();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  let failure = "";
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(url);
    if (failure && url.endsWith(failure)) throw Error("mock timeout");
    return Response.json({
      name: "magpie",
      data: accounts,
      models: [],
    });
  });
  activate({
    commands: { register: (k, handler) => (actions.click = handler) },
    panels: { handle: (k, handler) => (actions[k] = handler) },
    host: {
      call: async (k, v) => {
        items[v.id] = v;
      },
    },
    log: () => {},
  });
  const state = await actions.state();
  const launches = [];
  t.mock.method(child, "spawn", (_program, args) => {
    launches.push(args);
    const process = new EventEmitter();
    process.unref = () => {};
    queueMicrotask(() => process.emit("spawn"));
    return process;
  });
  syncBuiltinESMExports();
  await Promise.all([actions.open(), actions.open({ view: "routing" }), actions.open({ view: "groups" })]);
  assert.ok((await actions.open({ view: "--help" })).error);
  assert.ok((await actions.open({ view: "providers", edit: "a+b&c" })).warning);
  assert.deepEqual(launches, [["gui"], ["gui", "routing"], ["gui", "groups"], ["gui", "providers"]]);
  assert.equal(state.groups.length, 1);
  assert.equal(Object.values(items).filter((v) => v.visible).length, 1);
  await Promise.all([actions.click(), actions.refresh(), actions.refresh()]);
  assert.equal(urls.filter((url) => url.endsWith("/quotas")).length, 1);
  assert.equal(urls.filter((url) => url.endsWith("?kept=1")).length, 1);
  assert.equal((await actions.tray({ id: "demo", path: "window/quit", body: "{}" })).status, 403);
  failure = "/quotas";
  const partial = await actions.refresh();
  assert(partial.online);
  assert.match(partial.problem, /上次读数/);
  assert.equal(partial.groups[0].value, "49.5%");
  failure = "/api/hello";
  assert.equal((await actions.refresh()).online, false);
  failure = "";
  assert.equal((await actions.refresh()).problem, "");
});
