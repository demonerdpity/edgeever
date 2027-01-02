import Link, { isAllowedUri as tiptapIsAllowedUri, type LinkOptions } from "@tiptap/extension-link";
import { EMPTY_EXTERNAL_LINK_NODE_TYPE } from "./empty-external-link";

const BLOCKED_LINK_PROTOCOL_REGEX = /^(?:javascript|data|vbscript):/i;
const ALLOWED_EDGEEVER_PROTOCOLS = ["edgeever-book", "edgeever-resource"] as const;

function stripWhitespaceAndControls(value: string): string {
  let result = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x20 ||
      code === 0x00a0 ||
      code === 0x1680 ||
      code === 0x180e ||
      (code >= 0x2000 && code <= 0x2029) ||
      code === 0x205f ||
      code === 0x3000
    ) {
      continue;
    }
    result += value[i];
  }
  return result;
}

export function isAllowedEdgeEverLinkUri(
  url: string | null | undefined,
  ctx?: {
    defaultValidate?: (value: string) => boolean;
    protocols?: LinkOptions["protocols"];
  },
): boolean {
  if (!url) return false;
  const normalized = stripWhitespaceAndControls(url);
  if (!normalized) return false;
  if (BLOCKED_LINK_PROTOCOL_REGEX.test(normalized)) return false;
  if (/^edgeever-book:\/\//i.test(normalized)) return true;
  if (/^edgeever-resource:\/\//i.test(normalized)) return true;
  if (normalized.startsWith("#memo=")) return true;
  if (ctx?.defaultValidate) {
    return ctx.defaultValidate(url);
  }
  return Boolean(tiptapIsAllowedUri(url, ctx?.protocols ?? [...ALLOWED_EDGEEVER_PROTOCOLS]));
}

// Linkify accepts Unicode hostnames, so adjacent prose can become part of a
// bare ASCII domain. Keep internationalized URLs available via explicit schemes
// and leave fully non-ASCII domain labels and email addresses alone.
function bareDomainProseLength(text: string): number {
  if (/^[a-z][a-z\d+.-]*:/i.test(text) || text.includes("@")) return 0;
  const label = text.split(".", 1)[0];
  const prefix = label.match(/^.*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}](?=[a-z\d-]+$)/u);
  return prefix?.[0].length ?? 0;
}

/**
 * Keep text entered at the end of a link outside that link while preserving
 * TipTap's automatic URL detection and link-on-paste behavior.
 */
export const EdgeEverLink = Link.extend({
  inclusive: false,
  addOptions() {
    const parentOptions = this.parent?.();
    const existingProtocols = parentOptions?.protocols ?? [];
    const protocols = [
      ...existingProtocols,
      ...ALLOWED_EDGEEVER_PROTOCOLS.filter(
        (scheme) => !existingProtocols.some((p) => (typeof p === "string" ? p : p.scheme) === scheme),
      ),
    ];
    return {
      ...(parentOptions as LinkOptions),
      protocols,
      isAllowedUri: (url, ctx) => isAllowedEdgeEverLinkUri(url, ctx),
    };
  },
  addPasteRules() {
    const rules = this.parent?.() ?? [];
    for (const rule of rules) {
      const find = rule.find;
      if (typeof find !== "function") continue;
      rule.find = (text, event) => (find(text, event) ?? []).flatMap(match => {
        // Explicit Markdown links must retain their authored label and URL.
        if (match.replaceWith !== undefined) return [match];
        const offset = bareDomainProseLength(match.text);
        if (!offset) return [match];
        return (find(match.text.slice(offset), event) ?? []).map(link => ({
          ...link,
          index: match.index + offset + link.index,
        }));
      });
    }
    return rules;
  },
  parseMarkdown(token, helpers) {
    if (!token.tokens?.length && token.text === "" && typeof token.href === "string" && token.href) {
      return {
        type: EMPTY_EXTERNAL_LINK_NODE_TYPE,
        attrs: { href: token.href, title: token.title || null },
      };
    }
    const link = {
      href: token.href,
      title: token.title || null,
    };
    const content = helpers.parseInline(token.tokens || []).map(node =>
      node.type === "image" ? { ...node, attrs: { ...node.attrs, link } } : node,
    );
    return helpers.applyMark("link", content, link);
  },
});
