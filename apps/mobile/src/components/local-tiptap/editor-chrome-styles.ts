import { DETAILS_EDITOR_CSS } from "@edgeever/shared";
import { NATIVE_IMAGE_GALLERY_CSS } from "@edgeever/shared/native-image-gallery";
import { NATIVE_VIDEO_PREVIEW_CSS } from "@edgeever/shared/native-video-preview";
import { getMobilePaletteColors } from "../../lib/mobile-theme-colors";
import type { MobileAppPalette } from "../../lib/preferences";

export const getEditorChromeStyles = (
  theme: "light" | "dark",
  appPalette: MobileAppPalette = "claude-warm",
  options?: { viewer?: boolean },
) => {
  const palette = getMobilePaletteColors(theme, appPalette);
  return `
  * { box-sizing: border-box; }
  /* Cap layout to the WebView viewport. Wide tables/attachments must scroll
     inside their own wrappers — never expand the page and clip on the right. */
  html, body, #root {
    width: 100%;
    max-width: 100%;
    min-width: 0;
    height: 100%;
    margin: 0;
    background: var(--ee-bg);
  }
  html {
    font-size: var(--editor-body-font-size);
    --ee-bg: ${palette.canvas};
    --ee-sidebar: ${palette.sidebar};
    --ee-card: ${palette.card};
    --ee-border: ${palette.border};
    --ee-border-strong: ${palette.borderStrong};
    --ee-text: ${palette.text};
    --ee-text-secondary: ${palette.textSecondary};
    --ee-text-tertiary: ${palette.textTertiary};
    --ee-accent: ${palette.accent};
    --ee-accent-soft: ${palette.accentSoft};
    --ee-accent-ring: ${palette.accent}2e;
    --ee-on-accent: ${palette.onAccent};
    --ee-neutral-fill: ${palette.neutralFill};
    --ee-neutral-fill-strong: ${palette.neutralFillStrong};
    --ee-neutral-solid: ${palette.neutralSolid};
    --ee-on-neutral-solid: ${palette.onNeutralSolid};
    --ee-code-bg: ${palette.neutralFill};
    --ee-shadow: ${theme === "dark" ? "rgba(0, 0, 0, 0.35)" : "rgba(42, 48, 55, 0.06)"};
    --ee-image-border: ${theme === "dark" ? "rgba(255, 255, 255, 0.1)" : "rgba(42, 48, 55, 0.08)"};
    --ee-image-placeholder-bg: var(--ee-neutral-fill);
    --ee-image-fit-bg: ${theme === "dark" ? "rgba(255, 255, 255, 0.04)" : "rgba(42, 48, 55, 0.03)"};
    --ee-gallery-toolbar-border: ${theme === "dark" ? "rgba(182, 182, 184, 0.28)" : "rgba(82, 91, 102, 0.26)"};
    --ee-gallery-toolbar-active-bg: var(--ee-accent-soft);
    --ee-gallery-toolbar-active-border: ${theme === "dark" ? "rgba(232, 234, 237, 0.44)" : "rgba(42, 48, 55, 0.34)"};
  }
  body { overflow: hidden; color: var(--ee-text); font-size: 1rem; }
  .edgeever-editor-shell {
    position: relative;
    display: flex;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    height: 100%;
    min-height: 100%;
    flex-direction: column;
    background: var(--ee-bg);
    overflow: hidden;
  }
  .edgeever-viewer-shell { -webkit-user-select: text; user-select: text; }
  .edgeever-editor-toolbar { display: flex; flex: 0 0 auto; align-items: center; gap: 4px; min-height: 40px; overflow-x: auto; padding: 6px 12px; border-block: 1px solid var(--ee-border); background: var(--ee-card); scrollbar-width: none; }
  .edgeever-editor-toolbar::-webkit-scrollbar { display: none; }
  .edgeever-editor-toolbar button { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; width: 36px; min-height: 32px; padding: 0; border: 1px solid transparent; border-radius: 999px; background: transparent; color: var(--ee-text-secondary); }
  .edgeever-editor-toolbar button:active, .edgeever-editor-toolbar button.is-active { border-color: var(--ee-border-strong); background: var(--ee-neutral-fill); color: var(--ee-text); }
  .edgeever-editor-toolbar button:disabled { opacity: 0.38; }
  .edgeever-editor-toolbar .edgeever-ai-toolbar-button { width: auto; gap: 4px; padding: 0 10px; border-color: var(--ee-border-strong); background: var(--ee-neutral-fill); color: var(--ee-text); font-weight: 750; }
  .edgeever-ai-selection-trigger { position: absolute; z-index: 18; display: inline-flex; min-width: 74px; min-height: 38px; align-items: center; justify-content: center; gap: 6px; padding: 0 13px; border: 1px solid var(--ee-border-strong); border-radius: 999px; background: var(--ee-card); color: var(--ee-text); box-shadow: 0 8px 24px rgb(0 0 0 / 20%); font-size: 14px; font-weight: 800; touch-action: manipulation; animation: edgeever-ai-selection-trigger-in 130ms ease-out; }
  .edgeever-ai-selection-trigger:active { border-color: var(--ee-accent); background: var(--ee-neutral-fill); transform: scale(.97); }
  .edgeever-ai-selection-trigger svg { width: 16px; height: 16px; }
  @keyframes edgeever-ai-selection-trigger-in { from { opacity: 0; transform: translateY(4px) scale(.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
  @media (prefers-reduced-motion: reduce) { .edgeever-ai-selection-trigger { animation: none; } }
  .tiptap { min-height: 100%; max-width: 100%; min-width: 0; outline: none; }
  .edgeever-editor-scroll {
    --edgeever-keyboard-inset: 0px;
    min-height: 0;
    min-width: 0;
    flex: 1;
    width: 100%;
    max-width: 100%;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }
  .edgeever-editor-scroll::-webkit-scrollbar,
  .edgeever-ai-panel-body::-webkit-scrollbar,
  .edgeever-ai-result::-webkit-scrollbar,
  .edgeever-slash-menu::-webkit-scrollbar,
  .edgeever-ai-picker-options::-webkit-scrollbar { display: none; }
  .edgeever-ai-selection-hint { position: absolute; z-index: 15; top: 64px; left: 50%; max-width: calc(100% - 32px); transform: translateX(-50%); padding: 9px 13px; border-radius: 999px; background: var(--ee-neutral-solid); color: #fff; font-size: 13px; font-weight: 650; box-shadow: 0 8px 24px rgb(0 0 0 / 24%); }
  .edgeever-slash-menu { position: absolute; z-index: 19; right: 12px; left: 12px; display: grid; max-height: 224px; gap: 2px; overflow-y: auto; padding: 6px; border: 1px solid var(--ee-border); border-radius: 14px; background: var(--ee-card); box-shadow: 0 12px 32px rgb(0 0 0 / 20%); overscroll-behavior: contain; -webkit-overflow-scrolling: touch; scrollbar-width: none; }
  .edgeever-slash-menu.is-above { transform: translateY(-100%); }
  .edgeever-slash-item { display: flex; min-height: 42px; align-items: center; gap: 10px; width: 100%; padding: 6px 10px; border: 0; border-radius: 9px; background: transparent; color: var(--ee-text); text-align: left; font: inherit; font-size: 14px; font-weight: 600; }
  .edgeever-slash-item.is-selected, .edgeever-slash-item:active { background: var(--ee-neutral-fill); color: var(--ee-text); }
  .edgeever-slash-badge { display: inline-flex; min-width: 34px; height: 24px; align-items: center; justify-content: center; border-radius: 7px; background: var(--ee-neutral-fill); color: var(--ee-text-secondary); font-size: 12px; font-weight: 800; }
  .edgeever-slash-empty { padding: 12px 10px; color: var(--ee-text-tertiary); font-size: 13px; text-align: center; }
  .edgeever-ai-undo { position: absolute; z-index: 15; top: 64px; right: 14px; left: 14px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 10px 9px 13px; border-radius: 10px; background: var(--ee-neutral-solid); color: #fff; font-size: 13px; font-weight: 650; box-shadow: 0 8px 24px rgb(0 0 0 / 24%); }
  .edgeever-ai-undo button { min-height: 32px; padding: 0 11px; border: 1px solid rgb(255 255 255 / 28%); border-radius: 8px; background: transparent; color: #f2f2f2; font: inherit; font-weight: 750; }
  .edgeever-ai-panel { position: absolute; z-index: 20; inset: 0; display: flex; min-width: 0; flex-direction: column; background: var(--ee-bg); color: var(--ee-text); }
  .edgeever-ai-panel button, .edgeever-ai-panel input, .edgeever-ai-panel textarea { font: inherit; }
  .edgeever-ai-panel-header { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 12px; min-height: 58px; padding: 10px 14px; border-bottom: 1px solid var(--ee-border); background: var(--ee-card); }
  .edgeever-ai-panel-header div { display: grid; min-width: 0; gap: 2px; }
  .edgeever-ai-panel-header strong { font-size: 16px; }
  .edgeever-ai-panel-header small { color: var(--ee-text-tertiary); font-size: 12px; }
  .edgeever-ai-panel-header > button { width: 36px; height: 36px; border: 0; border-radius: 999px; background: transparent; color: var(--ee-text-secondary); font-size: 25px; }
  .edgeever-ai-panel-body { display: grid; min-height: 0; flex: 1 1 auto; align-content: start; gap: 14px; overflow-y: auto; padding: 14px; scrollbar-width: none; }
  .edgeever-ai-panel label, .edgeever-ai-picker-field { display: grid; gap: 6px; color: var(--ee-text-secondary); font-size: 13px; font-weight: 700; }
  .edgeever-ai-panel input, .edgeever-ai-panel textarea { width: 100%; border: 1px solid var(--ee-border-strong); border-radius: 9px; outline: none; background: var(--ee-card); color: var(--ee-text); font-size: 15px; font-weight: 500; }
  .edgeever-ai-panel input { min-height: 44px; padding: 0 11px; }
  .edgeever-ai-panel textarea { min-height: 78px; resize: vertical; padding: 10px 11px; }
  .edgeever-ai-panel input:focus, .edgeever-ai-panel textarea:focus { border-color: var(--ee-accent); box-shadow: 0 0 0 2px var(--ee-accent-ring); }
  .edgeever-ai-picker-trigger { display: flex; width: 100%; min-height: 46px; align-items: center; justify-content: space-between; gap: 12px; padding: 0 13px; border: 1px solid var(--ee-border-strong); border-radius: 10px; outline: none; background: var(--ee-card); color: var(--ee-text); text-align: left; font-size: 15px; font-weight: 550; }
  .edgeever-ai-picker-trigger:focus-visible, .edgeever-ai-picker-trigger[aria-expanded="true"] { border-color: var(--ee-accent); box-shadow: 0 0 0 2px var(--ee-accent-ring); }
  .edgeever-ai-picker-trigger > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .edgeever-ai-picker-chevron { flex: 0 0 auto; width: 9px; height: 9px; margin: -4px 2px 0 0; border-right: 2px solid var(--ee-text-tertiary); border-bottom: 2px solid var(--ee-text-tertiary); transform: rotate(45deg); }
  .edgeever-ai-picker-backdrop { position: absolute; z-index: 40; inset: 0; display: flex; align-items: flex-end; background: rgb(0 0 0 / 48%); animation: edgeever-ai-picker-fade 150ms ease-out; }
  .edgeever-ai-picker-sheet { display: flex; width: 100%; max-height: min(74%, 560px); min-height: 0; flex-direction: column; padding: 8px 12px max(12px, env(safe-area-inset-bottom)); border: 1px solid var(--ee-border); border-bottom: 0; border-radius: 22px 22px 0 0; background: var(--ee-card); color: var(--ee-text); box-shadow: 0 -18px 48px rgb(0 0 0 / 24%); animation: edgeever-ai-picker-rise 180ms cubic-bezier(.2,.8,.2,1); }
  .edgeever-ai-picker-handle { width: 38px; height: 4px; margin: 0 auto 5px; border-radius: 999px; background: var(--ee-border-strong); }
  .edgeever-ai-picker-header { display: flex; flex: 0 0 auto; min-height: 48px; align-items: center; justify-content: space-between; gap: 12px; padding: 0 4px 4px 8px; }
  .edgeever-ai-picker-header strong { font-size: 17px; font-weight: 780; }
  .edgeever-ai-picker-header button { width: 36px; height: 36px; padding: 0; border: 0; border-radius: 999px; background: var(--ee-neutral-fill); color: var(--ee-text-secondary); font-size: 24px; line-height: 1; }
  .edgeever-ai-picker-options { min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; scrollbar-width: none; }
  .edgeever-ai-picker-options > button { display: flex; width: 100%; min-height: 50px; align-items: center; justify-content: space-between; gap: 14px; padding: 8px 12px; border: 0; border-bottom: 1px solid var(--ee-border); border-radius: 9px; outline: none; background: transparent; color: var(--ee-text); text-align: left; font-size: 15px; font-weight: 550; }
  .edgeever-ai-picker-options > button:last-child { border-bottom-color: transparent; }
  .edgeever-ai-picker-options > button.is-selected { background: var(--ee-neutral-fill); color: var(--ee-text); font-weight: 720; }
  .edgeever-ai-picker-options > button:focus-visible { box-shadow: inset 0 0 0 2px var(--ee-accent); }
  .edgeever-ai-picker-check { display: grid; width: 20px; height: 20px; flex: 0 0 auto; place-items: center; border-radius: 999px; background: var(--ee-neutral-solid); color: #fff; font-size: 13px; font-weight: 850; opacity: 0; }
  .edgeever-ai-picker-options > button.is-selected .edgeever-ai-picker-check { opacity: 1; }
  @keyframes edgeever-ai-picker-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes edgeever-ai-picker-rise { from { transform: translateY(20px); opacity: .7; } to { transform: translateY(0); opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .edgeever-ai-picker-backdrop, .edgeever-ai-picker-sheet { animation: none; } }
  .edgeever-ai-result-heading { display: flex; align-items: center; justify-content: space-between; color: var(--ee-text-secondary); font-size: 13px; font-weight: 750; }
  .edgeever-ai-result-heading small { color: var(--ee-text-secondary); }
  .edgeever-ai-result { min-height: 170px; max-height: min(42vh, 360px); overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 12px; border: 1px solid var(--ee-border); border-radius: 10px; background: var(--ee-card); white-space: pre-wrap; overflow-wrap: anywhere; font-size: 15px; line-height: 1.55; scrollbar-width: none; }
  .edgeever-ai-result > span { color: var(--ee-text-tertiary); }
  .edgeever-ai-refine-row { display: flex; gap: 8px; }
  .edgeever-ai-refine-row input { min-width: 0; flex: 1; }
  .edgeever-ai-refine-row button, .edgeever-ai-panel-footer button { min-height: 40px; padding: 0 12px; border: 1px solid var(--ee-border-strong); border-radius: 9px; background: var(--ee-card); color: var(--ee-text); font-weight: 700; }
  .edgeever-ai-panel button:disabled { opacity: 0.42; }
  .edgeever-ai-progress { margin: 0; color: var(--ee-text-tertiary); font-size: 13px; line-height: 1.45; }
  .edgeever-ai-error { margin: 0; color: ${theme === "dark" ? "#fda4af" : "#be123c"}; font-size: 13px; line-height: 1.45; }
  .edgeever-ai-panel-footer { display: grid; flex: 0 0 auto; gap: 9px; padding: 10px 12px max(10px, env(safe-area-inset-bottom)); border-top: 1px solid var(--ee-border); background: var(--ee-card); }
  .edgeever-ai-panel-footer > div { display: flex; gap: 8px; }
  .edgeever-ai-panel-footer > div button { min-width: 0; flex: 1; }
  .edgeever-ai-panel-footer .is-primary { border-color: var(--ee-neutral-solid); background: var(--ee-neutral-solid); color: #fff; }
  .edgeever-editor-content {
    min-height: 100%;
    max-width: 100%;
    min-width: 0;
    padding: ${options?.viewer ? "18px 16px" : "20px 14px"} calc(32px + var(--edgeever-keyboard-inset));
    scroll-padding-bottom: calc(32px + var(--edgeever-keyboard-inset));
    font-size: 1rem;
    line-height: var(--editor-body-line-height);
    overflow-wrap: anywhere;
    word-break: break-word;
    font-feature-settings: "chws" 1;
    caret-color: ${options?.viewer ? "transparent" : "var(--ee-text)"};
  }
  .edgeever-viewer-content { -webkit-user-select: text; user-select: text; cursor: text; }
  .edgeever-search-match {
    border-radius: 0.2rem;
    background-color: rgb(254 240 138 / 0.8);
    box-shadow: 0 0 0 1px rgb(234 179 8 / 0.25);
  }
  .edgeever-search-match-active {
    background-color: rgb(251 191 36 / 0.9);
    box-shadow: 0 0 0 2px rgb(217 119 6 / 0.45);
  }
  .edgeever-editor-content > :first-child { margin-top: 0; }
  .edgeever-editor-content p {
    margin: 0 0 var(--editor-paragraph-spacing) 0;
    padding: 0;
    max-width: 100%;
    font-size: 1rem;
    line-height: var(--editor-body-line-height);
  }
  .edgeever-editor-content p.is-editor-empty:first-child::before { float: left; height: 0; color: #94a3b8; content: attr(data-placeholder); pointer-events: none; }
  .edgeever-editor-content pre { max-width: 100%; overflow-x: auto; border-radius: 8px; border: 1px solid var(--ee-border); padding: 12px 90px 12px 14px; background: var(--ee-code-bg); color: var(--ee-text-secondary); font-size: 0.88rem; box-shadow: 0 1px 2px var(--ee-shadow); }
  .edgeever-editor-content code { border-radius: 4px; padding: 2px 5px; border: 1px solid var(--ee-border); background: var(--ee-neutral-fill); color: var(--ee-text-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; font-weight: 400; }
  .edgeever-editor-content pre code { padding: 0; border: 0; background: transparent; font-size: inherit; font-weight: normal; color: inherit; }
  /* Rich inline marks mirror the web theme tokens, so Android renders the same note identically. */
  .edgeever-editor-content mark[data-ee-highlight] { border-radius: 2px; padding: 0 2px; color: ${theme === "dark" ? "inherit" : "#2e2d2a"}; font-weight: inherit; }
  .edgeever-editor-content mark[data-ee-highlight="yellow"] { background-color: ${theme === "dark" ? "rgba(217, 181, 82, 0.28)" : "#f6e9b2"}; }
  .edgeever-editor-content mark[data-ee-highlight="green"] { background-color: ${theme === "dark" ? "rgba(116, 178, 128, 0.26)" : "#dcefd8"}; }
  .edgeever-editor-content mark[data-ee-highlight="blue"] { background-color: ${theme === "dark" ? "rgba(112, 162, 206, 0.26)" : "#dceaf6"}; }
  .edgeever-editor-content mark[data-ee-highlight="pink"] { background-color: ${theme === "dark" ? "rgba(209, 122, 134, 0.26)" : "#f7dfdf"}; }
  .edgeever-editor-content mark[data-ee-highlight="purple"] { background-color: ${theme === "dark" ? "rgba(164, 134, 212, 0.26)" : "#e8e0f5"}; }
  .edgeever-editor-content span[data-ee-color="amber"] { color: ${theme === "dark" ? "#e2b06c" : "#a6681b"}; }
  .edgeever-editor-content span[data-ee-color="rose"] { color: ${theme === "dark" ? "#e28b92" : "#ae4a52"}; }
  .edgeever-editor-content span[data-ee-color="sage"] { color: ${theme === "dark" ? "#84be9c" : "#3b7456"}; }
  .edgeever-editor-content span[data-ee-color="slate"] { color: ${theme === "dark" ? "#93b3ce" : "#48647d"}; }
  .edgeever-editor-content span[data-ee-color="violet"] { color: ${theme === "dark" ? "#b69fe0" : "#6d549b"}; }
  .edgeever-editor-content span[data-ee-color="muted"] { color: ${theme === "dark" ? "#9e988e" : "#7d786f"}; }
  /* Tufte annotations: dashed underline in the text, italic note below the paragraph. */
  .edgeever-editor-content .edgeever-annotation { border-bottom: 1.5px dashed ${theme === "dark" ? "#a88d6d" : "#c5a682"}; padding-bottom: 1px; cursor: pointer; }
  .edgeever-editor-content .edgeever-annotation-inline-card {
    margin: 6px 0 10px;
    border-left: 2px dashed ${theme === "dark" ? "#a88d6d" : "#c5a682"};
    border-radius: 0 6px 6px 0;
    padding: 8px 12px;
    background-color: ${theme === "dark" ? "#25231e" : "#f3ece0"};
    color: var(--ee-text-secondary);
    font-family: Georgia, "Songti SC", "STSong", "Noto Serif SC", serif;
    font-style: italic;
    font-size: 0.875em;
    line-height: 1.65;
    cursor: pointer;
    -webkit-user-select: none;
    user-select: none;
  }
  .edgeever-editor-content .tiptap-mathematics-render[data-type="block-math"] { max-width: 100%; margin: 16px 0; overflow-x: auto; overflow-y: hidden; padding: 4px 0; text-align: center; -webkit-overflow-scrolling: touch; }
  .edgeever-editor-content .inline-math-error, .edgeever-editor-content .block-math-error { color: ${theme === "dark" ? "#fda4af" : "#be123c"}; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  /* External hyperlinks (match Web default ProseMirror). Attachment chips override below. */
  .edgeever-editor-content a {
    color: var(--ee-accent);
    font-weight: 500;
    text-decoration: underline;
    text-decoration-color: ${palette.accent}73;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .edgeever-editor-content a:active {
    color: var(--ee-accent);
    text-decoration-color: var(--ee-accent);
  }
  /* Compact attachment chips: still ≥48px touch height, less vertical bulk than 58px. */
  .edgeever-editor-content a.edgeever-attachment-link, .edgeever-editor-content a[href*="/api/v1/resources/"] {
    display: flex;
    min-width: 0;
    max-width: 100%;
    min-height: 48px;
    align-items: center;
    gap: 8px;
    margin: 6px 0;
    border: 1px solid var(--ee-border-strong);
    border-radius: 10px;
    padding: 7px 10px;
    background: var(--ee-card);
    color: var(--ee-text);
    font-size: 0.93rem;
    font-weight: 700;
    line-height: 1.3;
    text-decoration: none;
    overflow: hidden;
  }
  .edgeever-editor-content a.edgeever-attachment-link::before, .edgeever-editor-content a[href*="/api/v1/resources/"]::before {
    display: inline-flex;
    width: 30px;
    height: 30px;
    flex: 0 0 30px;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    background: var(--ee-neutral-fill);
    color: var(--ee-text-secondary);
    content: "FILE";
    font-size: 8px;
    font-weight: 800;
    letter-spacing: -0.2px;
  }
  .edgeever-editor-content a.edgeever-attachment-kind-image::before { background: var(--ee-neutral-fill); color: var(--ee-text-secondary); content: "▧"; font-size: 20px; }
  .edgeever-editor-content a.edgeever-attachment-kind-audio::before { background: ${theme === "dark" ? "#0c4a6e" : "#f0f9ff"}; color: ${theme === "dark" ? "#7dd3fc" : "#0ea5e9"}; content: "♪"; font-size: 21px; }
  .edgeever-editor-content a.edgeever-attachment-kind-video::before { background: ${theme === "dark" ? "#881337" : "#fff1f2"}; color: ${theme === "dark" ? "#fda4af" : "#f43f5e"}; content: "▶"; font-size: 15px; }
  .edgeever-editor-content a.edgeever-attachment-kind-pdf::before { background: ${theme === "dark" ? "#881337" : "#fff1f2"}; color: ${theme === "dark" ? "#fda4af" : "#e11d48"}; content: "PDF"; }
  .edgeever-editor-content a.edgeever-attachment-kind-spreadsheet::before { background: var(--ee-neutral-fill); color: var(--ee-text-secondary); content: "XLS"; }
  .edgeever-editor-content a.edgeever-attachment-kind-document::before { background: ${theme === "dark" ? "#1e3a8a" : "#eff6ff"}; color: ${theme === "dark" ? "#93c5fd" : "#2563eb"}; content: "DOC"; }
  .edgeever-editor-content a.edgeever-attachment-kind-presentation::before { background: ${theme === "dark" ? "#7c2d12" : "#fff7ed"}; color: ${theme === "dark" ? "#fdba74" : "#f97316"}; content: "PPT"; }
  .edgeever-editor-content a.edgeever-attachment-kind-archive::before { background: ${theme === "dark" ? "#713f12" : "#fffbeb"}; color: ${theme === "dark" ? "#fde68a" : "#d97706"}; content: "ZIP"; }
  .edgeever-editor-content a.edgeever-attachment-kind-code::before { background: ${theme === "dark" ? "#581c87" : "#faf5ff"}; color: ${theme === "dark" ? "#d8b4fe" : "#8b5cf6"}; content: "</>"; }
  .edgeever-editor-content a.edgeever-attachment-kind-text::before { background: var(--ee-neutral-fill); color: var(--ee-text-tertiary); content: "TXT"; }
  .edgeever-editor-content a.edgeever-attachment-kind-apk::before { background: var(--ee-neutral-fill); color: var(--ee-text-secondary); content: "APK"; }
  .edgeever-editor-content a.edgeever-attachment-kind-exe::before { background: ${theme === "dark" ? "#0c4a6e" : "#f0f9ff"}; color: ${theme === "dark" ? "#7dd3fc" : "#0284c7"}; content: "EXE"; }
  .edgeever-editor-content a.edgeever-attachment-kind-dmg::before { background: ${theme === "dark" ? "#4c1d95" : "#f5f3ff"}; color: ${theme === "dark" ? "#c4b5fd" : "#7c3aed"}; content: "DMG"; }
  .edgeever-editor-content a.edgeever-attachment-kind-linux::before { background: ${theme === "dark" ? "#7c2d12" : "#fff7ed"}; color: ${theme === "dark" ? "#fdba74" : "#ea580c"}; content: "LINUX"; }
  .edgeever-editor-content a.edgeever-attachment-kind-executable::before { background: var(--ee-neutral-fill); color: var(--ee-text-secondary); content: "BIN"; }
  .edgeever-editor-content a.edgeever-attachment-kind-book::before { background: ${theme === "dark" ? "#78350f" : "#fef3c7"}; color: ${theme === "dark" ? "#fcd34d" : "#b45309"}; content: "BOOK"; }
  .edgeever-editor-content a.edgeever-attachment-kind-font::before { background: ${theme === "dark" ? "#312e81" : "#e0e7ff"}; color: ${theme === "dark" ? "#a5b4fc" : "#4f46e5"}; content: "FONT"; }
  .edgeever-editor-content a.edgeever-attachment-kind-diskimage::before { background: ${theme === "dark" ? "#164e63" : "#cffafe"}; color: ${theme === "dark" ? "#67e8f9" : "#0891b2"}; content: "ISO"; }
  .edgeever-editor-content a.edgeever-attachment-kind-database::before { background: ${theme === "dark" ? "#701a75" : "#fae8ff"}; color: ${theme === "dark" ? "#f0abfc" : "#c026d3"}; content: "DB"; }
  .edgeever-editor-content a.edgeever-attachment-kind-design::before { background: ${theme === "dark" ? "#831843" : "#fdf2f8"}; color: ${theme === "dark" ? "#f9a8d4" : "#db2777"}; content: "DES"; }
  .edgeever-editor-content a.edgeever-attachment-kind-model3d::before { background: ${theme === "dark" ? "#1e3a8a" : "#eff6ff"}; color: ${theme === "dark" ? "#93c5fd" : "#2563eb"}; content: "3D"; }
  .edgeever-editor-content a.edgeever-attachment-kind-script::before { background: var(--ee-neutral-fill); color: var(--ee-text-secondary); content: "SHELL"; }
  .edgeever-editor-content a.edgeever-attachment-kind-log::before { background: ${theme === "dark" ? "#27282a" : "#f4f4f5"}; color: ${theme === "dark" ? "#a1a1aa" : "#71717a"}; content: "LOG"; }
  .edgeever-editor-content a.edgeever-attachment-kind-certificate::before { background: ${theme === "dark" ? "#713f12" : "#fefce8"}; color: ${theme === "dark" ? "#fde047" : "#ca8a04"}; content: "KEY"; }
  .edgeever-editor-content a.edgeever-attachment-kind-diagram::before { background: var(--ee-neutral-fill); color: var(--ee-text-secondary); content: "DIAG"; }
  .edgeever-editor-content {
    --edgeever-video-border: var(--ee-border-strong);
    --edgeever-video-divider: var(--ee-border);
    --edgeever-video-stage: ${theme === "dark" ? "#0b0c0e" : "#2a3037"};
  }
  ${NATIVE_VIDEO_PREVIEW_CSS}
  .edgeever-editor-content .edgeever-unsupported-content {
    border: 1px dashed var(--ee-border-strong);
    border-radius: 8px;
    background: var(--ee-card);
    color: var(--ee-text-secondary);
    font-size: 12px;
    font-weight: 600;
  }
  ${DETAILS_EDITOR_CSS}
  .edgeever-editor-content .edgeever-unsupported-content--block { display: block; margin: 8px 0; padding: 12px; }
  .edgeever-editor-content .edgeever-unsupported-content--inline { display: inline-block; margin: 0 2px; padding: 2px 6px; }
  .edgeever-editor-content .edgeever-unsupported-mark { border-bottom: 1px dashed var(--ee-text-tertiary); }
  .edgeever-editor-content .edgeever-bookmark-card {
    margin: 12px 0;
    border: 1px solid var(--ee-border);
    border-radius: 12px;
    overflow: hidden;
    background: var(--ee-card);
  }
  .edgeever-editor-content .edgeever-bookmark-card-link {
    display: flex;
    align-items: stretch;
    justify-content: space-between;
    gap: 12px;
    text-decoration: none;
    color: inherit;
  }
  .edgeever-editor-content .edgeever-bookmark-card-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
    padding: 12px 14px;
  }
  .edgeever-editor-content .edgeever-bookmark-card-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--ee-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .edgeever-editor-content .edgeever-bookmark-card-description {
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--ee-text-tertiary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .edgeever-editor-content .edgeever-bookmark-card-domain {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--ee-text-tertiary);
  }
  .edgeever-editor-content .edgeever-bookmark-card-favicon { width: 14px; height: 14px; border-radius: 2px; object-fit: contain; }
  .edgeever-editor-content .edgeever-bookmark-card-cover { width: 104px; max-height: 96px; object-fit: cover; flex-shrink: 0; }
  .edgeever-editor-content a.edgeever-attachment-link::after, .edgeever-editor-content a[href*="/api/v1/resources/"]::after {
    margin-left: auto;
    flex: 0 0 auto;
    color: var(--ee-text-tertiary);
    content: attr(data-attachment-meta) "  ⋯";
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
  }
  .edgeever-code-block, .edgeever-mermaid-code-block { position: relative; margin: 18px 0; overflow: visible; background: transparent; }
  .edgeever-code-language-label { display: block; margin: 0 0 6px 2px; color: var(--ee-text-tertiary); font-size: 12px; font-weight: 600; line-height: 1.4; }
  .edgeever-code-language-label[hidden] { display: none; }
  .edgeever-code-copy-button { position: absolute; top: 8px; right: 8px; z-index: 1; border: 1px solid var(--ee-border-strong); border-radius: 6px; padding: 5px 8px; background: var(--ee-card); color: var(--ee-text-secondary); font: inherit; font-size: 12px; line-height: 1.35; }
  .edgeever-code-copy-button:active { border-color: var(--ee-accent); color: var(--ee-text); }
  .edgeever-mermaid-code-block > pre { display: none; margin: 8px 0 0; }
  .edgeever-mermaid-code-block.is-source-visible > pre { display: block; }
  .edgeever-mermaid-preview { display: flex; min-height: 72px; align-items: center; justify-content: flex-start; overflow-x: auto; padding: 8px 4px; background: transparent; }
  .edgeever-mermaid-preview[hidden] { display: none; }
  .edgeever-mermaid-svg { display: flex; width: max-content; min-width: 100%; flex: none; justify-content: center; }
  .edgeever-mermaid-svg svg { display: block; max-width: none; max-height: none; flex: none; }
  .edgeever-mermaid-message, .edgeever-mermaid-error { margin: 0; font-size: 14px; line-height: 1.5; text-align: center; }
  .edgeever-mermaid-message { color: var(--ee-text-tertiary); }
  .edgeever-mermaid-error { color: ${theme === "dark" ? "#fda4af" : "#be123c"}; }
  .edgeever-editor-content img { display: block; max-width: 100%; height: auto; margin: 14px auto; border-radius: 10px; }
  .grid-height-picker { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 14px; }
  .grid-height-picker select { padding: 6px; font: inherit; background: transparent; color: inherit; border: 1px solid #94a3b8; border-radius: 6px; }
  [data-grid-height="low"] { --grid-height: 40px; --grid-lines: 1; }
  [data-grid-height="medium"] { --grid-height: 64px; --grid-lines: 2; }
  [data-grid-height="high"] { --grid-height: 88px; --grid-lines: 3; }
  [data-grid-height="extraHigh"] { --grid-height: 136px; --grid-lines: 5; }
  [data-grid-height] .edgeever-viewer-content td { box-sizing: border-box; height: var(--grid-height, 40px); }
  [data-grid-height="low"] .edgeever-viewer-content td { vertical-align: middle; }
  [data-grid-height] .edgeever-viewer-content td p {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--grid-lines, none);
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: 22px;
  }
  .edgeever-editor-content .selectedCell::after { position: absolute; inset: 0; content: ""; pointer-events: none; background: ${theme === "dark" ? "rgba(232, 234, 237, 0.12)" : "rgba(42, 48, 55, 0.1)"}; }
  .edgeever-image-upload-placeholder { position: relative; max-width: 100%; min-height: 112px; margin: 14px auto; overflow: hidden; border-radius: 10px; background: var(--ee-neutral-fill); }
  .edgeever-image-upload-preview { display: block; width: 100%; max-height: 360px; margin: 0 !important; object-fit: contain; border-radius: 10px; }
  .edgeever-image-upload-overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 10px; border-radius: 10px; background: rgba(15, 23, 42, 0.38); color: #fff; font-size: 14px; font-weight: 600; text-shadow: 0 1px 2px rgba(15, 23, 42, 0.45); }
  .edgeever-image-node, .edgeever-image-upload-result { position: relative; display: block; max-width: 100%; margin: 12px auto; line-height: 0; -webkit-user-select: none; user-select: none; }
  .edgeever-image-node.is-loading, .edgeever-image-node.is-failed { min-height: 120px; overflow: hidden; border-radius: 10px; border: 1px solid var(--ee-image-border); background: var(--ee-image-placeholder-bg); }
  .edgeever-image-loading { display: flex; min-height: 120px; align-items: center; justify-content: center; gap: 10px; padding: 16px; color: var(--ee-text-tertiary); font-size: 13px; font-weight: 600; line-height: 1.3; }
  .edgeever-image-loading[hidden] { display: none; }
  .edgeever-image-loading-label { text-align: center; }
  .edgeever-image-retry-button { display: inline-flex; min-height: 44px; appearance: none; align-items: center; justify-content: center; border: 0; border-radius: 8px; padding: 8px 12px; background: transparent; color: inherit; font: inherit; text-align: center; cursor: pointer; }
  .edgeever-image-retry-button-overlay { color: #ffffff; }
  .edgeever-image-node > img, .edgeever-image-upload-result > img { display: block; width: 100%; margin: 0; border-radius: 10px; border: 1px solid var(--ee-image-border); -webkit-touch-callout: none; }
  .edgeever-image-node > img[hidden] { display: none; }
  ${NATIVE_IMAGE_GALLERY_CSS}
  .edgeever-image-node.is-selected > img, .edgeever-image-upload-result.is-selected > img { outline: 2px solid ${theme === "dark" ? "rgba(148, 163, 184, 0.72)" : "rgba(71, 85, 105, 0.55)"}; outline-offset: 2px; }
  .edgeever-native-gallery-content > .edgeever-image-node.is-selected { outline: 2px solid ${theme === "dark" ? "rgba(148, 163, 184, 0.72)" : "rgba(71, 85, 105, 0.55)"}; outline-offset: 1px; }
  .edgeever-native-gallery-content > .edgeever-image-node.is-selected > img { outline: none; }
  .edgeever-image-actions { position: absolute; right: 6px; bottom: 6px; z-index: 3; display: inline-flex; width: 32px; height: 32px; appearance: none; align-items: center; justify-content: center; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 999px; background: rgba(15, 23, 42, 0.68); color: #ffffff; font-size: 18px; font-weight: 700; line-height: 1; -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); box-shadow: 0 2px 8px rgba(15, 23, 42, 0.24); }
  .edgeever-image-actions[hidden] { display: none; }
  .edgeever-image-size-controls { position: absolute; top: 8px; left: 50%; z-index: 2; display: flex; width: max-content; max-width: calc(100vw - 40px); align-items: center; gap: 3px; transform: translateX(-50%); border: 1px solid var(--ee-border); border-radius: 9px; padding: 4px; background: var(--ee-card); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18); line-height: 1.15; }
  .edgeever-image-size-controls[hidden] { display: none; }
  .edgeever-image-size-button { display: inline-flex; min-width: 52px; min-height: 38px; appearance: none; align-items: center; justify-content: center; border: 0; border-radius: 7px; padding: 4px 7px; background: transparent; color: var(--ee-text-secondary); font: inherit; font-size: 12px; font-weight: 700; }
  .edgeever-image-size-button.is-active { background: var(--ee-accent-soft); color: var(--ee-text); }
  .edgeever-image-upload-spinner { width: 18px; height: 18px; border: 2px solid var(--ee-border-strong); border-top-color: var(--ee-text-secondary); border-radius: 999px; animation: edgeever-image-upload-spin 0.8s linear infinite; }
  @keyframes edgeever-image-upload-spin { to { transform: rotate(360deg); } }
  .edgeever-editor-content hr { margin: 24px 0; border: 0; border-top: 1px solid var(--ee-border-strong); }
  /* PHYCAT-inspired reading details: rounded soft H2 strip, modern code blocks,
     clean table frames and an accent bar on blockquotes. Higher specificity than
     the structural rules so the decoration follows every palette. */
  .edgeever-editor-shell .edgeever-editor-content h2 {
    padding: 0.2em 0.6em;
    border-radius: 12px;
    background: var(--ee-accent-soft);
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  .edgeever-editor-shell .edgeever-editor-content blockquote {
    border-left: 3px solid var(--ee-accent);
    border-radius: 10px;
    background: var(--ee-accent-soft);
    color: var(--ee-text-secondary);
  }
  /* GitHub Alerts stay plain standard Markdown; these rules only skin the
     decoration the shared editor adds. Soft tints read calmly on the warm
     paper surface and in dark mode. The attribute selector outranks the
     accent-bar blockquote above. */
  .edgeever-editor-shell .edgeever-editor-content blockquote.edgeever-callout[data-callout-kind] {
    border-left: 3px solid var(--ee-callout-border);
    border-radius: 6px;
    padding: 10px 14px;
    background: var(--ee-callout-bg);
  }
  .edgeever-editor-shell .edgeever-editor-content blockquote.edgeever-callout[data-callout-kind="note"] {
    --ee-callout-border: ${theme === "dark" ? "#6E9BC8" : "#4B78A6"};
    --ee-callout-bg: ${theme === "dark" ? "rgba(75, 120, 166, 0.14)" : "#EEF3F8"};
    --ee-callout-title: ${theme === "dark" ? "#95BCE2" : "#365E87"};
  }
  .edgeever-editor-shell .edgeever-editor-content blockquote.edgeever-callout[data-callout-kind="tip"] {
    --ee-callout-border: ${theme === "dark" ? "#68B28B" : "#3A7D5B"};
    --ee-callout-bg: ${theme === "dark" ? "rgba(58, 125, 91, 0.14)" : "#EEF5F0"};
    --ee-callout-title: ${theme === "dark" ? "#8CCCA9" : "#2B6246"};
  }
  .edgeever-editor-shell .edgeever-editor-content blockquote.edgeever-callout[data-callout-kind="important"] {
    --ee-callout-border: ${theme === "dark" ? "#A98AD6" : "#7A57A8"};
    --ee-callout-bg: ${theme === "dark" ? "rgba(122, 87, 168, 0.15)" : "#F3EFF9"};
    --ee-callout-title: ${theme === "dark" ? "#C3ABEA" : "#5E3F88"};
  }
  .edgeever-editor-shell .edgeever-editor-content blockquote.edgeever-callout[data-callout-kind="warning"] {
    --ee-callout-border: ${theme === "dark" ? "#DBA148" : "#B8781A"};
    --ee-callout-bg: ${theme === "dark" ? "rgba(184, 120, 26, 0.15)" : "#FBF4E5"};
    --ee-callout-title: ${theme === "dark" ? "#EAB96B" : "#8E5A0E"};
  }
  .edgeever-editor-shell .edgeever-editor-content blockquote.edgeever-callout[data-callout-kind="caution"] {
    --ee-callout-border: ${theme === "dark" ? "#DB7982" : "#B84750"};
    --ee-callout-bg: ${theme === "dark" ? "rgba(184, 71, 80, 0.15)" : "#FAEEEE"};
    --ee-callout-title: ${theme === "dark" ? "#EA9AA1" : "#923139"};
  }
  .edgeever-editor-shell .edgeever-editor-content .edgeever-callout-tag {
    color: var(--ee-callout-title);
    font-size: 0.85em;
    font-weight: 650;
    letter-spacing: 0.03em;
  }
  .edgeever-editor-shell .edgeever-editor-content pre {
    border: 1px solid var(--ee-border);
    border-radius: 12px;
    background: var(--ee-code-bg);
    color: var(--ee-text);
    box-shadow: none;
  }
  .edgeever-editor-shell .edgeever-editor-content :not(pre) > code {
    border: 1px solid var(--ee-border);
    border-radius: 6px;
    background: var(--ee-neutral-fill);
    color: var(--ee-text-secondary);
  }
  .edgeever-editor-shell .edgeever-editor-content .tableWrapper {
    border: 1px solid var(--ee-border);
    border-radius: 12px;
    background: var(--ee-card);
  }
  .edgeever-editor-shell .edgeever-editor-content th {
    background: var(--ee-sidebar);
    color: var(--ee-text);
  }
  .edgeever-editor-shell .edgeever-editor-content tbody > tr:nth-child(even) > td {
    background: var(--ee-neutral-fill);
  }
`;
};
