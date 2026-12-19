// The Game tab and the Workbench drawer never scroll sideways, and their chrome is not selectable (docs/files-ux.md in the common UI).
// jsdom has no layout, so the rules are checked in the stylesheets' text (the common UI's files.css has the roots and panes).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const gmpp = read("src/files/gmpp/gmpp.css");
const bench = read("src/files/gmpp/workbench/workbench.css");
const decl = (text: string, sel: string) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").some((s) => s.trim() === sel)).map((m) => m[2].replace(/\s+/g, " "));
const has = (text: string, sel: string, re: RegExp) => decl(text, sel).some((d) => re.test(d));

describe("the Game tab never scrolls sideways", () => {
  it("its panes may shrink and its wide tables scroll inside themselves", () => {
    for (const s of [".wpg-pane", ".wpg-game", ".wpg-files"]) expect(has(gmpp, s, /min-width: 0/)).toBe(true);
    expect(has(gmpp, ".wpg-game > *", /min-width: 0/)).toBe(true);
    expect(has(gmpp, ".wpg-game table", /overflow-x: auto/)).toBe(true);
    expect(has(gmpp, ".wpg-game table", /display: block/)).toBe(true);
    expect(has(gmpp, ".wpg-nexttext", /overflow-wrap: anywhere/)).toBe(true);
  });
  it("the drawer's content scrolls inside the drawer and no further", () => {
    expect(has(bench, ".wbres-body", /overflow-x: hidden/)).toBe(true);
    expect(has(bench, ".wbres-body", /overscroll-behavior: contain/)).toBe(true);
  });
});

describe("chrome is not selectable in the Game tab and the drawer; content is", () => {
  it("the Game tab is chrome by default, its report text, values and the Next line are not", () => {
    expect(has(bench, ".wbres-body .wpg-game", /user-select: none/)).toBe(true);
    const text = gmpp.match(/\.wpg-game :is\(\.wpg-nexttext[^{]*\{[^}]*\}/)?.[0] ?? "";
    for (const w of [".wpg-nexttext", ".wpg-value", ".wpg-line"]) expect(text).toContain(w);
    expect(text).toMatch(/user-select: text/);
    const chrome = gmpp.match(/\.wpg-game :is\(\.wpg-steps[^{]*\{[^}]*\}/)?.[0] ?? "";
    for (const w of [".wpg-steps", "h4"]) expect(chrome).toContain(w);
    expect(chrome).toMatch(/user-select: none/);
  });
  it("the drawer's tabs, buttons and titles are not selectable; its text is", () => {
    expect(has(bench, ".wbres-body", /user-select: text/)).toBe(true);
    const rule = bench.match(/\.wbres-body :is\(button[^{]*\{[^}]*\}/)?.[0] ?? "";
    for (const w of ["button", "[role='tab']", "h4"]) expect(rule).toContain(w);
    expect(rule).toMatch(/user-select: none/);
  });
});
