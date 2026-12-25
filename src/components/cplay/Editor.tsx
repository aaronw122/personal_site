import { useEffect, useRef, type MutableRefObject } from "react";
import { minimalSetup } from "codemirror";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { syntaxHighlighting, indentUnit } from "@codemirror/language";
import { cpp } from "@codemirror/lang-cpp";
import { cHighlighter } from "./highlight";

interface EditorProps {
  initial: string;
  onChange: (source: string) => void;
  onExpand: () => void;
  replace: MutableRefObject<((text: string) => void) | null>;
}

export default function Editor({ initial, onChange, onExpand, replace }: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  changed.current = onChange;

  useEffect(() => {
    const view = new EditorView({
      doc: initial,
      parent: host.current!,
      extensions: [
        minimalSetup,
        lineNumbers(),
        keymap.of([indentWithTab]),
        indentUnit.of("    "),
        cpp(),
        syntaxHighlighting(cHighlighter),
        EditorView.contentAttributes.of({ "aria-label": "conway.c" }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) changed.current(u.state.doc.toString());
        }),
      ],
    });
    replace.current = (text) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    return () => {
      replace.current = null;
      view.destroy();
    };
  }, [initial, replace]);

  return (
    <div className="cplay-editor">
      <div className="cplay-editor-tab">conway.c</div>
      <button type="button" className="cplay-expand" onClick={onExpand} aria-label="expand" title="expand">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
        </svg>
      </button>
      <div ref={host} className="cplay-editor-body" />
    </div>
  );
}
