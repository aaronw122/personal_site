import type { Element, ElementContent, Root } from "hast";

const CASED_WORD = /\b[A-Za-z0-9]*[A-Za-z0-9][A-Z][A-Za-z0-9]*\b/g;
const SKIP_TAGS = { code: true, pre: true, kbd: true, script: true, style: true, svg: true, math: true } satisfies Record<string, true>;

export const ACRONYM_CLASS = "acronym";

export function splitAcronyms(text: string): { text: string; acronym: boolean }[] {
  const parts: { text: string; acronym: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(CASED_WORD)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index), acronym: false });
    parts.push({ text: match[0], acronym: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), acronym: false });
  return parts;
}

function wrapChildren(parent: Root | Element): void {
  const next: (typeof parent.children)[number][] = [];
  for (const child of parent.children) {
    if (child.type === "element") {
      if (!SKIP_TAGS[child.tagName as keyof typeof SKIP_TAGS]) wrapChildren(child);
      next.push(child);
      continue;
    }
    if (child.type !== "text") {
      next.push(child);
      continue;
    }
    for (const part of splitAcronyms(child.value)) {
      next.push(
        part.acronym
          ? ({
              type: "element",
              tagName: "span",
              properties: { className: [ACRONYM_CLASS] },
              children: [{ type: "text", value: part.text }],
            } satisfies ElementContent)
          : { type: "text", value: part.text },
      );
    }
  }
  parent.children = next as typeof parent.children;
}

export default function rehypeAcronyms() {
  return wrapChildren;
}
