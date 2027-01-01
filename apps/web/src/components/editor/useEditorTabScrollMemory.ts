import { useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";
import { getEditorTabViewState, saveEditorTabViewState } from "@/lib/editor-tabs-store";

/**
 * Remembers each open tab's reading position and puts the reader back after the
 * note hydrates. Pairs with the editor's synchronous diagram cache so restored
 * scroll offsets land on the same content height.
 */
export const useEditorTabScrollMemory = ({
  memoId,
  hydrated,
  scrollContainer,
  scrollContainerRef,
  currentMemoIdRef,
  isActiveTab = true,
}: {
  memoId: string | null;
  hydrated: boolean;
  scrollContainer: HTMLDivElement | null;
  scrollContainerRef: MutableRefObject<HTMLDivElement | null>;
  currentMemoIdRef: MutableRefObject<{ id: string } | null>;
  /** A hidden kept-alive slot keeps its native `scrollTop`; only the visible tab records it. */
  isActiveTab?: boolean;
}) => {
  const isRestoringRef = useRef(false);

  // Persist genuine scroll positions while the active memo is hydrated and not
  // mid-restore. We intentionally avoid saving `container.scrollTop` inside the
  // layout cleanup because `useEditorHydration`'s earlier `useLayoutEffect`
  // resets `scrollTop` to 0 when `editorInstanceKey` changes, which would
  // overwrite the outgoing tab's saved offset with 0.
  useLayoutEffect(() => {
    const container = scrollContainer ?? scrollContainerRef.current;
    if (!memoId || !hydrated || !container || !isActiveTab) return;
    let frame = 0;
    const persistScrollTop = () => {
      frame = 0;
      if (isRestoringRef.current || currentMemoIdRef.current?.id !== memoId) return;
      saveEditorTabViewState(memoId, { scrollTop: container.scrollTop });
    };
    const handleScroll = () => {
      if (isRestoringRef.current || frame) return;
      frame = requestAnimationFrame(persistScrollTop);
    };
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      container.removeEventListener("scroll", handleScroll);
    };
  }, [memoId, hydrated, scrollContainer, scrollContainerRef, currentMemoIdRef, isActiveTab]);

  const restoredMemoIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!memoId || !hydrated) return;
    if (restoredMemoIdRef.current === memoId) return;
    restoredMemoIdRef.current = memoId;
    const savedScrollTop = getEditorTabViewState(memoId)?.scrollTop ?? 0;
    if (savedScrollTop <= 0) return;

    isRestoringRef.current = true;
    let frame = 0;
    let attempts = 0;
    const release = () => {
      isRestoringRef.current = false;
    };
    const applyScrollTop = () => {
      const container = scrollContainerRef.current;
      if (!container || currentMemoIdRef.current?.id !== memoId) {
        release();
        return;
      }
      container.scrollTop = savedScrollTop;
      // Content can still be settling; retry a few frames if the browser clamped it.
      if (Math.abs(container.scrollTop - savedScrollTop) > 2 && attempts < 5) {
        attempts += 1;
        frame = requestAnimationFrame(applyScrollTop);
        return;
      }
      // Clear guard on the next tick so the scroll event fired by this assignment is ignored.
      frame = requestAnimationFrame(release);
    };
    frame = requestAnimationFrame(applyScrollTop);
    return () => {
      cancelAnimationFrame(frame);
      release();
    };
  }, [memoId, hydrated, scrollContainerRef, currentMemoIdRef]);
};
