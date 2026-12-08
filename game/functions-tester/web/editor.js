import { Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, indentOnInput, syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { sql, PostgreSQL } from "@codemirror/lang-sql";
import { tags } from "@lezer/highlight";

const host = document.querySelector("#sqlEditorHost");
const initial = document.querySelector("#sqlEditorInitial");
const themeCompartment = new Compartment();
const lightSqlHighlight = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.keyword, color: "#0b5c96", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string)], color: "#8f5216" },
  { tag: tags.number, color: "#6a3fa0" },
  { tag: [tags.bool, tags.null, tags.atom], color: "#0f7a52" },
  { tag: tags.function(tags.variableName), color: "#12647a" },
  { tag: [tags.lineComment, tags.blockComment, tags.docComment], color: "#7d8680", fontStyle: "italic" },
  { tag: tags.operator, color: "#4f5a64" },
  { tag: tags.typeName, color: "#1f7a4d" },
]));
const darkSqlHighlight = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.keyword, color: "#9fc9e8", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string)], color: "#d8c08b" },
  { tag: tags.number, color: "#c5b1df" },
  { tag: [tags.bool, tags.null, tags.atom], color: "#8fd0b0" },
  { tag: tags.function(tags.variableName), color: "#e8b98a" },
  { tag: [tags.lineComment, tags.blockComment, tags.docComment], color: "#969da6", fontStyle: "italic" },
  { tag: tags.operator, color: "#c0c6ce" },
  { tag: tags.typeName, color: "#a9c7b0" },
  ]));
const darkTheme = EditorView.theme({
  "&": { color: "#e4e7eb", backgroundColor: "#20252b" },
  ".cm-gutters": { color: "#9199a4", backgroundColor: "#20252b" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#9bb9da18" },
}, { dark: true });

const editor = new EditorView({
  parent: host,
  doc: initial.value,
  extensions: [
    lineNumbers(),
    drawSelection(),
    history(),
    indentOnInput(),
    bracketMatching(),
    highlightActiveLine(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    sql({ dialect: PostgreSQL }),
    EditorView.lineWrapping,
    keymap.of([{
      key: "Mod-Enter",
      run: () => {
        document.querySelector("#runSqlButton").click();
        return true;
      },
    }]),
    themeCompartment.of(document.documentElement.dataset.theme === "dark" ? [darkTheme, darkSqlHighlight] : [lightSqlHighlight]),
    EditorView.theme({
      "&": { minHeight: "260px", fontSize: "13px" },
      ".cm-scroller": { fontFamily: "'DM Mono', Consolas, monospace", lineHeight: "1.65" },
      ".cm-content": { padding: "15px 0" },
      ".cm-gutters": { backgroundColor: "transparent", border: "none" },
      ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#65717d10" },
    }),
  ],
});

const resizeHandle = document.querySelector("#editorResizeHandle");
let resizeStartY = 0;
let resizeStartHeight = 0;
resizeHandle.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  resizeStartY = event.clientY;
  resizeStartHeight = host.getBoundingClientRect().height;
  resizeHandle.setPointerCapture(event.pointerId);
});
resizeHandle.addEventListener("pointermove", (event) => {
  if (!resizeHandle.hasPointerCapture(event.pointerId)) return;
  const height = Math.max(220, Math.min(850, resizeStartHeight + event.clientY - resizeStartY));
  host.style.height = `${height}px`;
  editor.requestMeasure();
});
resizeHandle.addEventListener("pointerup", (event) => {
  if (resizeHandle.hasPointerCapture(event.pointerId)) resizeHandle.releasePointerCapture(event.pointerId);
});
resizeHandle.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  event.preventDefault();
  const delta = event.key === "ArrowUp" ? -40 : 40;
  const height = Math.max(220, Math.min(850, host.getBoundingClientRect().height + delta));
  host.style.height = `${height}px`;
  editor.requestMeasure();
});

window.sqlCodeEditor = {
  getValue: () => editor.state.doc.toString(),
  setValue(value) {
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  },
  focus: () => editor.focus(),
  selectRange(from, to) {
    editor.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    editor.focus();
  },
  setDark(dark) {
    editor.dispatch({ effects: themeCompartment.reconfigure(dark ? [darkTheme, darkSqlHighlight] : [lightSqlHighlight]) });
  },
};
