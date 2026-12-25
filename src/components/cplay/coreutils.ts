import { basename, type FileSystem, FsError, type FsNode } from "./vfs";

export interface Io {
  stdin: string | null;
  tty: boolean;
  out: (text: string) => void;
  err: (text: string) => void;
}

export interface ShellContext {
  fs: FileSystem;
  env: Map<string, string>;
  history: string[];
}

type Builtin = (args: string[], io: Io, ctx: ShellContext) => number | Promise<number>;

export const COMPILERS = ["cc", "gcc", "clang"];

interface Flags {
  set: Set<string>;
  rest: string[];
}

function parseFlags(cmd: string, args: string[], allowed: string, io: Io): Flags | null {
  const set = new Set<string>();
  const rest: string[] = [];
  let done = false;
  for (const arg of args) {
    if (done || arg === "-" || !arg.startsWith("-")) rest.push(arg);
    else if (arg === "--") done = true;
    else {
      for (const f of arg.slice(1)) {
        if (!allowed.includes(f)) {
          io.err(`${cmd}: invalid option -- '${f}'\n`);
          return null;
        }
        set.add(f);
      }
    }
  }
  return { set, rest };
}

function report(io: Io, cmd: string, path: string, error: FsError): number {
  io.err(`${cmd}: ${path}: ${error.message}\n`);
  return 1;
}

interface Inputs {
  texts: [string, string][];
  status: number;
}

function readInputs(cmd: string, files: string[], io: Io, fs: FileSystem): Inputs {
  if (!files.length) return { texts: [["", io.stdin ?? ""]], status: 0 };
  const texts: [string, string][] = [];
  let status = 0;
  for (const file of files) {
    try {
      texts.push([file, file === "-" ? (io.stdin ?? "") : fs.readText(fs.resolve(file))]);
    } catch (error) {
      if (!(error instanceof FsError)) throw error;
      status = report(io, cmd, file, error);
    }
  }
  return { texts, status };
}

