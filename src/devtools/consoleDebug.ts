// The debugger's typed commands in DevTools' Console: the same words as wpmu's /devtools, sent over
// the debug protocol like the Sources panel's buttons, so both show the same breakpoints and pause.
import {
  proto,
  targetOf,
  type Breakpoint,
  type ContextInfo,
  type Location,
  type Script,
} from "./proto";
import {
  consoleLine,
  markUsed,
  switchTarget,
  takeEvent,
  useDebug,
} from "./debugStore";
import { errText } from "./errtext";

const COMMAND =
  /^\/(?:devtools|developertools)\s+(contexts|scripts|breaks|break|log|unbreak|cont|continue|step|next|out|pause|stop|trace)(?:\s+(.*))?$/i;

type NewBreakpoint = Record<string, unknown>;

/** Reads "break" and "log" arguments: [-x ctx] <script>:<line> | -m macro | -c command | -f function,
 * then [if condition], and for log the message (after "--" when there is a condition). */
export function parseBreak(log: boolean, args: string): NewBreakpoint {
  const b: NewBreakpoint = { enabled: true };
  let s = args.trim();
  const word = (): string => {
    const m = /^(\S*)\s*([\s\S]*)$/.exec(s)!;
    s = m[2];
    return m[1];
  };
  let target = word();
  if (target === "-x") {
    b.ctx = word();
    target = word();
  }
  if (target === "-m" || target === "-c" || target === "-f") {
    const name = word();
    if (!name) throw new Error(`${target} needs a name`);
    if (target === "-m") b.tfMacro = { name };
    else if (target === "-c") b.tfCommand = { name: name.replace(/^\//, "") };
    else b.function = { lang: "lua", name };
  } else {
    const m = /^(.+):(\d+)$/.exec(target);
    if (!m || +m[2] < 1)
      throw new Error(
        "give <script>:<line> (see /devtools scripts), or -m, -c, -f and a name",
      );
    const script = m[1];
    b.location = script.startsWith("tf:macro/")
      ? { script, row: +m[2] - 1 }
      : { script, line: +m[2] };
  }
  if (s.startsWith("if ")) {
    const [cond, ...msg] = s.slice(3).split(" -- ");
    b.condition = cond.trim();
    s = msg.join(" -- ").trim();
  }
  if (log) {
    if (!s) throw new Error("a logpoint needs a message");
    b.logMessage = s;
  } else if (s) throw new Error(`unexpected "${s}" (conditions start with if)`);
  return b;
}

const where = (l: Location): string =>
  l.row !== undefined
    ? `${l.script} statement ${l.row + 1}`
    : `${l.script}:${l.line}`;

function describe(b: Breakpoint): string {
  const what = b.location
    ? where(b.location)
    : b.tfMacro
      ? `TF macro ${b.tfMacro.name}`
      : b.tfCommand
        ? `TF command /${b.tfCommand.name}`
        : b.function
          ? `${b.function.lang} function ${b.function.name}`
          : "";
  return `${b.id} ${what}${b.condition ? ` if ${b.condition}` : ""}${b.logMessage ? ` log "${b.logMessage}"` : ""}`;
}

async function run(verb: string, rest: string, world: string): Promise<void> {
  // the Sources panel's feed, whether or not it was opened yet
  proto.onEvent(takeEvent);
  markUsed(); // closing DevTools releases what these set
  const target = targetOf(world);
  await switchTarget(target);
  const call = <T>(method: string, params?: unknown): Promise<T> =>
    proto.call<T>(target, method, params);
  const contexts = async (): Promise<ContextInfo[]> =>
    (await call<ContextInfo[]>("Context.list")) ?? [];
  const paused = async (): Promise<string[]> =>
    (await contexts()).filter((c) => c.paused).map((c) => c.id);
  switch (verb) {
    case "contexts":
      for (const c of await contexts())
        consoleLine(`${c.id}  ${c.state}  ${c.langs.join(",")}`);
      return;
    case "scripts":
      for (const c of rest ? [rest] : (await contexts()).map((x) => x.id))
        for (const x of (await call<Script[]>("Debugger.listScripts", {
          ctx: c,
        })) ?? [])
          consoleLine(`${x.id}  ${c}`);
      return;
    case "break":
    case "log": {
      const r = await call<{ breakpoint: Breakpoint }>(
        "Debugger.setBreakpoint",
        parseBreak(verb === "log", rest),
      );
      consoleLine(describe(r.breakpoint));
      return;
    }
    case "breaks": {
      const bps = (await call<Breakpoint[]>("Debugger.listBreakpoints")) ?? [];
      if (!bps.length) consoleLine("No breakpoints.");
      for (const b of bps) consoleLine(describe(b));
      return;
    }
    case "unbreak":
      await call("Debugger.removeBreakpoint", { id: rest || "*" });
      consoleLine(rest ? `Removed ${rest}.` : "Removed every breakpoint.");
      return;
    case "pause": {
      const ctx = rest || useDebug.getState().ctx || "tf";
      await call("Debugger.pause", { ctx });
      consoleLine(`${ctx} will pause at the next place it can.`);
      return;
    }
    case "stop": {
      let n = 0;
      for (const ctx of rest ? [rest] : await paused())
        n += (await call<{ stopped: number }>("Debugger.stopScript", { ctx }))
          .stopped;
      consoleLine(`Stopped ${n} script run(s).`);
      return;
    }
    case "trace": {
      const [on, ...kinds] = rest.split(/[\s,]+/).filter(Boolean);
      if (on === "on") {
        await call("Trace.start", { kinds });
        useDebug.setState({ tracing: true, traceNote: "" });
        consoleLine(
          "Tracing; the calls show in Sources, Trace. /devtools trace off stops.",
        );
      } else if (on === "off") {
        await call("Trace.stop");
        useDebug.setState({ tracing: false });
        consoleLine("Trace off.");
      } else consoleLine("Usage: /devtools trace on [kinds] | off", "error");
      return;
    }
    default: {
      // cont, step, next, out
      const ctx = rest || (await paused())[0];
      if (!ctx) {
        consoleLine("Nothing is paused.");
        return;
      }
      const method =
        { step: "stepInto", next: "stepOver", out: "stepOut" }[verb] ??
        "resume";
      await call(`Debugger.${method}`, { ctx });
    }
  }
}

/** Runs a Console line that is a debugger command; false when it is not one. */
export function debuggerCommand(line: string, world: string): boolean {
  const m = COMMAND.exec(line);
  if (!m) return false;
  const verb = m[1].toLowerCase();
  consoleLine(`› ${line}`);
  run(verb, (m[2] ?? "").trim(), world).catch((e: unknown) =>
    consoleLine(`${verb}: ${errText(e)}`, "error"),
  );
  return true;
}
