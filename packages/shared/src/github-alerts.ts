import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const GITHUB_ALERT_KINDS = ["note", "tip", "important", "warning", "caution"] as const;

export type GitHubAlertKind = (typeof GITHUB_ALERT_KINDS)[number];

// GitHub only reads the marker at the start of a quote line, followed by the
// rest of the paragraph. `\s` covers the newline TipTap keeps inside the text.
const alertMarkerPattern = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?=\s|$)/i;

/**
 * Reads a standard GitHub Alerts marker such as `[!WARNING]` from the start of
 * a paragraph. The marker stays literal Markdown text: nothing is stored in the
 * document, so notes keep round-tripping as plain GitHub Markdown.
 */
export const parseGitHubAlertMarker = (
  text: string,
): { kind: GitHubAlertKind; markerLength: number } | null => {
  const match = alertMarkerPattern.exec(text);
  if (!match) return null;
  return { kind: match[1]!.toLowerCase() as GitHubAlertKind, markerLength: match[0].length };
};

// The Markdown serializer backslash-escapes brackets, which would turn a
// standard `> [!WARNING]` into `> [!WARNING\]` and stop GitHub from rendering
// the alert. Escaped code content never reaches this pattern, and the anchor
// keeps a literal `\[!WARNING\]` written in ordinary prose untouched.
const escapedAlertMarkerPattern = /(^>\s*)\\?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\\?\]/gim;

export const restoreGitHubAlertMarkers = (markdown: string) =>
  markdown.replace(escapedAlertMarkerPattern, (marker) => marker.replaceAll("\\", ""));

const key = new PluginKey("edgeeverGitHubAlerts");

const calloutDecorations = (doc: ProseMirrorNode) => {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "blockquote") return true;
    const lead = node.firstChild;
    const marker = lead?.type.name === "paragraph" ? parseGitHubAlertMarker(lead.textContent) : null;
    if (!marker) return true;
    decorations.push(Decoration.node(pos, pos + node.nodeSize, {
      class: `edgeever-callout edgeever-callout-${marker.kind}`,
      "data-callout-kind": marker.kind,
    }));
    // The marker itself is only restyled, never replaced, so clicking it still
    // edits the plain `[!KIND]` text. `pos` opens the quote, +1 its first
    // paragraph, +1 the start of that paragraph's text.
    const markerFrom = pos + 2;
    decorations.push(Decoration.inline(markerFrom, markerFrom + marker.markerLength, {
      class: "edgeever-callout-tag",
      "data-callout-kind": marker.kind,
    }));
    return true;
  });
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
};

export const EdgeEverGitHubAlerts = Extension.create({
  name: "edgeeverGitHubAlerts",
  addProseMirrorPlugins() {
    return [new Plugin({
      key,
      props: { decorations: (state) => calloutDecorations(state.doc) },
    })];
  },
});
