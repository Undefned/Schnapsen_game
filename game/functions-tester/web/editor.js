import { Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { sql, PostgreSQL } from "@codemirror/lang-sql";

const host = document.querySelector("#sqlEditorHost");
const initial = document.querySelector("#sqlEditorInitial");
const themeCompartment = new Compartment();
const darkTheme = EditorView.theme({
  "&": { color: "#e4ece8", backgroundColor: "#19221f" },
  ".cm-gutters": { color: "#899991", backgroundColor: "#19221f" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#65b58f18" },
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
    syntaxHighlighting(defaultHighlightStyle),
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
    themeCompartment.of(document.documentElement.dataset.theme === "dark" ? darkTheme : []),
    EditorView.theme({
      "&": { minHeight: "260px", fontSize: "13px" },
      ".cm-scroller": { fontFamily: "'DM Mono', Consolas, monospace", lineHeight: "1.65" },
      ".cm-content": { padding: "15px 0" },
      ".cm-gutters": { backgroundColor: "transparent", border: "none" },
      ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#246b5510" },
    }),
  ],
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
    editor.dispatch({ effects: themeCompartment.reconfigure(dark ? darkTheme : []) });
  },
};
