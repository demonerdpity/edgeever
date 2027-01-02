import { Base64 } from "js-base64";
import { z } from "zod";
import { normalizeWhiteboardTexts } from "./whiteboard";

export const DRAWIO_SCHEMA_VERSION = 1 as const;
export const DRAWIO_MARKER = "edgeever-drawio-v1" as const;
export const DRAWIO_SVG_FILENAME = "diagram.drawio.svg" as const;
export const EMBEDDED_DRAWIO_SVG_FILENAME = "embedded-diagram.drawio.svg" as const;
export const DEFAULT_DRAWIO_XML =
  '<mxfile host="EdgeEver"><diagram id="page-1" name="Page-1"><mxGraphModel dx="1000" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169"><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';

const COMMENT = /<!--\s*edgeever-drawio-v1:([A-Za-z0-9_-]+)\s*-->/;
const RESOURCE_ID = z.string().min(1).max(200).regex(/^[\w-]+$/);

export const DrawioDocumentSchema = z.object({
  schemaVersion: z.literal(DRAWIO_SCHEMA_VERSION).default(DRAWIO_SCHEMA_VERSION),
  engine: z.literal("drawio").default("drawio"),
  svgResourceId: RESOURCE_ID.optional(),
  texts: z.array(z.string().max(1000)).max(200).optional(),
});

export type DrawioDocument = z.infer<typeof DrawioDocumentSchema>;

export const createEmptyDrawioDocument = (): DrawioDocument => ({
  schemaVersion: DRAWIO_SCHEMA_VERSION,
  engine: "drawio",
  texts: [],
});

export const hasDrawioDocumentMarker = (markdown: string | null | undefined) =>
  Boolean(markdown?.includes(`<!-- ${DRAWIO_MARKER}:`));

export const stripDrawioDocumentMarker = (markdown: string) =>
  markdown.replace(/<!--\s*edgeever-drawio-v1:[\s\S]*?-->/g, "").trim();

export const parseDrawioDocument = (
  markdown: string | null | undefined,
): DrawioDocument | null => {
  const encoded = markdown?.match(COMMENT)?.[1];
  if (!encoded || encoded.length > 500_000) return null;
  try {
    return DrawioDocumentSchema.parse(JSON.parse(Base64.decode(encoded)));
  } catch {
    return null;
  }
};

const resourceUrl = (id: string) =>
  `/api/v1/resources/${encodeURIComponent(id)}/blob`;

