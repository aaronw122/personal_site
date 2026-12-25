export interface Redirect {
  fd: 0 | 1 | 2;
  append: boolean;
  target: string;
}

export interface Command {
  argv: string[];
  redirects: Redirect[];
}

export interface Pipeline {
  after: "" | ";" | "&&" | "||";
  commands: Command[];
}

export interface Expander {
  variable: (name: string) => string;
  home: string;
  glob: (dir: string, pattern: RegExp) => string[];
}

export class ParseError extends Error {}

type Token = { op: string } | { word: string };

const OPERATORS = ["2>>", "&&", "||", ">>", "2>", "|", ";", ">", "<", "&"];
const WORD_END = /[\s|;&<>]/u;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

interface ScannedWord {
  end: number;
  word: string;
  pattern: string | null;
}

const NO_EXPANSION: Expander = { variable: () => "", home: "", glob: () => [] };

function scanWord(line: string, start: number, ex: Expander): ScannedWord {
  let i = start;
  const variable = (): string => {
    const braced = line[i] === "{";
    const match = /^(\?|[A-Za-z_][A-Za-z0-9_]*)/u.exec(line.slice(braced ? i + 1 : i));
    if (!match) return "$";
    i += match[0].length + (braced ? 2 : 0);
    return ex.variable(match[0]);
  };
  let word = "";
  let pattern = "";
  let globbed = false;
  const literal = (s: string) => {
    word += s;
    pattern += escapeRegExp(s);
  };
  if (line[i] === "~" && (i + 1 === line.length || line[i + 1] === "/" || WORD_END.test(line[i + 1]))) {
    literal(ex.home);
    i++;
  }
  while (i < line.length && !WORD_END.test(line[i])) {
    const c = line[i++];
    if (c === "'") {
      const end = line.indexOf("'", i);
      if (end < 0) throw new ParseError("unexpected EOF while looking for matching `''");
      literal(line.slice(i, end));
      i = end + 1;
    } else if (c === '"') {
      while (i < line.length && line[i] !== '"') {
        const d = line[i++];
        if (d === "\\" && /["\\$`]/u.test(line[i] ?? "")) literal(line[i++]);
        else if (d === "$") literal(variable());
        else literal(d);
      }
      if (i >= line.length) throw new ParseError("unexpected EOF while looking for matching `\"'");
      i++;
    } else if (c === "\\") {
      if (i < line.length) literal(line[i++]);
    } else if (c === "$") literal(variable());
    else if (c === "*" || c === "?") {
      word += c;
      pattern += c === "*" ? "[^/]*" : "[^/]";
      globbed = true;
    } else literal(c);
  }
  return { end: i, word, pattern: globbed ? pattern : null };
}

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < line.length) {
    if (/\s/u.test(line[i])) {
      i++;
      continue;
    }
    if (line[i] === "#") break;
    const op = OPERATORS.find((o) => line.startsWith(o, i));
    if (op) {
      tokens.push({ op });
      i += op.length;
      continue;
    }
    const { end } = scanWord(line, i, NO_EXPANSION);
    tokens.push({ word: line.slice(i, end) });
    i = end;
  }
  return tokens;
}

export function expandWord(raw: string, ex: Expander): string[] {
  const { word, pattern } = scanWord(raw, 0, ex);
  if (pattern === null) return [word];
  const firstGlob = word.search(/[*?]/u);
  const dir = word.slice(0, word.lastIndexOf("/", firstGlob) + 1);
  const hidden = word[dir.length] === ".";
  const re = new RegExp(`^${pattern}$`, "u");
  const matches = ex.glob(dir, re).filter((path) => hidden || !path.slice(dir.length).startsWith("."));
  return matches.length ? matches : [word];
}

export function parse(line: string): Pipeline[] {
  const list: Pipeline[] = [];
  let pipeline: Pipeline = { after: "", commands: [] };
  let command: Command = { argv: [], redirects: [] };
  let pendingRedirect: Omit<Redirect, "target"> | null = null;
  const nearError = (what: string) => new ParseError(`syntax error near unexpected token \`${what}'`);
  const endCommand = (op: string) => {
    if (pendingRedirect) throw nearError(op || "newline");
    if (!command.argv.length && !command.redirects.length) throw nearError(op || "newline");
    pipeline.commands.push(command);
    command = { argv: [], redirects: [] };
  };

  const tokens = tokenize(line);
  for (const token of tokens) {
    if ("word" in token) {
      if (pendingRedirect) {
        command.redirects.push({ ...pendingRedirect, target: token.word });
        pendingRedirect = null;
      } else command.argv.push(token.word);
      continue;
    }
    const { op } = token;
    if (op === ">" || op === ">>" || op === "2>" || op === "2>>" || op === "<") {
      if (pendingRedirect) throw nearError(op);
      pendingRedirect = { fd: op === "<" ? 0 : op.startsWith("2") ? 2 : 1, append: op.endsWith(">>") };
    } else if (op === "|") endCommand(op);
    else {
      endCommand(op);
      list.push(pipeline);
      pipeline = { after: op === "&" ? ";" : (op as Pipeline["after"]), commands: [] };
    }
  }
  const last = tokens[tokens.length - 1];
  if (command.argv.length || command.redirects.length || pendingRedirect || (last && "op" in last && last.op === "|")) endCommand("");
  if (pipeline.commands.length) list.push(pipeline);
  else if (pipeline.after === "&&" || pipeline.after === "||") throw nearError("newline");
  return list;
}
