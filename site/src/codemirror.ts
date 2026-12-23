// The editor library, in a module of its own so that the page loads it only when a file is opened.
import { css } from "@codemirror/lang-css"
import { html } from "@codemirror/lang-html"
import { javascript } from "@codemirror/lang-javascript"
import { json } from "@codemirror/lang-json"
import { yaml } from "@codemirror/lang-yaml"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { Prec, type Extension } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import { basicSetup } from "codemirror"

const languages: Record<string, () => Extension> = {
  ts: () => javascript({ typescript: true }), tsx: () => javascript({ typescript: true, jsx: true }),
  js: javascript, mjs: javascript, html, css, json, yaml, yml: yaml
}

/** golem.cloud's light palette. */
const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.tagName], color: "#ba3e0d" },
  { tag: [tags.string, tags.special(tags.string), tags.attributeValue], color: "#236746" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "#8a5200" },
  { tag: [tags.typeName, tags.className, tags.attributeName, tags.namespace], color: "#24617f" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#6d3f7f" },
  { tag: [tags.comment, tags.meta], color: "#69675f", fontStyle: "italic" }
])

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "#faf9f4", color: "#211f19", fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6", letterSpacing: "0" },
  ".cm-gutters": { backgroundColor: "#faf9f4", color: "#817f76", border: "0" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#f1efe7" },
  ".cm-cursor": { borderLeftColor: "#ff6428", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "#ffd9c4" }
})

export interface Editor {
  setText(text: string): void
  destroy(): void
}

/** Shows `text` as the file `path` in `parent`. */
export const createEditor = (parent: HTMLElement, path: string, text: string, on: { change(text: string): void; save(): void }): Editor => {
  const view = new EditorView({
    parent,
    doc: text,
    extensions: [
      Prec.highest(keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (on.save(), true) }])),
      basicSetup,
      languages[path.split(".").pop()!]?.() ?? [],
      syntaxHighlighting(colors),
      theme,
      EditorView.contentAttributes.of({ "aria-label": path }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) on.change(view.state.doc.toString())
      })
    ]
  })
  return {
    setText: (next) => {
      if (view.state.doc.toString() !== next) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
    },
    destroy: () => view.destroy()
  }
}
