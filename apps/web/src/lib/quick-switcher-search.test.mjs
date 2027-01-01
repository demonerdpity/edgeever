import { describe, expect, test } from "bun:test";
import {
  filterQuickSwitcherMemos,
  fuzzyMatchTag,
  matchTags,
  parseQuickSwitcherQuery,
} from "./quick-switcher-search.ts";

const memo = (id, tags, extra = {}) => ({
  id,
  notebookId: "notebook",
  title: id,
  excerpt: "",
  tags,
  isPinned: false,
  isArchived: false,
  isDeleted: false,
  revision: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  deletedAt: null,
  ...extra,
});

const tag = (name, memoCount) => ({ name, memoCount, updatedAt: null });

describe("parseQuickSwitcherQuery", () => {
  test("treats a bare # as tag mode with an empty tag query", () => {
    expect(parseQuickSwitcherQuery("#")).toEqual({ isTagMode: true, tagQuery: "", textQuery: "" });
  });

  test("keeps the typed tag name after a leading #", () => {
    expect(parseQuickSwitcherQuery("#信息")).toEqual({ isTagMode: true, tagQuery: "信息", textQuery: "" });
    expect(parseQuickSwitcherQuery("  #产品 信息  ")).toEqual({ isTagMode: true, tagQuery: "产品 信息", textQuery: "" });
  });

  test("splits a trailing #token from the keyword part", () => {
    expect(parseQuickSwitcherQuery("会议 #信息")).toEqual({ isTagMode: true, tagQuery: "信息", textQuery: "会议" });
  });

  test("leaves a plain keyword in text mode", () => {
    expect(parseQuickSwitcherQuery("会议记录")).toEqual({ isTagMode: false, tagQuery: "", textQuery: "会议记录" });
    expect(parseQuickSwitcherQuery("  meeting notes ")).toEqual({ isTagMode: false, tagQuery: "", textQuery: "meeting notes" });
  });

  test("only treats a standalone # as a tag fragment", () => {
    expect(parseQuickSwitcherQuery("issue#42")).toEqual({ isTagMode: false, tagQuery: "", textQuery: "issue#42" });
  });

  test("falls back to the keyword after the tag fragment is removed", () => {
    expect(parseQuickSwitcherQuery("会议")).toEqual({ isTagMode: false, tagQuery: "", textQuery: "会议" });
    expect(parseQuickSwitcherQuery("")).toEqual({ isTagMode: false, tagQuery: "", textQuery: "" });
  });
});

describe("fuzzyMatchTag", () => {
  test("matches every tag for an empty query", () => {
    expect(fuzzyMatchTag("产品信息", "")).toBe(true);
    expect(fuzzyMatchTag("产品信息", "   ")).toBe(true);
  });

  test("prefers case-insensitive substring matches", () => {
    expect(fuzzyMatchTag("产品信息", "信息")).toBe(true);
    expect(fuzzyMatchTag("Product_Info", "product")).toBe(true);
    expect(fuzzyMatchTag("Product_Info", "INFO")).toBe(true);
  });

  test("falls back to an in-order subsequence", () => {
    expect(fuzzyMatchTag("业务_信息_归档", "信息")).toBe(true);
    expect(fuzzyMatchTag("Product_Info", "pif")).toBe(true);
  });

  test("rejects tags that miss characters or the order", () => {
    expect(fuzzyMatchTag("产品信息", "客户")).toBe(false);
    expect(fuzzyMatchTag("产品信息", "息信")).toBe(false);
  });
});

describe("matchTags", () => {
  test("lists all tags ordered by note count when the query is empty", () => {
    const result = matchTags([tag("客户", 2), tag("产品信息", 9), tag("业务_信息_归档", 4)], "", []);
    expect(result.map((entry) => entry.name)).toEqual(["产品信息", "业务_信息_归档", "客户"]);
  });

  test("hides already selected tags and keeps substring matches first", () => {
    const result = matchTags(
      [tag("信息", 1), tag("产品信息", 9), tag("信息安全", 3), tag("客户", 8)],
      "信息",
      ["客户"],
    );
    expect(result.map((entry) => entry.name)).toEqual(["产品信息", "信息安全", "信息"]);
  });

  test("returns nothing when no tag matches", () => {
    expect(matchTags([tag("客户", 2)], "信息", [])).toEqual([]);
  });
});

describe("filterQuickSwitcherMemos", () => {
  const base = { selectedTags: [], textQuery: "", logicMode: "and" };

  test("returns the keyword results untouched without selected tags", () => {
    const textMemos = [memo("a", ["信息"]), memo("b", [])];
    expect(filterQuickSwitcherMemos({ ...base, textMemos, tagMemos: [memo("c", ["信息"])] })).toBe(textMemos);
  });

  test("and mode intersects every selected tag", () => {
    const tagMemos = [
      memo("a", ["信息", "客户"]),
      memo("b", ["信息"]),
      memo("c", ["客户"]),
      memo("a", ["信息", "客户"]),
    ];
    const result = filterQuickSwitcherMemos({
      ...base,
      textMemos: [],
      tagMemos,
      selectedTags: ["信息", "客户"],
    });
    expect(result.map((entry) => entry.id)).toEqual(["a"]);
  });

  test("and mode matches tags case-insensitively and keeps the keyword list first", () => {
    const textMemos = [memo("a", ["Product"]), memo("b", ["product", "archived"])];
    const result = filterQuickSwitcherMemos({
      ...base,
      textMemos,
      tagMemos: [memo("c", ["product"])],
      selectedTags: ["product"],
      textQuery: "roadmap",
    });
    expect(result.map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  test("or mode unions the selected tags", () => {
    const result = filterQuickSwitcherMemos({
      ...base,
      textMemos: [],
      tagMemos: [memo("a", ["信息"]), memo("b", ["客户"]), memo("c", []), memo("a", ["信息"])],
      selectedTags: ["信息", "客户"],
      logicMode: "or",
    });
    expect(result.map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  test("or mode keeps keyword hits first and drops duplicates but keeps their snippet", () => {
    const textMemos = [memo("b", ["客户"], { searchSnippet: "roadmap 客户" }), memo("d", [])];
    const result = filterQuickSwitcherMemos({
      ...base,
      textMemos,
      tagMemos: [memo("a", ["信息"]), memo("b", ["客户"]), memo("e", ["其他"])],
      selectedTags: ["信息", "客户"],
      textQuery: "roadmap",
      logicMode: "or",
    });
    expect(result.map((entry) => entry.id)).toEqual(["b", "d", "a"]);
    expect(result[0].searchSnippet).toBe("roadmap 客户");
  });

  test("or mode with a keyword still requires a tag on tag-only candidates", () => {
    const result = filterQuickSwitcherMemos({
      ...base,
      textMemos: [memo("text", [])],
      tagMemos: [memo("tagged", ["信息"]), memo("untagged", [])],
      selectedTags: ["信息"],
      textQuery: "keyword",
      logicMode: "or",
    });
    expect(result.map((entry) => entry.id)).toEqual(["text", "tagged"]);
  });

  test("returns no notes when tags are selected but nothing was fetched yet", () => {
    expect(filterQuickSwitcherMemos({ ...base, textMemos: [], selectedTags: ["信息"] })).toEqual([]);
  });
});
