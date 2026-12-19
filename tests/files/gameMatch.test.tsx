// "Match this game to the project" in the Game tab, over the scripted host: it runs only when asked, shows the
// proposed mapping with the evidence, lets each row be accepted, skipped or pointed at another candidate, and
// adopts only what was confirmed. The Go side of the same calls is tested in the client
// (internal/gmppsvc/match_calls_test.go) and in gmpp (api/match_test.go).
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryBackend } from "@common/files";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GamePanel } from "../../src/files/gmpp/GamePanel";
import { chosenMap, initialChoices } from "../../src/files/gmpp/MatchPanel";
import { GmppEnvProvider } from "../../src/files/gmpp/shared";
import { forgetBindings } from "../../src/files/gmpp/binding";
import { MockGmppHost } from "../../src/files/mockGmppHost";
import type { GmppMatchReport } from "../../src/files/gmppTypes";
import { F, projectRef } from "./gmppFixtures";

afterEach(() => {
  cleanup();
  forgetBindings();
});

const SPACE = {
  id: "a",
  name: "Space",
  host: "space.example",
  port: 4201,
  account: "TASpace",
};

const REPORT: GmppMatchReport = {
  identity: false,
  counts: { same: 0, matched: 2, ambiguous: 1, none: 1 },
  auto: 2,
  read: ["#110", "#111", "#112", "#113", "#114"],
  notes: [
    "1 proposal(s) are ambiguous (two objects are about as alike): choose by hand",
  ],
  objects: [
    {
      project: "#10",
      name: "ship",
      attrs: 3,
      status: "matched",
      game: "#110",
      gameName: "Ship",
      confidence: 0.97,
      auto: true,
      identical: 2,
      different: 1,
      absent: 0,
      extra: 1,
      differAttrs: ["CMD.STATUS"],
      sameAttrs: ["DESCRIBE", "FUEL"],
      extraAttrs: ["GAMEONLY"],
    },
    {
      project: "#11",
      name: "crate",
      attrs: 3,
      status: "ambiguous",
      game: "#111",
      gameName: "Crate",
      confidence: 0.99,
      auto: false,
      identical: 3,
      different: 0,
      absent: 0,
      extra: 0,
      alternatives: [
        {
          game: "#113",
          name: "Crate",
          confidence: 0.99,
          identical: 3,
          different: 0,
          absent: 0,
        },
      ],
    },
    {
      project: "#12",
      name: "lamp",
      attrs: 3,
      status: "matched",
      game: "#112",
      gameName: "Lamp",
      confidence: 0.91,
      auto: true,
      identical: 3,
      different: 0,
      absent: 0,
      extra: 0,
    },
    {
      project: "#13",
      attrs: 2,
      status: "none",
      confidence: 0,
      auto: false,
      identical: 0,
      different: 0,
      absent: 0,
      extra: 0,
    },
  ],
};

function setup(
  host: MockGmppHost,
  opts: { readOnly?: boolean; objects?: string[] } = {},
) {
  const backend = new MemoryBackend({ "proj/main.mush": "x" });
  const project = projectRef("proj", {
    config: { objects: opts.objects ?? ["#10", "#11", "#12", "#13"] },
  });
  render(
    <GmppEnvProvider value={{ bridge: host.bridge(), root: "r", dir: "proj" }}>
      <GamePanel
        backend={backend}
        project={project}
        live
        readOnly={!!opts.readOnly}
        onOpen={vi.fn()}
        onFilesChanged={vi.fn()}
        onUpload={vi.fn()}
      />
    </GmppEnvProvider>,
  );
  return userEvent.setup();
}

const hostWith = (): MockGmppHost =>
  new MockGmppHost()
    .sessions([SPACE])
    .reply("gmpp.discover", {
      discovery: { objects: [], tracked: 4, new: 0, counts: {} },
    })
    .reply("gmpp.games.list", { games: [] })
    .on("gmpp.match", async (_p, job) => {
      job.progress("fetch", 5, 5, "#114");
      return { match: REPORT };
    });

