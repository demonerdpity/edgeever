import { Base64 } from "js-base64";
import { z } from "zod";
import { normalizeWhiteboardTexts } from "./whiteboard";

export const MINDMAP_SCHEMA_VERSION = 1 as const;
export const MINDMAP_MARKER = "edgeever-mindmap-v1" as const;
export const MINDMAP_SCENE_FILENAME = "mindmap.edgeever.json" as const;
export const MINDMAP_PREVIEW_FILENAME = "mindmap-preview.svg" as const;
export const EMBEDDED_MINDMAP_SCENE_FILENAME = "embedded-mindmap.json" as const;
export const EMBEDDED_MINDMAP_PREVIEW_FILENAME = "embedded-mindmap-preview.svg" as const;

export const MINDMAP_STRUCTURE_LAYOUTS = [
  "logicalStructure",
  "mindMap",
  "organizationStructure",
  "catalogOrganization",
  "timeline",
  "fishbone",
] as const;

export type MindMapStructureLayout = (typeof MINDMAP_STRUCTURE_LAYOUTS)[number];

export type MindMapNodeData = {
  data: {
    text: string;
    expand?: boolean;
    tag?: string[];
    note?: string;
    [key: string]: unknown;
  };
  children?: MindMapNodeData[];
};

export type MindMapSceneData = {
  root: MindMapNodeData;
  layout?: MindMapStructureLayout;
  theme?: string;
  view?: unknown;
};

const COMMENT = /<!--\s*edgeever-mindmap-v1:([A-Za-z0-9_-]+)\s*-->/;
const RESOURCE_ID = z.string().min(1).max(200).regex(/^[\w-]+$/);

export const MindMapDocumentSchema = z.object({
  schemaVersion: z.literal(MINDMAP_SCHEMA_VERSION).default(MINDMAP_SCHEMA_VERSION),
  engine: z.literal("simple-mind-map").default("simple-mind-map"),
  sceneResourceId: RESOURCE_ID.optional(),
  previewResourceId: RESOURCE_ID.optional(),
  nodeCount: z.number().int().min(0).max(100_000).optional(),
  texts: z.array(z.string().max(1000)).max(200).optional(),
});

export type MindMapDocument = z.infer<typeof MindMapDocumentSchema>;

export const createDefaultMindMapScene = (
  rootText = "Central Topic",
): MindMapSceneData => ({
  layout: "logicalStructure",
  root: {
    data: {
      text: rootText.trim() || "Central Topic",
    },
    children: [],
  },
});

const decodeHtmlEntities = (value: string): string =>
  value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (match, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      case "nbsp":
        return " ";
      default: {
        const codePoint = entity.startsWith("#x") || entity.startsWith("#X")
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
        if (!Number.isFinite(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return match;
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
    }
  });

const stripHtmlText = (raw: unknown): string => {
  if (typeof raw !== "string") return "";
  return decodeHtmlEntities(
    raw
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, " ")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
};

export const extractMindMapTexts = (
  root: MindMapNodeData | null | undefined,
): { texts: string[]; nodeCount: number } => {
  if (!root || typeof root !== "object") {
    return { texts: [], nodeCount: 0 };
  }
  const rawTexts: string[] = [];
  let nodeCount = 0;
  const visited = new Set<MindMapNodeData>();

  const visit = (node: MindMapNodeData | null | undefined) => {
    if (!node || typeof node !== "object" || visited.has(node) || nodeCount >= 100_000) return;
    visited.add(node);
    nodeCount += 1;
    const text = stripHtmlText(node.data?.text);
    if (text) rawTexts.push(text);
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visit(child);
      }
    }
  };

  visit(root);
  return {
    texts: normalizeWhiteboardTexts(rawTexts),
    nodeCount,
  };
};

export const createEmptyMindMapDocument = (): MindMapDocument => ({
  schemaVersion: MINDMAP_SCHEMA_VERSION,
  engine: "simple-mind-map",
  nodeCount: 0,
  texts: [],
});

export const hasMindMapDocumentMarker = (markdown: string | null | undefined) =>
  Boolean(markdown?.includes(`<!-- ${MINDMAP_MARKER}:`));

export const stripMindMapDocumentMarker = (markdown: string) =>
  markdown.replace(/<!--\s*edgeever-mindmap-v1:[\s\S]*?-->/g, "").trim();

export const parseMindMapDocument = (
  markdown: string | null | undefined,
): MindMapDocument | null => {
  const encoded = markdown?.match(COMMENT)?.[1];
  if (!encoded || encoded.length > 500_000) return null;
  try {
    return MindMapDocumentSchema.parse(JSON.parse(Base64.decode(encoded)));
  } catch {
    return null;
  }
};

const resourceUrl = (id: string) =>
  `/api/v1/resources/${encodeURIComponent(id)}/blob`;

export const mindMapFallbackMarkdown = (document: MindMapDocument) =>
  [
    document.previewResourceId
      ? `![Mind Map](${resourceUrl(document.previewResourceId)})`
      : "",
    ...(document.texts ?? []).map((text) =>
      text.replace(/([\\`*_{}[\]<>#!])/g, "\\$1"),
    ),
  ]
    .filter(Boolean)
    .join("\n\n");

export const serializeMindMapDocument = (document: MindMapDocument) => {
  const safe = MindMapDocumentSchema.parse({
    ...document,
    texts: document.texts ? normalizeWhiteboardTexts(document.texts) : undefined,
  });
  const fallback = mindMapFallbackMarkdown(safe);
  const marker = `<!-- ${MINDMAP_MARKER}:${Base64.encodeURI(JSON.stringify(safe))} -->`;
  return fallback ? `${fallback}\n\n${marker}` : marker;
};

export const getMindMapSummary = (markdown: string | null | undefined) => ({
  mindmap: hasMindMapDocumentMarker(markdown),
});

export const listMindMapResourceIds = (
  input: MindMapDocument | string | null | undefined,
): string[] => {
  const document = typeof input === "string" ? parseMindMapDocument(input) : input;
  return [document?.sceneResourceId, document?.previewResourceId].filter(
    (id): id is string => Boolean(id),
  );
};

export const isMindMapInternalResourceFilename = (filename: string | null | undefined) =>
  filename === MINDMAP_SCENE_FILENAME
  || filename === MINDMAP_PREVIEW_FILENAME
  || filename === EMBEDDED_MINDMAP_SCENE_FILENAME
  || filename === EMBEDDED_MINDMAP_PREVIEW_FILENAME;
