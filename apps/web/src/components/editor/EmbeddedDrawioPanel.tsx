import {
  DEFAULT_DRAWIO_XML,
  extractDrawioXmlFromSvg,
} from "@edgeever/shared";
import { forwardRef, useImperativeHandle, useMemo, useRef } from "react";
import {
  DrawioEmbedCanvas,
  type DrawioEmbedCanvasHandle,
} from "@/components/drawio/DrawioEmbedCanvas";

export type EmbeddedDrawioPanelHandle = {
  captureSnapshot: () => Promise<{ svgText: string; texts: string[]; isEmpty: boolean }>;
};

export type EmbeddedDrawioPanelProps = {
  initialSvgText: string | null;
  onDirtyChange?: (dirty: boolean) => void;
  onSaveRequested?: () => void;
};

const isDrawioXmlEmpty = (xml: string): boolean => {
  const cellMatches = xml.match(/<mxCell\b/gi);
  if (!cellMatches) return true;
  // Default empty mxGraphModel always contains root cells id="0" and id="1".
  return cellMatches.length <= 2;
};

export const EmbeddedDrawioPanel = forwardRef<
  EmbeddedDrawioPanelHandle,
  EmbeddedDrawioPanelProps
>(({ initialSvgText, onDirtyChange, onSaveRequested }, ref) => {
  const canvasRef = useRef<DrawioEmbedCanvasHandle | null>(null);

  const initialXml = useMemo(() => {
    if (!initialSvgText) return DEFAULT_DRAWIO_XML;
    return extractDrawioXmlFromSvg(initialSvgText) ?? DEFAULT_DRAWIO_XML;
  }, [initialSvgText]);

  useImperativeHandle(
    ref,
    () => ({
      captureSnapshot: async () => {
        const handle = canvasRef.current;
        if (!handle) {
          return { svgText: "", texts: [], isEmpty: true };
        }
        const exported = await handle.exportXmlSvg();
        return {
          svgText: exported.svgText,
          texts: exported.texts,
          isEmpty: isDrawioXmlEmpty(exported.xml) && exported.texts.length === 0,
        };
      },
    }),
    [],
  );

  const stopBubble = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
  };

  return (
    <div
      className="relative h-full min-h-[420px] w-full overflow-hidden bg-[#f7f4ee] dark:bg-[#1c1e21]"
      onKeyDown={stopBubble}
      onKeyUp={stopBubble}
      onPaste={stopBubble}
      onCopy={stopBubble}
      onCut={stopBubble}
    >
      <DrawioEmbedCanvas
        ref={canvasRef}
        initialXml={initialXml}
        onDirtyChange={onDirtyChange}
        onSaveRequested={onSaveRequested}
      />
    </div>
  );
});

EmbeddedDrawioPanel.displayName = "EmbeddedDrawioPanel";

export default EmbeddedDrawioPanel;
