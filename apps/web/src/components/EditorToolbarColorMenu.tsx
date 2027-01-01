import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Compact swatch menu shared by the highlight and text-color toolbar buttons. */
export const EditorToolbarColorMenu = <Value extends string,>({
  title,
  icon,
  active,
  activeValue,
  clearLabel,
  disabled,
  labelFor,
  renderSwatch,
  swatches,
  onClear,
  onClosed,
  onPick,
}: {
  title: string;
  icon: ReactNode;
  active: boolean;
  activeValue: string | null;
  clearLabel: string;
  disabled: boolean;
  labelFor: (value: Value) => string;
  renderSwatch: (value: Value) => ReactNode;
  swatches: readonly Value[];
  onClear: () => void;
  /** Radix returns focus to the trigger; hand it back to the editor instead. */
  onClosed: () => void;
  onPick: (value: Value) => void;
}) => (
  <DropdownMenu>
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuTrigger asChild>
          <button
            className={cn(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 transition disabled:pointer-events-none disabled:opacity-40",
              active
                ? "bg-slate-200/80 text-slate-900"
                : "bg-transparent hover:bg-slate-100 hover:text-slate-800"
            )}
            type="button"
            aria-label={title}
            aria-pressed={active || undefined}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
          >
            {icon}
          </button>
        </DropdownMenuTrigger>
      </TooltipTrigger>
      <TooltipContent side="bottom">{title}</TooltipContent>
    </Tooltip>
    <DropdownMenuContent
      align="start"
      className="w-44 border border-slate-200 bg-card p-1.5 shadow-md"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onClosed();
      }}
    >
      <DropdownMenuLabel className="px-1 pb-1 text-xs text-slate-500">{title}</DropdownMenuLabel>
      <div className="grid grid-cols-3 gap-1">
        {swatches.map((value) => (
          <DropdownMenuItem
            key={value}
            aria-label={labelFor(value)}
            className={cn(
              "flex h-8 cursor-pointer items-center justify-center rounded-md p-0 outline-none focus:bg-slate-100",
              activeValue === value && "ring-1 ring-slate-400"
            )}
            onSelect={() => onPick(value)}
          >
            {renderSwatch(value)}
          </DropdownMenuItem>
        ))}
      </div>
      <DropdownMenuItem className="mt-1 justify-center text-xs text-slate-500" onSelect={onClear}>
        {clearLabel}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);
