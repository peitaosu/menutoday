import { describe, expect, it } from "vitest";
import { extractJsonLdPayloads, htmlToText } from "./page.js";

describe("extractJsonLdPayloads", () => {
  it("parses valid JSON-LD script payloads", () => {
    const html = `<html><head>
      <script type="application/ld+json">{"@type":"Recipe","name":"红烧肉"}</script>
    </head></html>`;
    expect(extractJsonLdPayloads(html)).toEqual([{ "@type": "Recipe", name: "红烧肉" }]);
  });

  it("collects multiple payloads and skips broken ones", () => {
    const html = [
      '<script type="application/ld+json">{"@type":"Recipe","name":"A"}</script>',
      '<script type="application/ld+json">{broken json</script>',
      '<script type="application/ld+json"></script>',
      '<script src="/app.js">window.x = 1;</script>'
    ].join("\n");
    expect(extractJsonLdPayloads(html)).toEqual([{ "@type": "Recipe", name: "A" }]);
  });
});

describe("htmlToText", () => {
  it("strips scripts, styles, and tags while keeping block structure", () => {
    const html = `<html><head><style>p{color:red}</style><script>evil()</script></head>
      <body><h1>步骤</h1><p>热锅下油</p><br><div>加入肉块</div></body></html>`;
    const text = htmlToText(html);
    expect(text).not.toContain("evil");
    expect(text).not.toContain("color");
    expect(text).toBe("步骤\n 热锅下油\n\n 加入肉块");
  });

  it("decodes numeric and named HTML entities", () => {
    expect(htmlToText("<p>盐 &amp; 糖&#39;s</p>")).toBe("盐 & 糖's");
  });

  it("collapses runs of whitespace but keeps blank-line structure", () => {
    expect(htmlToText("<p>a</p>\n\n\n\n<p>b</p>")).toBe("a\n\n b");
  });
});
