// SPDX-License-Identifier: GPL-3.0-or-later
//
// The highlighter's view of the gmpp bridge: gmpp.highlight and gmpp.highlight.lines (contract.go,
// "Highlighting"). Pure text calls: no project, no session. The editor (common lib/mushcode/gmpp)
// paints with its own tokenizer at once and lets these answers refine it; a host without the methods
// answers unsupported and the editor stops asking.
import type {
  HighlightHost,
  HighlightRequest,
  LinesRequest,
} from "@common/lib/mushcode/gmpp";
import type { GmppBridge } from "./gmppBridge";

export const gmppHighlightHost = (bridge: GmppBridge): HighlightHost => ({
  highlight: (req: HighlightRequest) => bridge.highlight(req),
  lines: (req: LinesRequest) => bridge.highlightLines(req),
});
