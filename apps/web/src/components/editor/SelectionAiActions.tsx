import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function SelectionAiActions({
  onExplain,
  onTranslate,
  onAsk,
  onCopyMarkdown,
  embedded = false,
}: {
  onExplain: () => void;
  onTranslate: () => void;
  onAsk: () => void;
  onCopyMarkdown?: () => void;
  /** Sits inside the selection bubble card, so it drops its own frame. */
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const buttonClassName = embedded ? "h-7 px-2 text-xs" : undefined;
  return (
    <div
      role="toolbar"
      aria-label={t("aiAssistant.sidebar.selection.actions")}
      className={cn(
        "flex items-center gap-0.5",
        !embedded && "rounded-lg border border-slate-200 bg-card p-1 shadow-lg",
      )}
      data-selection-ai-menu=""
      onMouseDown={(event) => event.preventDefault()}
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={cn("text-slate-950", buttonClassName)}
        data-selection-ai-action="explain"
        onClick={onExplain}
      >
        {t("aiAssistant.sidebar.selection.explain")}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={cn("text-slate-950", buttonClassName)}
        data-selection-ai-action="translate"
        onClick={onTranslate}
      >
        {t("aiAssistant.sidebar.selection.translate")}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={cn("font-normal text-slate-500", buttonClassName)}
        data-selection-ai-action="ask"
        onClick={onAsk}
      >
        {t("aiAssistant.sidebar.selection.ask")}
      </Button>
      {onCopyMarkdown ? (
        <>
          <span
            aria-hidden="true"
            className={cn("mx-0.5 h-4 w-px", embedded ? "bg-[var(--workspace-divider)]" : "bg-slate-200")}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="text-slate-700"
                aria-label={t("editor.copySelectedMarkdown")}
                data-selection-ai-action="copy-markdown"
                onClick={onCopyMarkdown}
              >
                <Copy className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("editor.copySelectedMarkdown")}</TooltipContent>
          </Tooltip>
        </>
      ) : null}
    </div>
  );
}
