import { expect, it } from "vite-plus/test";

import { bareWebAddresses, inlineMarkdownLinks } from "./inlineLinks.ts";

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

it("finds the addresses written without Markdown, without the punctuation around them", () => {
  const text =
    "https://a.b/c_d?e=1, (see https://a.b/x_(y)) *http://c.d* https://e.f/. [w](https://no.no) " +
    "`https://no.no` xhttps://no.no https:// https://ü.de/ä";
  expect(bareWebAddresses(text).map(({ start, end }) => text.slice(start, end))).toEqual([
    "https://a.b/c_d?e=1",
    "https://a.b/x_(y)",
    "http://c.d",
    "https://e.f/",
    "https://ü.de/ä",
  ]);
});
