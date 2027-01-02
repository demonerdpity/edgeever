import {
  BookSourceCreateSchema,
  BookSourceDownloadSchema,
  BookSourceUpdateSchema,
  LegadoImportSchema,
  WebBookScrapeSchema,
} from "@edgeever/shared";
import { zValidator } from "@hono/zod-validator";
import type { Hono } from "hono";
import type { AppEnv } from "./api-context";
import {
  browseBookSource,
  createBookSource,
  deleteBookSource,
  downloadFromBookSource,
  getBookSource,
  getBookSourceImage,
  importLegadoSources,
  listBookSources,
  scrapeWebBook,
  updateBookSource,
} from "./book-source-service";
import { notFound } from "./http-errors";
import { getWorkspaceId, requireScopes } from "./request-auth";

export const registerBookSourceRoutes = (app: Hono<AppEnv>) => {
  app.get("/api/v1/book-sources", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    return context.json({
      sources: await listBookSources(context.env.storage.db, getWorkspaceId(context)),
    });
  });

  app.post("/api/v1/book-sources", zValidator("json", BookSourceCreateSchema), async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const source = await createBookSource(
      context.env.storage.db,
      getWorkspaceId(context),
      context.req.valid("json"),
    );
    return context.json({ source }, 201);
  });

  app.patch("/api/v1/book-sources/:id", zValidator("json", BookSourceUpdateSchema), async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const source = await updateBookSource(
      context.env.storage.db,
      getWorkspaceId(context),
      context.req.param("id"),
      context.req.valid("json"),
    );
    return source ? context.json({ source }) : notFound(context, "Book source not found.");
  });

  app.delete("/api/v1/book-sources/:id", async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const deleted = await deleteBookSource(
      context.env.storage.db,
      getWorkspaceId(context),
      context.req.param("id"),
    );
    return deleted ? context.json({ ok: true }) : notFound(context, "Book source not found.");
  });

  app.post("/api/v1/book-sources/import-legado", zValidator("json", LegadoImportSchema), async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const { imported } = await importLegadoSources(
      context.env,
      getWorkspaceId(context),
      context.req.valid("json").input,
    );
    return context.json({ imported });
  });

  app.get("/api/v1/book-sources/proxy-image", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    const url = context.req.query("url")?.trim();
    if (!url) return notFound(context, "A cover URL is required.");

    const sourceId = context.req.query("sourceId")?.trim();
    const source = sourceId
      ? await getBookSource(context.env.storage.db, getWorkspaceId(context), sourceId)
      : null;
    if (sourceId && !source) return notFound(context, "Book source not found.");

    const image = await getBookSourceImage(
      context.env,
      source ?? { allowPrivateNetwork: false },
      url,
    );
    return new Response(image.bytes, {
      headers: {
        "Content-Type": image.contentType,
        "Content-Length": String(image.bytes.byteLength),
        "Cache-Control": "private, max-age=86400",
      },
    });
  });

  app.get("/api/v1/book-sources/:id/browse", async (context) => {
    const denied = requireScopes(context, "read:resources");
    if (denied) return denied;

    const source = await getBookSource(context.env.storage.db, getWorkspaceId(context), context.req.param("id"));
    if (!source) return notFound(context, "Book source not found.");

    return context.json(await browseBookSource(context.env, source, {
      url: context.req.query("url"),
      q: context.req.query("q"),
    }));
  });

  app.post("/api/v1/book-sources/:id/download", zValidator("json", BookSourceDownloadSchema), async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const source = await getBookSource(context.env.storage.db, getWorkspaceId(context), context.req.param("id"));
    if (!source) return notFound(context, "Book source not found.");

    const { book, deduplicated } = await downloadFromBookSource(context.env, source, {
      ...context.req.valid("json"),
      workspaceId: getWorkspaceId(context),
    });
    return context.json({ book, deduplicated }, deduplicated ? 200 : 201);
  });

  app.post("/api/v1/book-sources/scrape-webbook", zValidator("json", WebBookScrapeSchema), async (context) => {
    const denied = requireScopes(context, "write:resources");
    if (denied) return denied;

    const { book, deduplicated } = await scrapeWebBook(context.env, {
      ...context.req.valid("json"),
      workspaceId: getWorkspaceId(context),
    });
    return context.json({ book, deduplicated }, deduplicated ? 200 : 201);
  });
};
