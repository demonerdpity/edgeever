import type { Editor } from "@tiptap/core";

/** Diagram starters shared by the toolbar dropdown, the in-document menu and the slash menu. */
export const DIAGRAM_TEMPLATES = [
  {
    id: "mermaid-flowchart",
    language: "mermaid",
    labelKey: "editorToolbar.diagramFlowchart",
    source: ["flowchart LR", "  idea[Idea]:::focus --> draft[Draft]", "  draft --> review[Review]",
      "  review --> ship[Ship]:::dim"].join("\n"),
  },
  {
    id: "mermaid-sequence",
    language: "mermaid",
    labelKey: "editorToolbar.diagramSequence",
    source: ["sequenceDiagram", "  participant U as User", "  participant S as Service",
      "  U->>S: Request", "  S-->>U: Response"].join("\n"),
  },
  {
    id: "mermaid-mindmap",
    language: "mermaid",
    labelKey: "editorToolbar.diagramMindmap",
    source: ["mindmap", "  root((Topic))", "    Branch A", "    Branch B"].join("\n"),
  },
  {
    id: "d2-architecture",
    language: "d2",
    labelKey: "editorToolbar.diagramD2",
    source: [
      "direction: right", "", "client: Web client {class: external}", "cache: Cache {class: dim}", "",
      "api: API gateway {", "  auth: Auth", "  orders: Orders {class: focus}", "}",
      "", "db: Database {shape: cylinder}", "",
      "client -> api.auth: sign in", "api.auth -> api.orders: token",
      "api.orders -> db: read / write", "api.orders -> cache: hot keys",
    ].join("\n"),
  },
] as const;

export type EditorDiagramTemplate = (typeof DIAGRAM_TEMPLATES)[number];

/** Insert a diagram block, or switch the language of the diagram block under the cursor. */
export const insertEditorDiagramTemplate = (editor: Editor, template: EditorDiagramTemplate) => {
  // Inside a diagram block, picking a template just switches the language.
  if (editor.isActive("codeBlock")) {
    editor.chain().focus().updateAttributes("codeBlock", { language: template.language }).run();
    return;
  }

  const { from, to } = editor.state.selection;
  const selectedText = editor.state.doc.textBetween(from, to, "\n", "\n").trim();

  editor
    .chain()
    .focus()
    .insertContentAt(
      { from, to },
      {
        type: "codeBlock",
        attrs: { language: template.language },
        content: [{ type: "text", text: selectedText || template.source }],
      }
    )
    .run();
};
