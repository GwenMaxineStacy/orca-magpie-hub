import test from "node:test";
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
test("模拟 Worker 启动、合并刷新、路由关联及脱敏", async (t) => {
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
      routes: [
        { id: "r", done: true, prompt: "secret text", tries: [{ status: 429 }, { status: 200 }] },
      ],
      rows: [
        { route_id: "r", out: 100, in: 10, cache_read: 90, ttft_ms: 1000, ms: 3000, status: 200 },
      ],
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
  const monitor = await actions.monitor({ period: "7d" });
  assert.equal(monitor.rows[0].route.tries.length, 2);
  assert.equal(monitor.rows[0].speed, 50);
  assert.equal(monitor.rows[0].hit, 90);
  assert(!JSON.stringify(monitor).includes("secret text"));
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
