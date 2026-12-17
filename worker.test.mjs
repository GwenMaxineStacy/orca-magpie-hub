import test from "node:test";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { attachPanel } from "./bridge.mjs";
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs/promises";
import child from "node:child_process";
import activate, { aggregate, statusItems, deactivate } from "./worker.mjs";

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
  assert.equal(statusItems({ groups, online: true })[0].text, "GPT 49.5%");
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
