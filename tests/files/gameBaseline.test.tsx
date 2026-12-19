// The baseline follows the Game chip: existing/ is the working view of ONE game's baseline. Binding the project to a
// game makes the folder show that game's baseline and says so in one small notice; a game with no baseline gets a
// prompt; hand edits of the game being left are asked about; the Game tab's Baseline section creates, refreshes,
// compares and restores. The Go side of the same calls is tested in the client (internal/gmppsvc/baseline_calls_test.go)
// and in gmpp (api/baseline_game_test.go).
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryBackend } from "@common/files";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GamePanel } from "../../src/files/gmpp/GamePanel";
import { BaselineNotice } from "../../src/files/gmpp/BaselineNotice";
import { baselineFinding, forgetBaselines } from "../../src/files/gmpp/baselineStore";
import { GmppEnvProvider } from "../../src/files/gmpp/shared";
import { forgetBindings } from "../../src/files/gmpp/binding";
import { MockGmppHost } from "../../src/files/mockGmppHost";
import { projectRef } from "./gmppFixtures";

afterEach(() => {
  cleanup();
  forgetBindings();
  forgetBaselines();
});

const SPACE = { id: "a", name: "Space", host: "space.example", port: 4201, account: "TASpace" };

const status = (o: object = {}) => ({
  status: { labeled: true, game: "default", root: "existing", files: 75, created: "2026-12-10T12:00:00Z", ...o },
  store: true,
  game: { id: "space", hasBaseline: true, snapshot: "s1", objects: 126, moves: 1, created: "2026-12-19T09:00:00Z" },
});
const bind = (o: object = {}) => ({
  bind: { outcome: "switched", game: "space", previous: "default", shown: "space", hasBaseline: true, files: 126, savedPrevious: true, written: ["existing/a.mush"], removed: [], defines: ["WITH_EXISTING"], ...o },
});

function hostWith(): MockGmppHost {
  return new MockGmppHost()
    .sessions([SPACE])
    .reply("gmpp.discover", { discovery: { objects: [], tracked: 4, new: 0, counts: {} } })
    .reply("gmpp.games.list", { games: [] })
    .reply("gmpp.options.set", { changed: true })
    .reply("gmpp.baseline.status", status());
}

function setup(host: MockGmppHost, opts: { readOnly?: boolean; onFilesChanged?: () => void } = {}) {
  const onFilesChanged = opts.onFilesChanged ?? vi.fn();
  const backend = new MemoryBackend({ "proj/main.mush": "x" });
  const project = projectRef("proj", { config: { objects: ["#10", "#11"] } });
  render(
    <GmppEnvProvider value={{ bridge: host.bridge(), root: "r", dir: "proj" }}>
      <BaselineNotice live readOnly={!!opts.readOnly} onFilesChanged={onFilesChanged} />
      <GamePanel backend={backend} project={project} live readOnly={!!opts.readOnly} onOpen={vi.fn()} onFilesChanged={onFilesChanged} onUpload={vi.fn()} />
    </GmppEnvProvider>,
  );
  return { user: userEvent.setup(), onFilesChanged };
}