function lines(text: string): string[] {
  if (!text) return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

function outLines(io: Io, rows: string[]) {
  if (rows.length) io.out(`${rows.join("\n")}\n`);
}

function lineCount(args: string[]): { n: number; rest: string[] } | null {
  let n = 10;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let value: string | undefined;
    if (arg === "-n") value = args[++i];
    else if (arg.startsWith("-n")) value = arg.slice(2);
    else if (/^-\d+$/u.test(arg)) value = arg.slice(1);
    else {
      rest.push(arg);
      continue;
    }
    if (value === undefined || !/^\d+$/u.test(value)) return null;
    n = Number(value);
  }
  return { n, rest };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad2 = (n: number) => String(n).padStart(2, "0");

function longEntry(fs: FileSystem, abs: string, node: FsNode, name: string): string {
  const mode = node.kind === "dir" ? "drwxr-xr-x" : node.exec ? "-rwxr-xr-x" : "-rw-r--r--";
  const t = node.mtime;
  const size = String(node.kind === "dir" ? 64 : fs.size(abs)).padStart(6);
  return `${mode}  1 guest  guest ${size} ${MONTHS[t.getMonth()]} ${String(t.getDate()).padStart(2)} ${pad2(t.getHours())}:${pad2(t.getMinutes())} ${name}`;
}

function styledName(name: string, node: FsNode, io: Io, classify: boolean): string {
  const suffix = classify ? (node.kind === "dir" ? "/" : node.exec ? "*" : "") : "";
  if (!io.tty) return name + suffix;
  if (node.kind === "dir") return `\x1b[1;34m${name}\x1b[0m${suffix}`;
  return node.exec ? `\x1b[1;32m${name}\x1b[0m${suffix}` : name + suffix;
}

function child(dir: string, name: string): string {
  return dir === "/" ? `/${name}` : `${dir}/${name}`;
}

function destination(fs: FileSystem, src: string, dest: string): string {
  const abs = fs.resolve(dest);
  return fs.stat(abs)?.kind === "dir" ? child(abs, basename(fs.resolve(src))) : abs;
}

function transfer(cmd: "mv" | "cp", args: string[], io: Io, fs: FileSystem): number {
  const flags = parseFlags(cmd, args, cmd === "cp" ? "rRf" : "f", io);
  if (!flags) return 1;
  const { set, rest } = flags;
  if (rest.length < 2) {
    io.err(`${cmd}: missing ${rest.length ? "destination file operand after '" + rest[0] + "'" : "file operand"}\n`);
    return 1;
  }
  const dest = rest[rest.length - 1];
  const sources = rest.slice(0, -1);
  if (sources.length > 1 && fs.stat(fs.resolve(dest))?.kind !== "dir") {
    io.err(`${cmd}: target '${dest}' is not a directory\n`);
    return 1;
  }
  let status = 0;
  for (const src of sources) {
    const abs = fs.resolve(src);
    try {
      const node = fs.stat(abs);
      if (!node) throw new FsError("No such file or directory");
      if (cmd === "cp" && node.kind === "dir" && !set.has("r") && !set.has("R")) {
        io.err(`cp: -r not specified; omitting directory '${src}'\n`);
        status = 1;
        continue;
      }
      if (cmd === "mv") fs.move(abs, destination(fs, src, dest));
      else fs.copy(abs, destination(fs, src, dest));
    } catch (error) {
      if (!(error instanceof FsError)) throw error;
      status = report(io, cmd, src, error);
    }
  }
  return status;
}

function formatDate(d: Date): string {
  const zone = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "";
  const day = d.toLocaleDateString("en-US", { weekday: "short" });
  return `${day} ${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())} ${zone} ${d.getFullYear()}`;
}

function unescape(text: string): string {
  return text.replace(/\\(n|t|\\|0|e)/gu, (_, c: string) => ({ n: "\n", t: "\t", "\\": "\\", "0": "", e: "\x1b" })[c] ?? c);
}

export const BUILTINS = {
  ls(args, io, { fs }) {
    const flags = parseFlags("ls", args, "alF1A", io);
    if (!flags) return 2;
    const { set, rest } = flags;
    const long = set.has("l");
    const classify = set.has("F");
    const showHidden = set.has("a") || set.has("A");
    const print = (entries: [string, string, FsNode][]) => {
      if (long) outLines(io, entries.map(([name, abs, node]) => longEntry(fs, abs, node, styledName(name, node, io, classify))));
      else if (entries.length) {
        const names = entries.map(([name, , node]) => styledName(name, node, io, classify));
        io.out(`${names.join(io.tty && !set.has("1") ? "  " : "\n")}\n`);
      }
    };
    let status = 0;
    const files: [string, string, FsNode][] = [];
    const dirs: [string, string][] = [];
    for (const target of rest.length ? rest : ["."]) {
      const abs = fs.resolve(target);
      const node = fs.stat(abs);
      if (!node) {
        io.err(`ls: cannot access '${target}': No such file or directory\n`);
        status = 2;
      } else if (node.kind === "dir") dirs.push([target, abs]);
      else files.push([target, abs, node]);
    }
    print(files);
    dirs.forEach(([target, abs], i) => {
      if (rest.length > 1) io.out(`${files.length || i ? "\n" : ""}${target}:\n`);
      const names = fs.list(abs).filter((name) => showHidden || !name.startsWith("."));
      const entries: [string, string, FsNode][] = names.map((name) => [name, child(abs, name), fs.stat(child(abs, name))!]);
      if (set.has("a")) entries.unshift([".", abs, fs.stat(abs)!], ["..", fs.resolve(`${abs}/..`), fs.stat(fs.resolve(`${abs}/..`))!]);
      if (long) io.out(`total ${entries.length}\n`);
      print(entries);
    });
    return status;
  },

  cat(args, io, { fs }) {
    const flags = parseFlags("cat", args, "n", io);
    if (!flags) return 1;
    const { texts, status } = readInputs("cat", flags.rest, io, fs);
    const text = texts.map(([, t]) => t).join("");
    if (flags.set.has("n")) outLines(io, lines(text).map((line, i) => `${String(i + 1).padStart(6)}\t${line}`));
    else io.out(text);
    return status;
  },

  echo(args, io) {
    let newline = true;
    let escapes = false;
    let i = 0;
    for (; i < args.length && /^-[neE]+$/u.test(args[i]); i++) {
      if (args[i].includes("n")) newline = false;
      if (args[i].includes("e")) escapes = true;
    }
    const text = args.slice(i).join(" ");
    io.out((escapes ? unescape(text) : text) + (newline ? "\n" : ""));
    return 0;
  },

  printf(args, io) {
    if (!args.length) {
      io.err("printf: usage: printf format [arguments]\n");
      return 2;
    }
    const [format, ...values] = args;
    let next = 0;
    do {
      io.out(unescape(format).replace(/%([sd%])/gu, (_, f: string) => {
        if (f === "%") return "%";
        const value = values[next++] ?? "";
        return f === "d" ? String(Math.trunc(Number(value)) || 0) : value;
      }));
    } while (next > 0 && next < values.length);
    return 0;
  },

  touch(args, io, { fs }) {
    if (!args.length) {
      io.err("touch: missing file operand\n");
      return 1;
    }
    let status = 0;
    for (const file of args) {
      try {
        fs.touch(fs.resolve(file));
      } catch (error) {
        if (!(error instanceof FsError)) throw error;
        status = report(io, "touch", file, error);
      }
    }
    return status;
  },

  mkdir(args, io, { fs }) {
    const flags = parseFlags("mkdir", args, "p", io);
    if (!flags) return 1;
    if (!flags.rest.length) {
      io.err("mkdir: missing operand\n");
      return 1;
    }
    let status = 0;
    for (const dir of flags.rest) {
      const abs = fs.resolve(dir);
      try {
        if (!flags.set.has("p")) fs.mkdir(abs);
        else {
          let path = "";
          for (const part of abs.split("/").filter(Boolean)) {
            path += `/${part}`;
            const node = fs.stat(path);
            if (!node) fs.mkdir(path);
            else if (node.kind !== "dir") throw new FsError("Not a directory");
          }
        }
      } catch (error) {
        if (!(error instanceof FsError)) throw error;
        status = report(io, "mkdir", dir, error);
      }
    }
    return status;
  },

  rmdir(args, io, { fs }) {
    let status = 0;
    for (const dir of args) {
      try {
        fs.rmdir(fs.resolve(dir));
      } catch (error) {
        if (!(error instanceof FsError)) throw error;
        status = report(io, "rmdir", dir, error);
      }
    }
    return status;
  },

  rm(args, io, { fs }) {
    const flags = parseFlags("rm", args, "rRfvi", io);
    if (!flags) return 1;
    const { set, rest } = flags;
    const force = set.has("f");
    if (!rest.length && !force) {
      io.err("rm: missing operand\n");
      return 1;
    }
    let status = 0;
    for (const file of rest) {
      const abs = fs.resolve(file);
      if (force && !fs.stat(abs)) continue;
      try {
        fs.remove(abs, set.has("r") || set.has("R"));
      } catch (error) {
        if (!(error instanceof FsError)) throw error;
        status = report(io, "rm", file, error);
      }
    }
    return status;
  },

  mv: (args, io, { fs }) => transfer("mv", args, io, fs),
  cp: (args, io, { fs }) => transfer("cp", args, io, fs),

  chmod(args, io, { fs }) {
    const [mode, ...files] = args;
    if (!mode || !files.length) {
      io.err("chmod: missing operand\n");
      return 1;
    }
    let exec: boolean;
    if (/^[0-7]{3,4}$/u.test(mode)) exec = (Number(mode[mode.length - 3]) & 1) === 1;
    else if (/^[ugoa]*[+-=][rwx]+$/u.test(mode)) exec = mode.includes("x") ? !mode.includes("-") : false;
    else {
      io.err(`chmod: invalid mode: '${mode}'\n`);
      return 1;
    }
    let status = 0;
    for (const file of files) {
      const node = fs.stat(fs.resolve(file));
      if (!node) status = report(io, "chmod", file, new FsError("No such file or directory"));
      else if (node.kind === "file") node.exec = exec;
    }
    return status;
  },

  pwd(_args, io, { fs }) {
    io.out(`${fs.cwd}\n`);
    return 0;
  },

  cd(args, io, { fs, env }) {
    const target = args[0] === "-" ? (env.get("OLDPWD") ?? fs.cwd) : (args[0] ?? env.get("HOME") ?? "/");
    const abs = fs.resolve(target);
    const node = fs.stat(abs);
    if (!node) return report(io, "cd", target, new FsError("No such file or directory"));
    if (node.kind !== "dir") return report(io, "cd", target, new FsError("Not a directory"));
    env.set("OLDPWD", fs.cwd);
    fs.cwd = abs;
    env.set("PWD", abs);
    if (args[0] === "-") io.out(`${abs}\n`);
    return 0;
  },

  head(args, io, { fs }) {
    const parsed = lineCount(args);
    if (!parsed) {
      io.err("head: invalid number of lines\n");
      return 1;
    }
    const { texts, status } = readInputs("head", parsed.rest, io, fs);
    texts.forEach(([name, text], i) => {
      if (texts.length > 1) io.out(`${i ? "\n" : ""}==> ${name} <==\n`);
      outLines(io, lines(text).slice(0, parsed.n));
    });
    return status;
  },

  tail(args, io, { fs }) {
    const parsed = lineCount(args);
    if (!parsed) {
      io.err("tail: invalid number of lines\n");
      return 1;
    }
    const { texts, status } = readInputs("tail", parsed.rest, io, fs);
    texts.forEach(([name, text], i) => {
      if (texts.length > 1) io.out(`${i ? "\n" : ""}==> ${name} <==\n`);
      outLines(io, parsed.n ? lines(text).slice(-parsed.n) : []);
    });
    return status;
  },

  wc(args, io, { fs }) {
    const flags = parseFlags("wc", args, "lwc", io);
    if (!flags) return 1;
    const which = flags.set.size ? ["l", "w", "c"].filter((f) => flags.set.has(f)) : ["l", "w", "c"];
    const { texts, status } = readInputs("wc", flags.rest, io, fs);
    const total = { l: 0, w: 0, c: 0 };
    const row = (counts: Record<string, number>, name: string) =>
      `${which.map((f) => String(counts[f]).padStart(8)).join("")}${name ? ` ${name}` : ""}`;
    const rows = texts.map(([name, text]) => {
      const counts = { l: (text.match(/\n/gu) ?? []).length, w: text.split(/\s+/u).filter(Boolean).length, c: new TextEncoder().encode(text).length };
      total.l += counts.l;
      total.w += counts.w;
      total.c += counts.c;
      return row(counts, name);
    });
    if (texts.length > 1) rows.push(row(total, "total"));
    outLines(io, rows);
    return status;
  },

  grep(args, io, { fs }) {
    const flags = parseFlags("grep", args, "ivncE", io);
    if (!flags) return 2;
    const [pattern, ...files] = flags.rest;
    if (pattern === undefined) {
      io.err("usage: grep [-ivncE] pattern [file ...]\n");
      return 2;
    }
    let re: RegExp;
    try {
      re = new RegExp(pattern, flags.set.has("i") ? "giu" : "gu");
    } catch {
      io.err(`grep: invalid regular expression: ${pattern}\n`);
      return 2;
    }
    const { texts, status } = readInputs("grep", files, io, fs);
    let matched = false;
    for (const [name, text] of texts) {
      const prefix = texts.length > 1 ? (io.tty ? `\x1b[35m${name}\x1b[0m:` : `${name}:`) : "";
      const hits: string[] = [];
      lines(text).forEach((line, i) => {
        re.lastIndex = 0;
        if (re.test(line) === flags.set.has("v")) return;
        const shown = io.tty && !flags.set.has("v") ? line.replace(re, (m) => `\x1b[1;31m${m}\x1b[0m`) : line;
        hits.push(`${prefix}${flags.set.has("n") ? `${i + 1}:` : ""}${shown}`);
      });
      if (hits.length) matched = true;
      if (flags.set.has("c")) io.out(`${prefix}${hits.length}\n`);
      else outLines(io, hits);
    }
    return status ? 2 : matched ? 0 : 1;
  },

  sort(args, io, { fs }) {
    const flags = parseFlags("sort", args, "rnu", io);
    if (!flags) return 2;
    const { texts, status } = readInputs("sort", flags.rest, io, fs);
    let rows = texts.flatMap(([, text]) => lines(text));
    rows.sort(flags.set.has("n") ? (a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0) : (a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (flags.set.has("r")) rows.reverse();
    if (flags.set.has("u")) rows = rows.filter((row, i) => row !== rows[i - 1]);
    outLines(io, rows);
    return status;
  },

  uniq(args, io, { fs }) {
    const flags = parseFlags("uniq", args, "c", io);
    if (!flags) return 1;
    const { texts, status } = readInputs("uniq", flags.rest.slice(0, 1), io, fs);
    const groups: [string, number][] = [];
    for (const row of lines(texts[0]?.[1] ?? "")) {
      const last = groups[groups.length - 1];
      if (last && last[0] === row) last[1]++;
      else groups.push([row, 1]);
    }
    outLines(io, groups.map(([row, n]) => (flags.set.has("c") ? `${String(n).padStart(7)} ${row}` : row)));
    return status;
  },

  rev(args, io, { fs }) {
    const { texts, status } = readInputs("rev", args, io, fs);
    outLines(io, texts.flatMap(([, text]) => lines(text)).map((line) => Array.from(line).reverse().join("")));
    return status;
  },

  tee(args, io, { fs }) {
    const flags = parseFlags("tee", args, "a", io);
    if (!flags) return 1;
    const text = io.stdin ?? "";
    let status = 0;
    for (const file of flags.rest) {
      const abs = fs.resolve(file);
      try {
        fs.write(abs, flags.set.has("a") && fs.stat(abs) ? fs.readText(abs) + text : text);
      } catch (error) {
        if (!(error instanceof FsError)) throw error;
        status = report(io, "tee", file, error);
      }
    }
    io.out(text);
    return status;
  },

  seq(args, io) {
    const nums = args.map(Number);
    if (!nums.length || nums.length > 3 || nums.some(Number.isNaN)) {
      io.err("usage: seq [first [incr]] last\n");
      return 1;
    }
    const [first, step, last] = nums.length === 1 ? [1, 1, nums[0]] : nums.length === 2 ? [nums[0], 1, nums[1]] : nums;
    const rows: string[] = [];
    for (let n = first; step > 0 ? n <= last : n >= last; n += step) {
      if (!step || rows.length >= 100_000) break;
      rows.push(String(n));
    }
    outLines(io, rows);
    return 0;
  },

  history(_args, io, { history }) {
    outLines(io, history.map((cmd, i) => `${String(i + 1).padStart(5)}  ${cmd}`));
    return 0;
  },

  clear(_args, io) {
    io.out("\x1b[H\x1b[2J\x1b[3J");
    return 0;
  },

  whoami(_args, io) {
    io.out("guest\n");
    return 0;
  },

  hostname(_args, io) {
    io.out("awill.co\n");
    return 0;
  },

  uname(args, io) {
    io.out(args.includes("-a") ? "wasi awill.co wasm32\n" : args.includes("-m") ? "wasm32\n" : "wasi\n");
    return 0;
  },

  date(_args, io) {
    io.out(`${formatDate(new Date())}\n`);
    return 0;
  },

  sleep(args, io) {
    const seconds = Number(args[0]);
    if (!args.length || Number.isNaN(seconds) || seconds < 0) {
      io.err("usage: sleep seconds\n");
      return 1;
    }
    return new Promise((resolve) => setTimeout(() => resolve(0), seconds * 1000));
  },

  true: () => 0,
  false: () => 1,

  env(_args, io, { env }) {
    outLines(io, [...env].map(([k, v]) => `${k}=${v}`));
    return 0;
  },

  export(args, io, ctx): number {
    if (!args.length) return BUILTINS.env(args, io, ctx);
    for (const arg of args) {
      const eq = arg.indexOf("=");
      if (eq > 0) ctx.env.set(arg.slice(0, eq), arg.slice(eq + 1));
    }
    return 0;
  },

  unset(args, _io, { env }) {
    for (const name of args) env.delete(name);
    return 0;
  },

  which(args, io): number {
    let status = 0;
    for (const name of args) {
      if (isBuiltin(name) || COMPILERS.includes(name)) io.out(`/usr/bin/${name}\n`);
      else status = 1;
    }
    return status;
  },

  type(args, io): number {
    let status = 0;
    for (const name of args) {
      if (isBuiltin(name) || COMPILERS.includes(name)) io.out(`${name} is /usr/bin/${name}\n`);
      else {
        io.err(`bash: type: ${name}: not found\n`);
        status = 1;
      }
    }
    return status;
  },
} satisfies Record<string, Builtin>;

export function isBuiltin(name: string): name is keyof typeof BUILTINS {
  return Object.prototype.hasOwnProperty.call(BUILTINS, name);
}
