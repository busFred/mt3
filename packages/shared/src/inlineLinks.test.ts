import { expect, it } from "vite-plus/test";

import { inlineMarkdownLinks } from "./inlineLinks.ts";

it("finds the links a sent message would show, and leaves code, images and plain brackets", () => {
  const text =
    String.raw`see [ the links](https://youtu.be/x?t=1) [a\]b](<a b.md> "t") ![i](x.png) ` +
    "`[no](x)` [none] (x) [](y) [empty]() [![i](x.png)](https://a.b)";
  expect(
    inlineMarkdownLinks(text).map(({ start, end, label, destination }) => ({
      label,
      destination,
      source: text.slice(start, end),
    })),
  ).toEqual([
    {
      label: "the links",
      destination: "https://youtu.be/x?t=1",
      source: "[ the links](https://youtu.be/x?t=1)",
    },
    { label: "a]b", destination: "a b.md", source: String.raw`[a\]b](<a b.md> "t")` },
    {
      label: "![i](x.png)",
      destination: "https://a.b",
      source: "[![i](x.png)](https://a.b)",
    },
  ]);
});
