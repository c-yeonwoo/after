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
const stuckPids = new Set();
async function sampleCpu() {
  const list = processes();
  const before = new Map(list.map((x) => [x.pid, threads(x.pid)]));
  await delay(3000);
  for (const { pid, type } of list) {
    const rows = [...threads(pid)]
      .map(([tid, now]) => ({
        tid,
        ...now,
        cpu: Math.round((now.ticks - (before.get(pid).get(tid)?.ticks ?? now.ticks)) / 3),
      }))
      .filter(
        (x) =>
          stuckPids.has(pid) ||
          x.tid === pid ||
          x.cpu >= 3 ||
          /Compositor|Viz|Raster/i.test(x.name),
      );
    console.log(
      `  proc ${type} ${pid}: ` +
        rows.map((x) => `${x.name}[${x.state} cpu=${x.cpu}% ${x.wchan}]`).join(" "),
    );
  }
}
const within = (promise, ms, fallback) =>
  Promise.race([Promise.resolve(promise).catch((e) => "error " + e.message), delay(ms, fallback)]);

async function finishTrace(cdp) {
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
  console.log(`  trace: ${events.length} events, ${Math.round(text.length / 1e6)} MB`);
  for (const [key, name] of names) {
    if (!/CrRendererMain|^Compositor$|VizCompositor|CrGpuMain/.test(name)) continue;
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
    const stuck = open.some((e) => last - e.ts > 4_000_000);
    if (!stuck && !/VizCompositor|CrGpuMain/.test(name)) continue;
    if (stuck) stuckPids.add(String(own[0].pid));
    const label = (e) =>
      `${e.name}@-${Math.round((last - e.ts) / 1000)}ms` +
      (e.dur === undefined ? "" : `/${Math.round(e.dur / 1000)}ms`);
    console.log(
      `  trace ${name} ${key} unfinished: ${open.slice(-15).map(label).join(" > ") || "-"}`,
    );
    console.log(
      `  trace ${name} ${key} last: ${own
        .slice(stuck ? -90 : -25)
        .map(label)
        .join(", ")}`,
    );
    const args = open.slice(-6).map((e) => JSON.stringify(e.args ?? {}).slice(0, 600));
    if (args.length) console.log(`  trace ${name} args: ${args.join(" | ")}`);
  }
}

let root;
export async function startWatch(browser) {
  if (process.env.DIAGNOSE_TRACE !== "1") return;
  root = await browser.newBrowserCDPSession();
  await root.send("Tracing.start", {
    transferMode: "ReturnAsStream",
    traceConfig: {
      recordMode: "recordContinuously",
      // Big enough that live pages do not overwrite the frozen one, small enough to parse.
      traceBufferSizeInKb: 110_000,
      includedCategories: [
        "toplevel",
        "blink",
        "cc",
        "viz",
        "devtools.timeline",
        "disabled-by-default-devtools.timeline",
      ],
    },
  });
}
export async function reportFreeze(contexts) {
  const answers = await Promise.all(
    contexts
      .flatMap((x) => x.pages())
      .map(async (page) => ({
        path: page.url().slice(0, 80),
        answer: await within(
          page.evaluate(() => "alive"),
          4000,
          "FROZEN",
        ),
      })),
  );
  const frozen = answers.filter((x) => x.answer === "FROZEN").map((x) => x.path);
  console.log(`DIAG frozen pages: ${frozen.join(", ") || "none"}`);
  if (!frozen.length) return;
  if (root) {
    await finishTrace(root).catch((x) => console.log("  trace error " + x.message));
    root = null;
  }
  await sampleCpu();
}
