import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";

export async function startWeb(program) {
  const key = randomBytes(32).toString("hex");
  const child = spawn(program, ["web", "--addr", "127.0.0.1:0", "--no-open"], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, MAGPIE_WEB_KEY: key },
  });
  const exited = once(child, "exit").catch(() => {});
  const alive = () => child.exitCode === null && child.signalCode === null;
  let port;
  try {
    port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Magpie Web 启动超时")), 15000);
      let output = "";
      function read(chunk) {
        output = (output + chunk).slice(-8192);
        const match = output.match(/magpie web on .*?http:\/\/127\.0\.0\.1:(\d+)\/\?k=([a-f0-9]{64})/);
        if (match && match[2] === key) {
          clearTimeout(timer);
          child.stdout.off("data", read);
          output = "";
          resolve(match[1]);
        }
      }
      child.stdout.on("data", read);
      exited.then(() => {
        clearTimeout(timer);
        reject(Error("Magpie Web 已退出"));
      });
    });
  } catch (error) {
    if (alive()) child.kill();
    throw error;
  }
  const origin = "http://127.0.0.1:" + port;
  function request(path, body, timeout = 23000) {
    if (!alive()) throw Error("Magpie Web 已退出");
    return fetch(origin + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      body,
      headers: { Cookie: "magpie_web_" + port + "=" + key, Origin: origin, "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
  }
  async function close() {
    if (!alive()) return;
    const timer = setTimeout(() => { if (alive()) child.kill(); }, 4000);
    try {
      await request("window/quit", "{}", 2000).catch(() => {});
      await exited;
    } finally {
      clearTimeout(timer);
    }
  }
  return { request, close, alive };
}
