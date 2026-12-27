// Temporary: reproduce the frozen reason sheet on the CI runner. Not for main.
import { readFileSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const linux = process.platform === "linux";
const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
const processes = () =>
  linux
    ? readdirSync("/proc")
        .filter((x) => /^\d+$/.test(x))
        .map((pid) => ({ pid, cmd: read(`/proc/${pid}/cmdline`) }))
        .filter((x) => x.cmd.includes("headless_shell") || x.cmd.includes("headless-shell"))
        .map((x) => ({ pid: x.pid, type: x.cmd.match(/--type=([\w-]+)/)?.[1] ?? "browser" }))
    : [];
const renderers = () =>
  new Set(
    processes()
      .filter((x) => x.type === "renderer")
      .map((x) => x.pid),
  );
function threads(pid) {
  let ids = [];
  try {
    ids = readdirSync(`/proc/${pid}/task`);
  } catch {
    return new Map();
  }
  return new Map(
    ids.map((tid) => {
      const stat = read(`/proc/${pid}/task/${tid}/stat`);
      const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return [
        tid,
        {
          name: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")),
          state: rest[0],
          ticks: Number(rest[11]) + Number(rest[12]),
          wchan: read(`/proc/${pid}/task/${tid}/wchan`),
        },
      ];
    }),
  );
}
async function sampleCpu(ours) {
  const list = processes();
  const before = new Map(list.map((x) => [x.pid, threads(x.pid)]));
  await delay(3000);
  for (const { pid, type } of list) {
    if (type === "renderer" && !ours.has(pid)) continue;
    const rows = [...threads(pid)]
      .map(([tid, now]) => ({
        tid,
        ...now,
        cpu: Math.round((now.ticks - (before.get(pid).get(tid)?.ticks ?? now.ticks)) / 3),
      }))
      .filter((x) => x.tid === pid || x.cpu >= 3 || /Compositor|Viz|Raster/i.test(x.name));
    console.log(
      `  proc ${type} ${pid}: ` +
        rows.map((x) => `${x.name}[${x.state} cpu=${x.cpu}% ${x.wchan}]`).join(" "),
    );
  }
}
const within = (promise, ms, fallback) =>
  Promise.race([Promise.resolve(promise).catch((e) => "error " + e.message), delay(ms, fallback)]);

async function finishTrace(cdp, ours) {
  const done = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
  await within(cdp.send("Tracing.end"), 5000);
  const result = await within(done, 25000, null);
  if (!result?.stream) return console.log("  trace: no data returned");
  let text = "";
  for (;;) {
    const part = await cdp.send("IO.read", { handle: result.stream, size: 1 << 20 });
    text += part.base64Encoded ? Buffer.from(part.data, "base64").toString("utf8") : part.data;
    if (part.eof) break;
  }
  const events = JSON.parse(text).traceEvents;
  const names = new Map(
    events.filter((e) => e.name === "thread_name").map((e) => [`${e.pid}/${e.tid}`, e.args.name]),
  );
  const last = events.reduce((max, e) => Math.max(max, e.ts ?? 0), 0);
  console.log(`  trace: ${events.length} events`);
  for (const [key, name] of names) {
    const [pid] = key.split("/");
    const watched = /CrRendererMain|^Compositor$/.test(name) && ours.has(pid);
    if (!watched && !/VizCompositor|CrGpuMain/.test(name)) continue;
    const own = events
      .filter((e) => `${e.pid}/${e.tid}` === key && e.ph !== "M")
      .sort((x, y) => x.ts - y.ts);
    if (!own.length) continue;
    const open = [];
    for (const e of own) {
      if (e.ph === "B") open.push(e);
      else if (e.ph === "E") open.pop();
      else if (e.ph === "X" && (e.dur === undefined || e.ts + e.dur >= last - 1000)) open.push(e);
    }
    const label = (e) =>
      `${e.name}@-${Math.round((last - e.ts) / 1000)}ms` +
      (e.dur === undefined ? "" : `/${Math.round(e.dur / 1000)}ms`);
    console.log(
      `  trace ${name} ${key} unfinished: ${open.slice(-15).map(label).join(" > ") || "-"}`,
    );
    console.log(`  trace ${name} ${key} last: ${own.slice(-30).map(label).join(", ")}`);
    const args = open.slice(-6).map((e) => JSON.stringify(e.args ?? {}).slice(0, 600));
    if (args.length) console.log(`  trace ${name} args: ${args.join(" | ")}`);
  }
}

export async function diagnoseIntroFreeze({ browser, pageFor, login, person, base, sql }) {
  const minutes = Number(process.env.DIAGNOSE_MINUTES ?? 10);
  const start = Date.now();
  const arms = ["base", "reduce", "wait"];
  const tally = Object.fromEntries(arms.map((x) => [x, { opened: 0, frozen: 0, other: 0 }]));
  const root = await browser.newBrowserCDPSession();
  let page, cdp, ours, tracing;
  let stacks = [];
  let logs = [];
  async function fresh() {
    const known = renderers();
    page = await pageFor();
    logs = [];
    page.on("console", (m) => logs.push(`${m.type()}: ${m.text().slice(0, 200)}`));
    page.on("pageerror", (e) => logs.push(`pageerror: ${e.message.slice(0, 300)}`));
    await login(page, person);
    cdp = await page.context().newCDPSession(page);
    cdp.on("Debugger.paused", (event) =>
      stacks.push(
        event.callFrames
          .slice(0, 25)
          .map(
            (x) =>
              `${x.functionName || "?"} ${x.url.split("/").slice(-2).join("/")}:${x.location.lineNumber}`,
          ),
      ),
    );
    // Must be on before a hang; afterwards only pause reaches a busy main thread.
    await cdp.send("Debugger.enable");
    ours = new Set([...renderers()].filter((pid) => !known.has(pid)));
  }
  await fresh();
  if (linux) console.log("DIAG gdb: " + (read("/usr/bin/gdb") ? "yes" : "no"));
  for (let i = 0; Date.now() - start < minutes * 60000; i++) {
    const total = Object.values(tally).reduce((n, x) => n + x.frozen, 0);
    if (total >= 6) break;
    if (!tracing && (total >= 2 || Date.now() - start > minutes * 30000)) {
      await root.send("Tracing.start", {
        transferMode: "ReturnAsStream",
        traceConfig: {
          recordMode: "recordContinuously",
          includedCategories: [
            "toplevel",
            "blink",
            "cc",
            "viz",
            "v8",
            "input",
            "devtools.timeline",
            "disabled-by-default-devtools.timeline",
          ],
        },
      });
      tracing = true;
    }
    const arm = arms[i % arms.length];
    sql(`delete from intro_reason_reactions where reader_id='${person.id}'`);
    let step = "goto";
    try {
      await page.emulateMedia({ reducedMotion: arm === "reduce" ? "reduce" : "no-preference" });
      await page.goto(base + "/intro");
      step = "open";
      await page
        .getByRole("button", { name: /소개 이유 자세히/ })
        .first()
        .click();
      tally[arm].opened += 1;
      const button = page
        .getByRole("dialog")
        .getByRole("button", { name: "와닿았어요", exact: true });
      await button.waitFor();
      if (arm === "wait") await delay(700);
      step = "react";
      await button.click({ timeout: 6000 });
    } catch (e) {
      const at = Math.round((Date.now() - start) / 1000);
      const alive = await within(
        page.evaluate(() => "alive"),
        5000,
        "FROZEN",
      );
      console.log(
        `DIAG ${arm} #${i} ${at}s at ${step}: ${alive} tracing=${Boolean(tracing)} | ${e.message.replace(/\s+/g, " ").slice(0, 300)}`,
      );
      if (alive === "FROZEN") {
        tally[arm].frozen += 1;
        stacks = [];
        cdp.send("Debugger.pause").catch(() => {});
        await sampleCpu(ours);
        await delay(1000);
        console.log(
          "  js stack: " +
            (stacks.length ? stacks[0].join(" < ") : "none (not running JavaScript)"),
        );
        console.log("  console: " + logs.slice(-8).join(" || "));
        if (tracing) {
          await finishTrace(root, ours).catch((x) => console.log("  trace error " + x.message));
          tracing = false;
        }
      } else tally[arm].other += 1;
      if (linux)
        for (const pid of ours) {
          try {
            process.kill(Number(pid), "SIGKILL");
          } catch {
            // Already gone.
          }
        }
      await within(page.context().close(), 4000);
      await fresh();
    }
    if (i % 60 === 59) console.log(`DIAG progress ${i + 1} ${JSON.stringify(tally)}`);
  }
  console.log("DIAG result " + JSON.stringify(tally));
}