describe("Match this game to the project", () => {
  it("is hidden until asked, then shows the proposal with the evidence and preselects only the confident rows", async () => {
    const host = hostWith();
    const user = setup(host);
    const open = await screen.findByRole("button", {
      name: /Match this game to the project/,
    });
    expect(
      screen.queryByRole("table", { name: "Proposed mapping" }),
    ).toBeNull();
    expect(host.callsOf("gmpp.match")).toHaveLength(0);
    await user.click(open);
    const table = await screen.findByRole("table", {
      name: "Proposed mapping",
    });
    expect(host.callsOf("gmpp.match")[0]).toMatchObject({
      root: "r",
      dir: "proj",
      session: "a",
    });
    expect(
      within(table).getByRole("checkbox", { name: "Map #10" }),
    ).toHaveProperty("checked", true);
    expect(
      within(table).getByRole("checkbox", { name: "Map #12" }),
    ).toHaveProperty("checked", true);
    expect(
      within(table).getByRole("checkbox", { name: "Map #11" }),
    ).toHaveProperty("checked", false);
    expect(
      within(table).getByText(/ambiguous: two are about as alike/),
    ).toBeTruthy();
    expect(within(table).getByText("no match")).toBeTruthy();
    expect(
      within(table).getByRole("meter", { name: "Confidence of #10" }),
    ).toHaveProperty("value", 0.97);
    expect(
      within(table).getByText("2 same, 1 different, 0 absent"),
    ).toBeTruthy();
    // nothing was applied by asking
    expect(host.callsOf("gmpp.match.adopt")).toHaveLength(0);
  });

  it("adopts what was confirmed: a skipped row stays out, another candidate can be chosen for an ambiguous one", async () => {
    const host = hostWith()
      .on("gmpp.match.adopt", (p) => ({
        adopted: {
          game: p.game,
          ref: `games/${p.game}/base`,
          snapshot: "s1",
          source: p.source,
          objects: Object.keys(p.map as object).length,
          attributes: 7,
          mapped: Object.keys(p.map as object).length,
          identity: false,
          profileCreated: true,
        },
        game: {
          v: 1,
          id: p.game,
          name: "Space",
          role: "reference",
          baseRef: `games/${p.game}/base`,
          map: p.map,
        },
      }))
      .on("gmpp.standing", () => ({
        report: F.standing,
        fetch: {
          requested: [],
          fetched: [],
          complete: true,
          problems: [],
          captures: 1,
          commands: 1,
          waitedMs: 0,
          dumpBytes: 1,
        },
      }));
    const user = setup(host);
    await user.click(
      await screen.findByRole("button", {
        name: /Match this game to the project/,
      }),
    );
    const table = await screen.findByRole("table", {
      name: "Proposed mapping",
    });
    await user.click(within(table).getByRole("checkbox", { name: "Map #12" })); // skip the lamp
    await user.selectOptions(
      within(table).getByRole("combobox", { name: "Game object for #11" }),
      "#113",
    );
    expect(
      within(table).getByRole("checkbox", { name: "Map #11" }),
    ).toHaveProperty("checked", true); // picking a candidate by hand confirms it
    await user.click(
      screen.getByRole("button", { name: "Adopt as base for this game (2)" }),
    );
    await screen.findByText(/Adopted: 2 objects \(7 attributes\)/);
    expect(host.callsOf("gmpp.match.adopt")[0]).toMatchObject({
      root: "r",
      dir: "proj",
      session: "a",
      game: "space",
      source: "game",
      map: { "#10": "#110", "#11": "#113" },
    });
    // the check then reads the game through what was adopted
    await user.click(screen.getByRole("button", { name: "Check for changes" }));
    await screen.findByRole("region", { name: "Changes" });
    expect(host.callsOf("gmpp.standing")[0]).toMatchObject({ game: "space" });
  });

  it("can take the project's existing/ texts as the base", async () => {
    const host = hostWith().on("gmpp.match.adopt", (p) => ({
      adopted: {
        game: p.game,
        ref: "r",
        snapshot: "s",
        source: p.source,
        objects: 2,
        attributes: 3,
        mapped: 2,
        identity: false,
        profileCreated: true,
      },
      game: { v: 1, id: p.game, role: "test", map: p.map },
    }));
    const user = setup(host);
    await user.click(
      await screen.findByRole("button", {
        name: /Match this game to the project/,
      }),
    );
    await user.selectOptions(
      await screen.findByRole("combobox", { name: /The base is/ }),
      "existing",
    );
    await user.click(
      screen.getByRole("button", { name: /Adopt as base for this game/ }),
    );
    await screen.findByText(/Adopted/);
    expect(host.callsOf("gmpp.match.adopt")[0]).toMatchObject({
      source: "existing",
    });
  });

  it("offers no adopt button when read only, and says so when the game could not be read", async () => {
    const host = hostWith();
    const user = setup(host, { readOnly: true });
    await user.click(
      await screen.findByRole("button", {
        name: /Match this game to the project/,
      }),
    );
    await screen.findByRole("table", { name: "Proposed mapping" });
    expect(screen.queryByRole("button", { name: /Adopt as base/ })).toBeNull();
    cleanup();
    const bad = new MockGmppHost()
      .sessions([SPACE])
      .reply("gmpp.discover", {
        discovery: { objects: [], tracked: 4, new: 0, counts: {} },
      })
      .reply("gmpp.games.list", { games: [] })
      .fail("gmpp.match", "gmpp", "the game sent none of the 4 objects");
    const u2 = setup(bad);
    await u2.click(
      await screen.findByRole("button", {
        name: /Match this game to the project/,
      }),
    );
    await screen.findByText(/the game sent none of the 4 objects/);
  });

  it("is not offered before any object is tracked", async () => {
    const host = hostWith();
    setup(host, { objects: [] });
    await screen
      .findByRole("button", { name: "Suggest defines for this game" })
      .catch(() => null);
    expect(
      screen.queryByRole("button", { name: /Match this game to the project/ }),
    ).toBeNull();
  });
});

describe("the choices", () => {
  it("preselect the confident rows and never map two project objects to one game object", () => {
    const c = initialChoices(REPORT);
    expect(c).toEqual({ "#10": "#110", "#11": "", "#12": "#112", "#13": "" });
    const { map, clash } = chosenMap({
      "#10": "#110",
      "#11": "#110",
      "#12": "",
    });
    expect(map).toEqual({ "#10": "#110" });
    expect(clash).toHaveLength(1);
  });
});
