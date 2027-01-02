import { describe, expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import {
  createEmptyDrawioDocument,
  decompressDrawioXmlAsync,
  DEFAULT_DRAWIO_XML,
  DRAWIO_MARKER,
  DRAWIO_SVG_FILENAME,
  EMBEDDED_DRAWIO_SVG_FILENAME,
  extractDrawioTextsFromXml,
  extractDrawioTextsFromXmlAsync,
  extractDrawioXmlFromSvg,
  getDrawioSummary,
  hasDrawioDocumentMarker,
  isDrawioInternalResourceFilename,
  isValidDrawioSvg,
  listDrawioResourceIds,
  parseDrawioDocument,
  serializeDrawioDocument,
} from "./index.ts";

describe("draw.io shared protocol and xmlsvg interop", () => {
  test("serializes, parses, and summarizes draw.io documents", () => {
    const empty = createEmptyDrawioDocument();
    expect(empty).toEqual({
      schemaVersion: 1,
      engine: "drawio",
      texts: [],
    });

    const markdown = serializeDrawioDocument({
      schemaVersion: 1,
      engine: "drawio",
      svgResourceId: "res_drawio_1",
      texts: ["API Gateway", "  API Gateway  ", "Database *Primary*"],
    });

    expect(markdown).toContain("![draw.io](/api/v1/resources/res_drawio_1/blob)");
    expect(markdown).toContain(`<!-- ${DRAWIO_MARKER}:`);
    expect(markdown).toContain("Database \\*Primary\\*");
    expect(hasDrawioDocumentMarker(markdown)).toBe(true);
    expect(getDrawioSummary(markdown)).toEqual({ drawio: true });
    expect(getDrawioSummary("ordinary markdown")).toEqual({ drawio: false });

    const parsed = parseDrawioDocument(markdown);
    expect(parsed).toEqual({
      schemaVersion: 1,
      engine: "drawio",
      svgResourceId: "res_drawio_1",
      texts: ["API Gateway", "Database *Primary*"],
    });

    expect(listDrawioResourceIds(markdown)).toEqual(["res_drawio_1"]);
    expect(listDrawioResourceIds(parsed)).toEqual(["res_drawio_1"]);
    expect(listDrawioResourceIds("plain note")).toEqual([]);
    expect(parseDrawioDocument("<!-- edgeever-drawio-v1:not-valid-base64-json -->")).toBeNull();
  });

  test("identifies draw.io internal resource filenames", () => {
    expect(isDrawioInternalResourceFilename(DRAWIO_SVG_FILENAME)).toBe(true);
    expect(isDrawioInternalResourceFilename(EMBEDDED_DRAWIO_SVG_FILENAME)).toBe(true);
    expect(isDrawioInternalResourceFilename("diagram.svg")).toBe(false);
    expect(isDrawioInternalResourceFilename(null)).toBe(false);
  });

  test("extracts embedded mxfile XML and validates draw.io .drawio.svg files", () => {
    const encodedXml = DEFAULT_DRAWIO_XML
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg"
     width="320px"
     content="${encodedXml}"
     height="240px">
  <g><rect width="100" height="50"/></g>
</svg>`;

    expect(isValidDrawioSvg(svg)).toBe(true);
    expect(extractDrawioXmlFromSvg(svg)).toBe(DEFAULT_DRAWIO_XML);

    const regularSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle r="10"/></svg>`;
    expect(isValidDrawioSvg(regularSvg)).toBe(false);
    expect(extractDrawioXmlFromSvg(regularSvg)).toBeNull();

    const nonMxSvg = `<svg xmlns="http://www.w3.org/2000/svg" content="&lt;hello&gt;world&lt;/hello&gt;"></svg>`;
    expect(isValidDrawioSvg(nonMxSvg)).toBe(false);
    expect(extractDrawioXmlFromSvg(nonMxSvg)).toBeNull();
  });

  test("extracts deduplicated plain text from mxCell values and UserObject labels", () => {
    const xml = `<mxfile host="EdgeEver">
      <diagram id="p1" name="Page-1">
        <mxGraphModel>
          <root>
            <mxCell id="0"/>
            <mxCell id="1" parent="0"/>
            <mxCell id="2" value="&lt;div&gt;&lt;b&gt;API &amp;amp; Auth&lt;/b&gt;&lt;br/&gt;Port 443&lt;/div&gt;" vertex="1" parent="1"/>
            <mxCell id="3" value="Redis Cache" vertex="1" parent="1"/>
            <mxCell id="4" value="  Redis Cache  " vertex="1" parent="1"/>
            <UserObject id="5" label="Billing &amp;amp; Payments" link="https://example.com">
              <mxCell vertex="1" parent="1"/>
            </UserObject>
            <mxCell id="6" value="" edge="1" parent="1"/>
          </root>
        </mxGraphModel>
      </diagram>
    </mxfile>`;

    expect(extractDrawioTextsFromXml(xml)).toEqual([
      "API & Auth Port 443",
      "Redis Cache",
      "Billing & Payments",
    ]);
    expect(extractDrawioTextsFromXml(DEFAULT_DRAWIO_XML)).toEqual([]);
  });

  test("decompresses deflate-raw base64 <diagram> payloads and extracts texts", async () => {
    const innerModel = `<mxGraphModel dx="1000" dy="600"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="订单服务 &amp; 网关" vertex="1" parent="1"/><UserObject id="3" label="&lt;div&gt;支付中心&lt;br/&gt;v2&lt;/div&gt;"><mxCell vertex="1" parent="1"/></UserObject></root></mxGraphModel>`;
    const compressedPayload = deflateRawSync(
      Buffer.from(encodeURIComponent(innerModel), "utf8"),
    ).toString("base64");
    const compressedXml = `<mxfile host="EdgeEver"><diagram id="page-1" name="Page-1">${compressedPayload}</diagram></mxfile>`;

    // Sync extractor sees no <mxCell> directly on compressed payload.
    expect(extractDrawioTextsFromXml(compressedXml)).toEqual([]);

    const decompressed = await decompressDrawioXmlAsync(compressedXml);
    expect(decompressed).toContain('<mxCell id="2"');
    expect(decompressed).toContain('value="订单服务 &amp; 网关"');

    const texts = await extractDrawioTextsFromXmlAsync(compressedXml);
    expect(texts).toEqual(["订单服务 & 网关", "支付中心 v2"]);

    // Uncompressed XML and invalid base64 payloads remain safe.
    expect(await decompressDrawioXmlAsync(DEFAULT_DRAWIO_XML)).toBe(DEFAULT_DRAWIO_XML);
    const corrupted = `<mxfile><diagram id="bad">!!!not-compressed!!!</diagram></mxfile>`;
    expect(await decompressDrawioXmlAsync(corrupted)).toBe(corrupted);
    expect(await extractDrawioTextsFromXmlAsync(corrupted)).toEqual([]);
  });
});
