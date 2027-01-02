import { forwardRef, useImperativeHandle, useRef } from "react";
import {
  SimpleMindMapCanvas,
  type SimpleMindMapCanvasHandle,
} from "@/components/mindmap/SimpleMindMapCanvas";

export type EmbeddedMindMapPanelHandle = {
  captureSnapshot: () => Promise<{
    sceneJson: string;
    svgText: string;
    nodeCount: number;
    texts: string[];
    isEmpty: boolean;
  }>;
};

export type EmbeddedMindMapPanelProps = {
  initialSceneJson: string | null;
  onDirtyChange?: (dirty: boolean) => void;
  onSaveRequested?: () => void;
};

export const EmbeddedMindMapPanel = forwardRef<
  EmbeddedMindMapPanelHandle,
  EmbeddedMindMapPanelProps
>(({ initialSceneJson, onDirtyChange, onSaveRequested }, ref) => {
  const canvasRef = useRef<SimpleMindMapCanvasHandle | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      captureSnapshot: async () => {
        const handle = canvasRef.current;
        if (!handle) {
          return {
            sceneJson: "",
            svgText: "",
            nodeCount: 0,
            texts: [],
            isEmpty: true,
          };
        }
        return handle.captureSnapshot();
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
      onPaste={stopBubble}
      onCopy={stopBubble}
      onCut={stopBubble}
    >
      <SimpleMindMapCanvas
        ref={canvasRef}
        initialSceneJson={initialSceneJson}
        onDirtyChange={onDirtyChange}
        onSaveRequested={onSaveRequested}
      />
    </div>
  );
});

EmbeddedMindMapPanel.displayName = "EmbeddedMindMapPanel";

export default EmbeddedMindMapPanel;
