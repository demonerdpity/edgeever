import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import { MessageSquarePlus } from "lucide-react";
import { generateAnnotationId } from "@edgeever/shared";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dispatchAnnotationOpen } from "@/components/editor/editor-annotation-events";
import { cn } from "@/lib/utils";

/** Toolbar entry for Tufte annotations: write, edit or delete the note on the selection. */
export const EditorToolbarAnnotationMenu = ({
  editor,
  disabled,
}: {
  editor: Editor | null;
  disabled: boolean;
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [targetId, setTargetId] = useState<string | null>(null);

  const hasAnnotation = Boolean(editor?.isActive("annotation"));
  const selectionEmpty = editor ? editor.state.selection.empty : true;
  const canAnnotate = Boolean(editor) && (hasAnnotation || !selectionEmpty);

  const handleOpenChange = (next: boolean) => {
    if (next && editor) {
      const attributes = hasAnnotation ? editor.getAttributes("annotation") : null;
      setTargetId(typeof attributes?.id === "string" ? attributes.id : null);
      setDraft(typeof attributes?.comment === "string" ? attributes.comment : "");
    }
    setOpen(next);
  };

  const save = () => {
    const comment = draft.trim();
    if (!editor || !comment) return;
    const id = targetId ?? generateAnnotationId();
    editor.chain().focus().setAnnotation({ id, comment }).run();
    // Lets the canvas open the new card, so the note appears in the rail at once.
    if (!targetId) dispatchAnnotationOpen(id);
    setOpen(false);
  };

  const remove = () => {
    if (!editor || !targetId) return;
    editor.chain().focus().removeAnnotationById(targetId).run();
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 transition disabled:pointer-events-none disabled:opacity-40",
                hasAnnotation
                  ? "bg-slate-200/80 text-slate-900"
                  : "bg-transparent hover:bg-slate-100 hover:text-slate-800"
              )}
              type="button"
              aria-label={t("editorToolbar.annotation")}
              aria-pressed={hasAnnotation || undefined}
              disabled={disabled || !canAnnotate}
              onMouseDown={(event) => event.preventDefault()}
            >
              <MessageSquarePlus className="h-4 w-4" />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t("editorToolbar.annotation")}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        className="w-72 border border-slate-200 bg-card p-2 shadow-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
      >
        <div className="mb-1 px-1 text-xs text-slate-500">{t("editorToolbar.annotationTitle")}</div>
        <textarea
          autoFocus
          value={draft}
          rows={3}
          aria-label={t("editorToolbar.annotationTitle")}
          placeholder={t("editorToolbar.annotationPlaceholder")}
          className="w-full resize-none rounded-md border border-slate-200 bg-transparent px-2 py-1.5 text-sm leading-6 text-slate-800 outline-none focus:border-slate-400"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            }
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-2 px-1">
          <span className="text-[11px] text-slate-400">{t("editorToolbar.annotationHint")}</span>
          <div className="flex items-center gap-1">
            {targetId ? (
              <button
                type="button"
                className="rounded px-2 py-1 text-xs text-slate-500 hover:text-rose-600"
                onClick={remove}
              >
                {t("editorToolbar.annotationDelete")}
              </button>
            ) : null}
            <button
              type="button"
              className="rounded px-2 py-1 text-xs text-slate-500 hover:text-slate-900"
              onClick={() => setOpen(false)}
            >
              {t("editorToolbar.annotationCancel")}
            </button>
            <button
              type="button"
              className="rounded bg-slate-800 px-2 py-1 text-xs font-medium text-slate-50 disabled:opacity-40"
              disabled={!draft.trim()}
              onClick={save}
            >
              {t("editorToolbar.annotationSave")}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};
