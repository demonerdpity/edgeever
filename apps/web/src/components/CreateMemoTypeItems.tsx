import type { ComponentType, ReactNode } from "react";
import {
  BrainCircuit,
  Component,
  FileText,
  GitFork,
  Image as ImageIcon,
  LayoutTemplate,
  PenTool,
  PieChart,
  Shapes,
  Table2,
  Upload,
  Workflow,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { NoteCreateKind } from "@edgeever/shared";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";

const GROUP_LABEL_CLASS = "px-2 py-1 text-[11px] font-medium leading-4 text-slate-500";
const MENU_ITEM_CLASS = "gap-2 text-xs leading-5";

type MenuGroupPrimitive = ComponentType<{ children?: ReactNode }>;
type MenuLabelPrimitive = ComponentType<{ className?: string; children?: ReactNode }>;
type MenuItemPrimitive = ComponentType<{ className?: string; onSelect?: () => void; children?: ReactNode }>;
type MenuSeparatorPrimitive = ComponentType<{ className?: string }>;

type MenuParts = {
  Group: MenuGroupPrimitive;
  Label: MenuLabelPrimitive;
  Item: MenuItemPrimitive;
  Separator: MenuSeparatorPrimitive;
};

export type CreateMemoTypeItemsProps = {
  onCreateMemo: (kind?: NoteCreateKind) => void;
  onOpenTemplates?: () => void;
  onOpenImport?: () => void;
};

const CreateMemoTypeMenuItems = ({
  parts: { Group, Label, Item, Separator },
  onCreateMemo,
  onOpenTemplates,
  onOpenImport,
}: CreateMemoTypeItemsProps & { parts: MenuParts }) => {
  const { t } = useTranslation();

  return (
    <>
      <Group>
        <Label className={GROUP_LABEL_CLASS}>{t("diagram.createGroups.docsAndData")}</Label>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo()}>
          <FileText className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.normalNote")}</span>
        </Item>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("table")}>
          <Table2 className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("structuredTable.name")}</span>
        </Item>
      </Group>

      <Separator />

      <Group>
        <Label className={GROUP_LABEL_CLASS}>{t("diagram.createGroups.diagramsAndWhiteboard")}</Label>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("mindmap")}>
          <BrainCircuit className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.createTypes.mindmap")}</span>
        </Item>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("drawio")}>
          <Shapes className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.createTypes.drawio")}</span>
        </Item>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("mind-map")}>
          <GitFork className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.mindMap")}</span>
        </Item>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("flowchart")}>
          <Workflow className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.flowchart")}</span>
        </Item>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("architecture")}>
          <Component className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("diagram.architecture")}</span>
        </Item>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("whiteboard")}>
          <PenTool className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("whiteboard.menuLabel")}</span>
        </Item>
      </Group>

      <Separator />

      <Group>
        <Label className={GROUP_LABEL_CLASS}>{t("diagram.createGroups.visuals")}</Label>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("infographic")}>
          <PieChart className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("infographic.name")}</span>
        </Item>
        <Item className={MENU_ITEM_CLASS} onSelect={() => onCreateMemo("poster")}>
          <ImageIcon className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("poster.name")}</span>
        </Item>
      </Group>

      {(onOpenTemplates || onOpenImport) && (
        <>
          <Separator />
          {onOpenTemplates && (
            <Item className={MENU_ITEM_CLASS} onSelect={onOpenTemplates}>
              <LayoutTemplate className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t("templates.useTemplate")}</span>
            </Item>
          )}
          {onOpenImport && (
            <Item className={MENU_ITEM_CLASS} onSelect={onOpenImport}>
              <Upload className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t("noteImport.importNotes")}</span>
            </Item>
          )}
        </>
      )}
    </>
  );
};

const dropdownParts: MenuParts = {
  Group: DropdownMenuGroup,
  Label: DropdownMenuLabel,
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
};

const contextMenuParts: MenuParts = {
  Group: ContextMenuGroup,
  Label: ContextMenuLabel,
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
};

export const CreateMemoTypeItems = (props: CreateMemoTypeItemsProps) => (
  <CreateMemoTypeMenuItems {...props} parts={dropdownParts} />
);

/** Same entries as {@link CreateMemoTypeItems}, for use inside a Radix context menu. */
export const CreateMemoTypeContextMenuItems = (props: CreateMemoTypeItemsProps) => (
  <CreateMemoTypeMenuItems {...props} parts={contextMenuParts} />
);
