import { cppLanguage } from "@codemirror/lang-cpp";
import { highlightCode, tagHighlighter, tags } from "@lezer/highlight";

export const cHighlighter = tagHighlighter([
  { tag: [tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.modifier], class: "tok-kw" },
  { tag: [tags.typeName, tags.standard(tags.typeName)], class: "tok-type" },
  { tag: [tags.string, tags.special(tags.string), tags.character], class: "tok-str" },
  { tag: [tags.number, tags.bool, tags.null], class: "tok-num" },
  { tag: [tags.lineComment, tags.blockComment], class: "tok-com" },
  { tag: [tags.processingInstruction, tags.meta, tags.special(tags.name)], class: "tok-pp" },
  { tag: [tags.function(tags.variableName), tags.function(tags.definition(tags.variableName))], class: "tok-fn" },
  { tag: tags.propertyName, class: "tok-prop" },
]);

export interface Token {
  text: string;
  cls: string;
}

export function highlightLines(source: string): Token[][] {
  const lines: Token[][] = [[]];
  highlightCode(
    source,
    cppLanguage.parser.parse(source),
    cHighlighter,
    (text, cls) => lines[lines.length - 1].push({ text, cls }),
    () => lines.push([]),
  );
  return lines;
}
