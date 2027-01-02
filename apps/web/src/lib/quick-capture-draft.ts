import type { TiptapDoc } from "@edgeever/shared";

/** Copy of the unsaved Quick Capture body, kept across closes and reloads. */
export type QuickCaptureDraft = {
  contentJson: TiptapDoc;
  contentMarkdown: string;
  /** Memo created lazily for pasted images, so a reused draft keeps its uploads. */
  draftMemoId: string | null;
};

export const QUICK_CAPTURE_DRAFT_STORAGE_KEY = "edgeever.quick-capture-draft";

// Session storage can be blocked; the draft then survives closes in memory only.
let memoryDraft: QuickCaptureDraft | null = null;

const getSessionStorage = (): Storage | null => {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
};

const parseDraft = (value: unknown): QuickCaptureDraft | null => {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const contentJson = record.contentJson;
  if (!contentJson || typeof contentJson !== "object" || Array.isArray(contentJson)) return null;
  return {
    contentJson: contentJson as TiptapDoc,
    contentMarkdown: typeof record.contentMarkdown === "string" ? record.contentMarkdown : "",
    draftMemoId: typeof record.draftMemoId === "string" && record.draftMemoId ? record.draftMemoId : null,
  };
};

export const readQuickCaptureDraft = (): QuickCaptureDraft | null => {
  if (memoryDraft) return memoryDraft;
  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(QUICK_CAPTURE_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const draft = parseDraft(JSON.parse(raw));
    if (draft) memoryDraft = draft;
    return draft;
  } catch {
    return null;
  }
};

export const writeQuickCaptureDraft = (draft: QuickCaptureDraft) => {
  memoryDraft = draft;
  try {
    getSessionStorage()?.setItem(QUICK_CAPTURE_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Keep the in-memory copy when storage rejects the write.
  }
};

export const clearQuickCaptureDraft = () => {
  memoryDraft = null;
  try {
    getSessionStorage()?.removeItem(QUICK_CAPTURE_DRAFT_STORAGE_KEY);
  } catch {
    // Nothing to remove without storage.
  }
};

type DraftNode = { type?: string; text?: string; content?: DraftNode[] };

/** True once the document holds text, an image, a code block, a diagram or any other block. */
export const hasMeaningfulQuickCaptureContent = (doc: DraftNode | null | undefined): boolean => {
  if (!doc) return false;
  if (typeof doc.text === "string" && doc.text.trim()) return true;
  if (doc.type && doc.type !== "doc" && doc.type !== "paragraph" && doc.type !== "text" && doc.type !== "hardBreak") {
    return true;
  }
  return (doc.content ?? []).some(hasMeaningfulQuickCaptureContent);
};

/** Inline `#tags` typed in the capture body, de-duplicated in typing order. */
export const extractQuickCaptureTags = (markdown: string): string[] => {
  const tags: string[] = [];
  for (const match of markdown.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu)) {
    const tag = match[1].trim();
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
};
