type Hit = { start: number; end: number };

// Hits and text runs are ordered. An annotation may split one hit across several runs.
export function* splitHitsByRun(hits: Hit[], runs: Iterable<Hit>) {
  let cursor = 0;
  for (const run of runs) {
    while (cursor < hits.length && hits[cursor].end <= run.start) cursor++;
    const parts: Hit[] = [];
    for (let i = cursor; i < hits.length && hits[i].start < run.end; i++) {
      parts.push({
        start: Math.max(0, hits[i].start - run.start),
        end: Math.min(run.end, hits[i].end) - run.start,
      });
    }
    yield parts;
  }
}

export function highlightTxtHits(content: HTMLElement, hits: Hit[]) {
  const runs: (Hit & { node: Text })[] = [];
  for (const p of content.querySelectorAll<HTMLElement>("[data-para-start]")) {
    let start = Number(p.dataset.paraStart);
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (!node.length) continue;
      runs.push({ node, start, end: start + node.length });
      start += node.length;
    }
  }
  const name = "edgeever-txt-match";
  const highlight = CSS.highlights.get(name) ?? new Highlight();
  const ranges: StaticRange[] = [];
  let index = 0;
  for (const parts of splitHitsByRun(hits, runs)) {
    const { node } = runs[index++];
    for (const part of parts) {
      const range = new StaticRange({
        startContainer: node, startOffset: part.start, endContainer: node, endOffset: part.end,
      });
      highlight.add(range);
      ranges.push(range);
    }
  }
  CSS.highlights.set(name, highlight);
  return () => {
    for (const range of ranges) highlight.delete(range);
    if (!highlight.size) CSS.highlights.delete(name);
  };
}