describe("the baseline follows the Game chip", () => {
  it("switches existing/ to the bound game, says so in one line, reloads the changed files and puts the game's defines in force", async () => {
    const host = hostWith().reply("gmpp.baseline.bind", bind());
    const { onFilesChanged } = setup(host);
    const note = await screen.findByRole("status", { name: "Baseline" });
    expect(note.textContent).toContain("Switched baseline to Space: 126 files; saved default's");
    expect(host.callsOf("gmpp.baseline.bind")[0]).toMatchObject({ root: "r", dir: "proj", game: "space" });
    expect(host.callsOf("gmpp.options.set")[0]).toMatchObject({ patch: { defines: ["WITH_EXISTING"] } });
    expect(onFilesChanged).toHaveBeenCalled();
    // the same binding again does not bind again
    await new Promise((r) => setTimeout(r, 50));
    expect(host.callsOf("gmpp.baseline.bind")).toHaveLength(1);
  });

  it("is silent when the folder already shows the game", async () => {
    const host = hostWith().reply("gmpp.baseline.bind", bind({ outcome: "unchanged", written: [], defines: [] }));
    setup(host);
    await waitFor(() => expect(host.callsOf("gmpp.baseline.bind")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("status", { name: "Baseline" })).toBeNull();
  });

  it("offers Create baseline for a game that has none, and makes it", async () => {
    const host = hostWith()
      .reply("gmpp.baseline.bind", bind({ outcome: "no-baseline", hasBaseline: false, files: 75, written: [], defines: [], shown: "default" }))
      .on("gmpp.baseline.create", () => ({ created: { outcome: "created", game: "space", objects: 4, fetched: 4, bind: bind().bind } }));
    const { user, onFilesChanged } = setup(host);
    const note = await screen.findByRole("status", { name: "Baseline" });
    expect(note.textContent).toContain("Space has no baseline yet");
    await user.click(within(note).getByRole("button", { name: /Create baseline for Space/ }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Baseline" }).textContent).toContain("Created the baseline of Space: 4 objects read"));
    expect(host.callsOf("gmpp.baseline.create")[0]).toMatchObject({ session: "a", game: "space" });
    expect(onFilesChanged).toHaveBeenCalled();
  });

  it("asks before it drops hand edits of the game being left: Keep my edits as a new snapshot, or Discard", async () => {
    let n = 0;
    const host = hostWith().on("gmpp.baseline.bind", () => {
      n++;
      return n === 1 ? bind({ outcome: "needs-choice", edited: ["existing/a.mush", "existing/b.mush"], written: [], defines: [] }) : bind({ keptSnapshot: "k1", written: [], defines: [], edited: [] });
    });
    const { user } = setup(host);
    const note = await screen.findByRole("alert", { name: "Baseline" });
    expect(note.textContent).toContain("2 files in existing/ were edited by hand");
    expect(host.callsOf("gmpp.baseline.bind")).toHaveLength(1);
    await user.click(within(note).getByRole("button", { name: "Keep my edits as a new snapshot" }));
    await waitFor(() => expect(host.callsOf("gmpp.baseline.bind")[1]).toMatchObject({ game: "space", edited: "keep" }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Baseline" }).textContent).toContain("Your edits are kept as a new snapshot"));
  });

  it("does nothing to the folder in a read-only location", async () => {
    const host = hostWith().reply("gmpp.baseline.bind", bind());
    setup(host, { readOnly: true });
    await screen.findByRole("region", { name: "Baseline" });
    await new Promise((r) => setTimeout(r, 40));
    expect(host.callsOf("gmpp.baseline.bind")).toHaveLength(0);
  });
});

describe("the Baseline section of the Game tab", () => {
  it("says which game existing/ shows and what the store holds, and Refresh makes a new snapshot", async () => {
    const host = hostWith()
      .reply("gmpp.baseline.bind", bind({ outcome: "unchanged", written: [], defines: [] }))
      .on("gmpp.baseline.create", () => ({
        created: { outcome: "created", game: "space", refresh: true, objects: 4, fetched: 4, diff: { a: "s1", b: "s2", added: [], removed: [], changed: [{ key: "#11" }], unchanged: 3, attrs: { "#11": { changed: ["CMD"] } } }, bind: bind({ outcome: "unchanged" }).bind },
      }));
    const { user } = setup(host);
    const sec = await screen.findByRole("region", { name: "Baseline" });
    await waitFor(() => expect(sec.textContent).toContain("existing/ shows the baseline of default: 75 files"));
    expect(sec.textContent).toContain("baseline of 126 objects");
    await user.click(within(sec).getByRole("button", { name: "Refresh baseline" }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Baseline" }).textContent).toContain("1 object changed, 0 objects added since the last snapshot"));
  });

  it("compares with the previous snapshot when the baseline has moved", async () => {
    const host = hostWith()
      .reply("gmpp.baseline.bind", bind({ outcome: "unchanged", written: [], defines: [] }))
      .reply("gmpp.baseline.status", { ...status(), game: { ...status().game, moves: 2 } })
      .reply("gmpp.baseline.compare", { diff: { a: "s1", b: "s2", added: [], removed: [], changed: [{ key: "#11" }], unchanged: 3, attrs: { "#11": { changed: ["CMD"] } } } });
    const { user } = setup(host);
    const sec = await screen.findByRole("region", { name: "Baseline" });
    await user.click(await within(sec).findByRole("button", { name: "Compare with previous snapshot" }));
    const what = await screen.findByRole("status", { name: "What changed" });
    expect(what.textContent).toContain("1 object changed");
    expect(what.textContent).toContain("#11: CMD");
  });

  it("flags files edited by hand calmly and restores them", async () => {
    const host = hostWith()
      .reply("gmpp.baseline.bind", bind({ outcome: "unchanged", written: [], defines: [] }))
      .reply("gmpp.baseline.status", status({ edited: ["existing/chips/relay.mush"] }))
      .reply("gmpp.baseline.restore", { restored: ["existing/chips/relay.mush"] });
    const { user, onFilesChanged } = setup(host);
    const sec = await screen.findByRole("region", { name: "Baseline" });
    await waitFor(() => expect(sec.textContent).toContain("1 file of existing/ was changed by hand"));
    expect(sec.textContent).toContain("existing/chips/relay.mush");
    await user.click(within(sec).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(host.callsOf("gmpp.baseline.restore")).toHaveLength(1));
    expect(onFilesChanged).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("status", { name: "Baseline" }).textContent).toContain("Restored 1 file of existing/"));
  });

  it("the editor's warning for a file edited by hand", async () => {
    const host = hostWith().reply("gmpp.baseline.bind", bind({ outcome: "unchanged", written: [], defines: [] })).reply("gmpp.baseline.status", status({ edited: ["existing/x.mush"] }));
    setup(host);
    await waitFor(() => expect(baselineFinding("r", "proj", "existing/x.mush")?.message).toContain("edited by hand"));
    expect(baselineFinding("r", "proj", "existing/y.mush")).toBeNull();
  });
});
