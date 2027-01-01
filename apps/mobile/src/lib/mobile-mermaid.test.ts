import { describe, expect, test } from "bun:test";
import {
  getMermaidSvgAspectRatio,
  getMobileMarkdownFenceLanguage,
  injectMobileMermaidSemanticClasses,
  sanitizeMobileMermaidSvg,
  trimMobileMarkdownFenceContent,
} from "./mobile-mermaid";

describe("mobile Mermaid rendering", () => {
  test("recognizes Mermaid fence info case-insensitively", () => {
    expect(getMobileMarkdownFenceLanguage(" Mermaid ")).toBe("mermaid");
    expect(getMobileMarkdownFenceLanguage("typescript title=example")).toBe("typescript");
  });

  test("removes only the parser-added trailing newline", () => {
    expect(trimMobileMarkdownFenceContent("flowchart LR\n  A --> B\n")).toBe("flowchart LR\n  A --> B");
    expect(trimMobileMarkdownFenceContent("flowchart LR")).toBe("flowchart LR");
  });

  test("derives a stable native layout ratio from Mermaid SVG output", () => {
    expect(getMermaidSvgAspectRatio('<svg viewBox="0 0 800 400"></svg>')).toBe(2);
    expect(getMermaidSvgAspectRatio("<svg></svg>")).toBe(1.6);
  });

  test("normalizes SVG 2 marker orientation for react-native-svg", () => {
    expect(sanitizeMobileMermaidSvg('<marker orient="auto-start-reverse" />')).toBe('<marker orient="auto" />');
    expect(sanitizeMobileMermaidSvg("<marker orient='auto-start-reverse' />")).toBe("<marker orient='auto' />");
    expect(sanitizeMobileMermaidSvg('<marker orient="45" />')).toBe('<marker orient="45" />');
  });
});

describe("mobile Mermaid semantic classes", () => {
  test.each(["flowchart TD", "graph LR", "stateDiagram-v2", "stateDiagram", "classDiagram", "classDiagram-v2"])(
    "injects palette-aware semantic classDefs for %s",
    (header) => {
      const source = `${header}\n  A --> B`;
      const result = injectMobileMermaidSemanticClasses(source, "light", "claude-warm");
      expect(result).toContain("classDef focus fill:#EEF2F5,stroke:#5B7285,stroke-width:2.5px,color:#2E2D2A");
      expect(result).toContain("classDef secondary fill:#EAE4DA,stroke:#D5CFC2,color:#575350");
      expect(result).toContain("classDef dim fill:#F7F4EE,stroke:#E6E0D5,color:#7D786F");
      expect(result).toContain("classDef external fill:#FAF8F3,stroke:#7D786F,stroke-dasharray:5 5,color:#575350");
      expect(result).toContain("classDef warn fill:#FEF3C7,stroke:#D97706,stroke-width:1.5px,color:#92400E");
      expect(result.startsWith(`${source}\nclassDef focus `)).toBe(true);
    },
  );

  test("follows the active app palette and dark theme", () => {
    const result = injectMobileMermaidSemanticClasses("flowchart LR\n  A:::focus --> B:::dim", "dark", "morandi-blue");
    expect(result).toContain("classDef focus fill:#1F2D3C,stroke:#7AA2C9,stroke-width:2.5px,color:#E4EBF2");
    expect(result).toContain("classDef warn fill:#78350F,stroke:#FBBF24,stroke-width:1.5px,color:#FDE68A");
    expect(result.startsWith("flowchart LR\n  A:::focus --> B:::dim\nclassDef focus ")).toBe(true);
  });

  test("skips diagram types without classDef support", () => {
    for (const source of [
      "sequenceDiagram\n  A->>B: hi",
      "mindmap\n  root((EdgeEver))",
      "gantt\n  title Plan",
      "pie\n  \"A\": 1",
      "erDiagram\n  USER ||--o{ MEMO : writes",
      "",
      "%% only a comment",
    ]) {
      expect(injectMobileMermaidSemanticClasses(source, "light", "claude-warm")).toBe(source);
    }
  });

  test("keeps custom same-name classDefs and injects only missing ones", () => {
    const source = "flowchart LR\n  A --> B\n  classDef focus fill:#000,stroke:#111\n  classDef external,dim fill:#222";
    const result = injectMobileMermaidSemanticClasses(source, "light", "claude-warm");
    expect(result).not.toContain("classDef focus fill:#EEF2F5");
    expect(result).not.toContain("classDef external fill:#FAF8F3");
    expect(result).not.toContain("classDef dim fill:#F7F4EE");
    expect(result).toContain("classDef secondary fill:#EAE4DA");
    expect(result).toContain("classDef warn fill:#FEF3C7");
  });

  test("finds the declaration after front matter, comments and directives", () => {
    const source = "---\ntitle: Architecture\n---\n%% comment\n%%{init: {\"theme\": \"base\"}}%%\nflowchart TD\n  A --> B\n";
    const result = injectMobileMermaidSemanticClasses(source, "dark", "claude-warm");
    expect(result).toContain("classDef focus fill:#262E34,stroke:#8CA3B8,stroke-width:2.5px,color:#E8E4DC");
    const unsupported = "---\ntitle: Flow\n---\n%% comment\nsequenceDiagram\n  A->>B: hi";
    expect(injectMobileMermaidSemanticClasses(unsupported, "light")).toBe(unsupported);
  });
});
