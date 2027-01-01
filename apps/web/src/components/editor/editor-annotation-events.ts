/**
 * The toolbar and the canvas are siblings, so a freshly written annotation is
 * handed over as a window event: the canvas opens the matching rail card.
 */
export const EDITOR_ANNOTATION_OPEN_EVENT = "edgeever:annotation-open";

export const dispatchAnnotationOpen = (id: string) => {
  window.dispatchEvent(new CustomEvent<{ id: string }>(EDITOR_ANNOTATION_OPEN_EVENT, { detail: { id } }));
};
