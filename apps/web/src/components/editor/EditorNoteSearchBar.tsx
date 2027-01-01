import { useEffect, type KeyboardEvent, type RefObject } from "react";
import { ChevronLeft, ChevronRight, Regex, ReplaceAll, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconTooltip } from "@/components/editor/EditorPaneChrome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const EditorNoteSearchBar = ({
  inputRef,
  focusRequestToken = 0,
  query,
  replacement,
  replaceOpen,
  readOnly,
  regexEnabled = false,
  regexInvalid = false,
  matchCount,
  matchLabel,
  onQueryChange,
  onReplacementChange,
  onToggleRegex,
  onMoveMatch,
  onReplaceAll,
  onClose,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  focusRequestToken?: number;
  query: string;
  replacement: string;
  replaceOpen: boolean;
  readOnly: boolean;
  regexEnabled?: boolean;
  regexInvalid?: boolean;
  matchCount: number;
  matchLabel: string;
  onQueryChange: (query: string) => void;
  onReplacementChange: (replacement: string) => void;
  onToggleRegex?: () => void;
  onMoveMatch: (direction: -1 | 1) => void;
  onReplaceAll: () => void;
  onClose: () => void;
}) => {
  const { t } = useTranslation();

  useEffect(() => {
    if (!focusRequestToken) return;
    const focusInput = () => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    };
    focusInput();
    const frame = window.requestAnimationFrame(focusInput);
    return () => window.cancelAnimationFrame(frame);
  }, [focusRequestToken, inputRef]);
  const handleEscape = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return false;
    event.preventDefault();
    onClose();
    return true;
  };

  return (
    <div
      className="pointer-events-auto flex w-[min(calc(100vw-1.5rem),27rem)] flex-col gap-1.5 rounded-xl border border-[var(--workspace-divider)] bg-[var(--ee-diagram-surface,hsl(var(--card)))] px-2.5 py-2 shadow-[0_8px_24px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
      data-editor-note-search-bar=""
    >
      <div className="flex items-center gap-1">
        <Search className="ml-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <Input
          ref={inputRef}
          value={query}
          className={cn(
            "h-7 min-w-0 flex-1 bg-transparent px-2 text-xs",
            regexEnabled && regexInvalid && "border-rose-400 focus-visible:ring-rose-400",
          )}
          aria-invalid={regexEnabled && regexInvalid ? true : undefined}
          placeholder={t("editor.searchPlaceholder")}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (handleEscape(event)) return;
            if (event.key === "Enter") {
              event.preventDefault();
              onMoveMatch(event.shiftKey ? -1 : 1);
            }
          }}
        />
        {onToggleRegex ? (
          <IconTooltip label={t("editor.searchRegex")}>
            <Button
              size="icon"
              variant={regexEnabled ? "soft" : "ghost"}
              type="button"
              className="h-7 w-7 shrink-0"
              aria-label={t("editor.searchRegex")}
              aria-pressed={regexEnabled}
              onClick={onToggleRegex}
            >
              <Regex className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </IconTooltip>
        ) : null}
        <span
          className={cn(
            "min-w-[2.75rem] shrink-0 text-center text-[11px] tabular-nums",
            query.length > 0 && matchCount === 0 ? "text-rose-500" : "text-slate-500",
          )}
          aria-live="polite"
        >
          {matchLabel}
        </span>
        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label={t("editor.previousSearchResult")} disabled={matchCount === 0} onClick={() => onMoveMatch(-1)}>
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>
        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label={t("editor.nextSearchResult")} disabled={matchCount === 0} onClick={() => onMoveMatch(1)}>
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label={t("editor.closeSearch")} onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      {replaceOpen ? (
        <div className="flex items-center gap-1.5 pl-5">
          <Input
            value={replacement}
            className="h-7 min-w-0 flex-1 bg-transparent px-2 text-xs"
            placeholder={t("editor.replacePlaceholder")}
            disabled={readOnly}
            onChange={(event) => onReplacementChange(event.target.value)}
            onKeyDown={(event) => {
              if (handleEscape(event)) return;
              if (event.key === "Enter") {
                event.preventDefault();
                onReplaceAll();
              }
            }}
          />
          <Button size="sm" variant="solid" className="h-7 shrink-0 px-2 text-xs" aria-label={t("editor.replaceAll")} disabled={readOnly || matchCount === 0} onClick={onReplaceAll}>
            <ReplaceAll className="h-3.5 w-3.5" />
            {t("editor.replaceAll")}
          </Button>
        </div>
      ) : null}
    </div>
  );
};
