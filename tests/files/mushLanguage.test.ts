import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { highlightDebug } from "@common/lib/mushcode/gmpp";
import type { WireResult } from "@common/lib/mushcode/gmpp";
import { typeForPath } from "@common/files/fileTypes";
import type { GmppBridge } from "../../src/files/gmppBridge";
import { gmppHighlightHost } from "../../src/files/gmppHighlight";
import { makeMushLanguage, mushLanguage } from "../../src/files/mushLanguage";

const SRC = "#define A 1\n#ifdef B\n&X o=[add(1,2)]\n#endif\n@@ note\n";

async function view(
  ext: ReturnType<typeof makeMushLanguage>,
): Promise<EditorView> {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  return new EditorView({
    parent,
    state: EditorState.create({ doc: SRC, extensions: [await ext()] }),
  });
}
const has = (v: EditorView, sel: string): boolean =>
  v.contentDOM.querySelector(sel) !== null;

describe("MUSH files in the File Manager", () => {
  it(".mush and .minc files are the MUSH type (an unnamed umpp file is found by gmpp.detect)", () => {
    for (const f of ["a.mush", "a.minc"])
      expect(typeForPath(f)).toBe("mush");
  });

  it("reads umpp: directives, comments, macros and the off branch", async () => {
    const v = await view(mushLanguage);
    expect(v.contentDOM.querySelector(".gm-directive")?.textContent).toBe(
      "#define",
    );
    expect(has(v, ".gm-macro-def")).toBe(true);
    expect(has(v, ".gm-comment-at")).toBe(true);
    expect(has(v, ".gm-f-off")).toBe(true); // B is not defined: the branch is greyed
    v.destroy();
  });

  it("asks the bridge for gmpp.highlight (pure text) and keeps painting while it answers", async () => {
    const calls: {
      method: string;
      params: Record<string, unknown> | undefined;
    }[] = [];
    const bridge = {
      highlight: async (
        params: Record<string, unknown>,
      ): Promise<WireResult> => {
        calls.push({ method: "highlight", params });
        return { tokens: [], state: {}, fromLine: 1, toLine: 5 };
      },
    } as unknown as GmppBridge;
    highlightDebug.reset();
    const v = await view(makeMushLanguage(gmppHighlightHost(bridge)));
    expect(has(v, ".gm-directive")).toBe(true);
    await new Promise((r) => setTimeout(r, 250));
    expect(calls[0].method).toBe("highlight");
    expect(calls[0].params?.text).toBe(SRC);
    // an empty answer is gmpp saying "nothing there": the overlay is authoritative then, and counted as a divergence
    v.destroy();
  });

  it("stops asking when the host does not know the method", async () => {
    let n = 0;
    const bridge = {
      highlight: async (): Promise<WireResult> => {
        n++;
        throw Object.assign(new Error("no"), { code: "unsupported" });
      },
    } as unknown as GmppBridge;
    const v = await view(makeMushLanguage(gmppHighlightHost(bridge)));
    await new Promise((r) => setTimeout(r, 250));
    v.dispatch({ changes: { from: SRC.length, insert: "think x\n" } });
    await new Promise((r) => setTimeout(r, 250));
    expect(n).toBe(1);
    expect(has(v, ".gm-directive")).toBe(true);
    v.destroy();
  });
});