export const drawioFallbackMarkdown = (document: DrawioDocument) =>
  [
    document.svgResourceId
      ? `![draw.io](${resourceUrl(document.svgResourceId)})`
      : "",
    ...(document.texts ?? []).map((text) =>
      text.replace(/([\\`*_{}[\]<>#!])/g, "\\$1"),
    ),
  ]
    .filter(Boolean)
    .join("\n\n");

export const serializeDrawioDocument = (document: DrawioDocument) => {
  const safe = DrawioDocumentSchema.parse({
    ...document,
    texts: document.texts ? normalizeWhiteboardTexts(document.texts) : undefined,
  });
  const fallback = drawioFallbackMarkdown(safe);
  const marker = `<!-- ${DRAWIO_MARKER}:${Base64.encodeURI(JSON.stringify(safe))} -->`;
  return fallback ? `${fallback}\n\n${marker}` : marker;
};

export const getDrawioSummary = (markdown: string | null | undefined) => ({
  drawio: hasDrawioDocumentMarker(markdown),
});

export const listDrawioResourceIds = (
  input: DrawioDocument | string | null | undefined,
): string[] => {
  const document = typeof input === "string" ? parseDrawioDocument(input) : input;
  return document?.svgResourceId ? [document.svgResourceId] : [];
};

export const isDrawioInternalResourceFilename = (filename: string | null | undefined) =>
  filename === DRAWIO_SVG_FILENAME || filename === EMBEDDED_DRAWIO_SVG_FILENAME;

const decodeXmlEntities = (value: string): string =>
  value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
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

const stripHtmlLabel = (raw: string): string =>
  decodeXmlEntities(
    raw
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, " ")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " "),
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

export const extractDrawioXmlFromSvg = (svgText: string): string | null => {
  if (!svgText || typeof svgText !== "string") return null;
  const svgOpenTag = svgText.match(/<svg\b(?:"[^"]*"|'[^']*'|[^>"'])*>/i)?.[0];
  if (!svgOpenTag) return null;
  const contentMatch = svgOpenTag.match(/(?:^|\s)content\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const rawContent = contentMatch?.[1] ?? contentMatch?.[2];
  if (!rawContent) return null;
  const decoded = decodeXmlEntities(rawContent).trim();
  if (!/<(?:mxfile|mxGraphModel)\b/i.test(decoded)) return null;
  return decoded;
};

export const extractDrawioTextsFromXml = (xml: string): string[] => {
  if (!xml || typeof xml !== "string") return [];
  const rawTexts: string[] = [];
  const tagPattern = /<(mxCell|UserObject|object)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagPattern.exec(xml)) !== null) {
    const tag = tagMatch[0];
    const tagName = tagMatch[1]?.toLowerCase();
    const attrName = tagName === "mxcell" ? "value" : "label";
    const attrPattern = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
    const attrMatch = tag.match(attrPattern);
    const rawValue = attrMatch?.[1] ?? attrMatch?.[2];
    if (!rawValue) continue;
    const text = stripHtmlLabel(decodeXmlEntities(rawValue));
    if (text) rawTexts.push(text);
  }
  return normalizeWhiteboardTexts(rawTexts);
};

const inflateDeflateRaw = async (bytes: Uint8Array): Promise<string | null> => {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const readable = new Blob([copy])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(readable).text();
  } catch {
    return null;
  }
};

const decompressDiagramPayload = async (payload: string): Promise<string | null> => {
  const trimmed = payload.trim();
  if (!trimmed || trimmed.includes("<")) return null;
  let bytes: Uint8Array;
  try {
    bytes = Base64.toUint8Array(trimmed.replace(/\s+/g, ""));
  } catch {
    return null;
  }
  if (bytes.byteLength === 0) return null;
  const inflated = await inflateDeflateRaw(bytes);
  if (!inflated) return null;
  let decoded = inflated;
  try {
    decoded = decodeURIComponent(inflated);
  } catch {
    // Some draw.io exports store raw UTF-8 XML without URI-encoding.
  }
  return /<(?:mxGraphModel|root|mxCell)\b/i.test(decoded) ? decoded : null;
};

export const decompressDrawioXmlAsync = async (xml: string): Promise<string> => {
  if (!xml || typeof xml !== "string") return "";
  const diagramPattern = /<diagram\b([^>]*)>([\s\S]*?)<\/diagram>/gi;
  const parts: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let changed = false;

  while ((match = diagramPattern.exec(xml)) !== null) {
    parts.push(xml.slice(lastIndex, match.index));
    const attrs = match[1] ?? "";
    const inner = match[2] ?? "";
    const decompressed = await decompressDiagramPayload(inner);
    if (decompressed) {
      parts.push(`<diagram${attrs}>${decompressed}</diagram>`);
      changed = true;
    } else {
      parts.push(match[0]);
    }
    lastIndex = match.index + match[0].length;
  }

  if (!changed) return xml;
  parts.push(xml.slice(lastIndex));
  return parts.join("");
};

export const extractDrawioTextsFromXmlAsync = async (xml: string): Promise<string[]> => {
  if (!xml || typeof xml !== "string") return [];
  const decompressed = await decompressDrawioXmlAsync(xml);
  return extractDrawioTextsFromXml(decompressed);
};

export const isValidDrawioSvg = (svgText: string): boolean => {
  if (!svgText || typeof svgText !== "string") return false;
  return /<svg\b/i.test(svgText) && extractDrawioXmlFromSvg(svgText) !== null;
};
