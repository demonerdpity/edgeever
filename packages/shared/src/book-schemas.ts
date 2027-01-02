import { z } from "zod";

const BookFormatSchema = z.enum(["epub", "pdf", "txt"]);
const BookStatusSchema = z.enum(["reading", "want", "finished"]);
const BookAnnotationKindSchema = z.enum(["highlight", "underline", "wavy", "bookmark"]);
const BookAnnotationColorSchema = z.enum(["amber", "sage", "sky", "rose", "lavender"]);
const BookSourceKindSchema = z.enum(["opds", "legado", "webbook"]);
const BookSourceUrlSchema = z.string().trim().min(1).max(2000);

/** Metadata and reading progress; the imported file itself is never replaced. */
export const BookUpdateSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  author: z.string().trim().max(200).optional(),
  description: z.string().max(20_000).optional(),
  status: BookStatusSchema.optional(),
  collectionName: z.string().trim().max(200).optional(),
  progressPercent: z.number().min(0).max(100).optional(),
  currentLocation: z.string().max(4000).nullable().optional(),
  totalUnits: z.number().int().min(0).optional(),
  lastReadAt: z.string().trim().max(40).nullable().optional(),
});

export const BookAnnotationCreateSchema = z.object({
  kind: BookAnnotationKindSchema.default("highlight"),
  color: BookAnnotationColorSchema.default("amber"),
  quote: z.string().max(20_000).default(""),
  note: z.string().max(20_000).default(""),
  anchor: z.string().trim().min(1).max(4000),
  locationLabel: z.string().trim().max(300).default(""),
});

export const BookAnnotationUpdateSchema = z.object({
  color: BookAnnotationColorSchema.optional(),
  quote: z.string().max(20_000).optional(),
  note: z.string().max(20_000).optional(),
  locationLabel: z.string().trim().max(300).optional(),
});

const BookSourceConfigSchema = z.object({
  searchUrl: z.string().trim().max(2000).optional(),
  ruleSearch: z.record(z.string(), z.string()).optional(),
  ruleBookInfo: z.record(z.string(), z.string()).optional(),
  ruleToc: z.record(z.string(), z.string()).optional(),
  ruleContent: z.record(z.string(), z.string()).optional(),
  headers: z.record(z.string(), z.string()).optional(),
});

export const BookSourceCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: BookSourceKindSchema,
  url: BookSourceUrlSchema,
  enabled: z.boolean().default(true),
  allowPrivateNetwork: z.boolean().default(false),
  config: BookSourceConfigSchema.default({}),
});

export const BookSourceUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  kind: BookSourceKindSchema.optional(),
  url: BookSourceUrlSchema.optional(),
  enabled: z.boolean().optional(),
  allowPrivateNetwork: z.boolean().optional(),
  config: BookSourceConfigSchema.optional(),
});

/** A pasted legado JSON export or a subscription URL serving that JSON. */
export const LegadoImportSchema = z.object({
  input: z.string().trim().min(1).max(2_000_000),
});

export const BookSourceDownloadSchema = z.object({
  url: BookSourceUrlSchema,
  title: z.string().trim().max(300).optional(),
  author: z.string().trim().max(200).optional(),
  collectionName: z.string().trim().max(200).optional(),
  format: BookFormatSchema.optional(),
});

export const WebBookScrapeSchema = z.object({
  url: BookSourceUrlSchema,
  title: z.string().trim().max(300).optional(),
  collectionName: z.string().trim().max(200).optional(),
});

export type BookUpdateInput = z.infer<typeof BookUpdateSchema>;
export type BookAnnotationCreateInput = z.infer<typeof BookAnnotationCreateSchema>;
export type BookAnnotationUpdateInput = z.infer<typeof BookAnnotationUpdateSchema>;
export type BookSourceCreateInput = z.infer<typeof BookSourceCreateSchema>;
export type BookSourceUpdateInput = z.infer<typeof BookSourceUpdateSchema>;
export type LegadoImportInput = z.infer<typeof LegadoImportSchema>;
