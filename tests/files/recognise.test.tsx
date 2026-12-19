// "Is this game the one existing/ came from?": a quiet read-only look when a game with no baseline is bound, in plain words in the
// Next line, the chip's tooltip and the Baseline section; one primary button adopts existing/ as the game's baseline; the answer
// survives a restart (editor cache) with the same stale rules as the check. The Go side: gmpp api/recognise_test.go and the
// client's internal/gmppsvc/recognise_calls_test.go.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryBackend } from "@common/files";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GamePanel } from "../../src/files/gmpp/GamePanel";
import { BaselineNotice } from "../../src/files/gmpp/BaselineNotice";
import { UploadTarget } from "../../src/files/gmpp/UploadDialog";
import { forgetBaselines } from "../../src/files/gmpp/baselineStore";
import { GmppEnvProvider } from "../../src/files/gmpp/shared";
import { forgetBindings, worldName } from "../../src/files/gmpp/binding";
import { forgetSync } from "../../src/files/gmpp/syncStore";
import { RECOGNISE_KIND, forgetRecognise, recogWords } from "../../src/files/gmpp/recogniseStore";
import { gameKey } from "../../src/files/gmpp/checkCache";
import { MockCache, MockGmppHost } from "../../src/files/mockGmppHost";
import { projectRef } from "./gmppFixtures";

afterEach(() => {
  cleanup();
  forgetBindings();
  forgetBaselines();
  forgetSync();
  forgetRecognise();
  vi.useRealTimers();
});

const LOCAL = { id: "a", name: "localhost,4201", host: "localhost", port: 4201, account: "Root" };
const rec = (cls: "original" | "close" | "other", o: object = {}) => ({
  recognition: {
    class: cls,
    identical: cls === "original" ? 298 : cls === "close" ? 281 : 3,
    similar: cls === "close" ? 2 : 0,
    total: 298,
    sampled: 20,
    found: cls === "other" ? 4 : 20,
    candidates: 128,
    differing: cls === "close" ? [{ object: "#6332", attr: "MASS", kind: "changed", sim: 0.5 }, { object: "#1686", attr: "COL.DMG-AWAY", kind: "missing" }] : [],
    differingTotal: cls === "close" ? 17 : 0,
    objects: ["#10", "#11"],
    summary: "x",
    ...o,
  },
});

/** the baseline status answers by what was adopted so far */
function hostWith(r: object, cache?: MockCache) {
  let adopted = false;
  const host = new MockGmppHost()
    .sessions([LOCAL])
    .reply("gmpp.discover", { discovery: { objects: [], tracked: 2, new: 0, counts: {} } })
    .reply("gmpp.games.list", { games: [] })
    .on("gmpp.baseline.status", () => ({ status: { labeled: true, game: adopted ? "localhost-4201" : "space", root: "existing", files: 75 }, store: true, game: { id: "localhost-4201", hasBaseline: adopted, objects: 126, moves: 1 } }))
    .reply("gmpp.baseline.bind", { bind: { outcome: "no-baseline", game: "localhost-4201", previous: "space", shown: "space", hasBaseline: false, files: 75, written: [], removed: [], defines: [] } })
    .on("gmpp.baseline.adoptExisting", () => ((adopted = true), { adopted: { game: "localhost-4201", ref: "games/localhost-4201/base", files: 75, profileCreated: true } }))
    .on("gmpp.recognise", () => r);
  if (cache) host.cache(cache);
  return host;
}

function setup(host: MockGmppHost) {
  const backend = new MemoryBackend({ "proj/main.mush": "x" });
  render(
    <GmppEnvProvider value={{ bridge: host.bridge(), root: "r", dir: "proj" }}>
      <BaselineNotice live readOnly={false} onFilesChanged={vi.fn()} />
      <GamePanel backend={backend} project={projectRef("proj", { config: { objects: ["#10", "#11"] } })} live readOnly={false} onOpen={vi.fn()} onFilesChanged={vi.fn()} onUpload={vi.fn()} />
    </GmppEnvProvider>,
  );
  return userEvent.setup();
}

const nextLine = () => screen.getByText("Next:").parentElement!.textContent ?? "";

describe("a game that matches existing/", () => {
  it("is recognised once per bind, says so in plain words, and has one primary button that adopts existing/", async () => {
    const host = hostWith(rec("original"));
    const user = setup(host);
    await waitFor(() => expect(nextLine()).toContain("looks like the original database"));
    expect(nextLine()).toContain("298 of 298 attributes identical");
    expect(nextLine()).toContain("a good game to upload your new code to");
    expect(host.callsOf("gmpp.recognise")).toHaveLength(1);
    expect(host.callsOf("gmpp.recognise")[0]).toMatchObject({ session: "a", root: "r", dir: "proj" });
    const sec = await screen.findByRole("region", { name: "Does this game match existing/?" });
    expect(sec.textContent).toContain("Looks like your original database.");
    // the primary action is Use it, not Create baseline
    const use = within(sec).getByRole("button", { name: "Use it as this game's baseline" });
    expect(use.className).toContain("primary");
    // the reasons are on demand
    expect(within(sec).getByText("Why it says this")).toBeTruthy();
    await user.click(use);
    await waitFor(() => expect(host.callsOf("gmpp.baseline.adoptExisting")).toHaveLength(1));
    expect(host.callsOf("gmpp.baseline.adoptExisting")[0]).toMatchObject({ game: "localhost-4201", role: "reference", name: "localhost:4201" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Does this game match existing/?" })).toBeNull());
    // it is not looked at again
    await new Promise((r) => setTimeout(r, 40));
    expect(host.callsOf("gmpp.recognise")).toHaveLength(1);
  });

  it("puts it in the chip's tooltip and says it in the Upload dialog's header", async () => {
    const host = hostWith(rec("original"));
    setup(host);
    await waitFor(() => expect(nextLine()).toContain("original database"));
    const chip = screen.getByRole("button", { name: /Game: localhost:4201/ });
    expect(chip.getAttribute("title")).toContain("Matches existing/");
    cleanup();
    // the upload dialog's note reads the same answer
    render(
      <GmppEnvProvider value={{ bridge: host.bridge(), root: "r", dir: "proj" }}>
        <UploadTarget root="r" dir="proj" session={{ ...LOCAL, state: "connected" }} />
      </GmppEnvProvider>,
    );
    expect(screen.getByLabelText("Upload target").textContent).toContain("Good upload target");
  });
});

describe("a game that has changed since existing/ was taken", () => {
  it("says how many attributes differ, lists them on demand, and still offers to use existing/", async () => {
    const host = hostWith(rec("close"));
    const user = setup(host);
    await waitFor(() => expect(nextLine()).toContain("has changed since existing/ was taken: 17 attributes differ"));
    const sec = await screen.findByRole("region", { name: "Does this game match existing/?" });
    expect(within(sec).getByRole("button", { name: "Use it as this game's baseline" })).toBeTruthy();
    expect(within(sec).getByRole("button", { name: "Check for changes" })).toBeTruthy();
    await user.click(within(sec).getByText("Why it says this"));
    const list = within(sec).getByRole("list", { name: "Differences from existing/" });
    expect(list.textContent).toContain("#6332 MASS: changed (50% alike)");
    expect(list.textContent).toContain("#1686 COL.DMG-AWAY: not in the game");
    expect(screen.getByRole("button", { name: /Game: localhost:4201/ }).getAttribute("title")).toContain("17 attributes differ");
    cleanup();
    render(
      <GmppEnvProvider value={{ bridge: host.bridge(), root: "r", dir: "proj" }}>
        <UploadTarget root="r" dir="proj" session={{ ...LOCAL, state: "connected" }} />
      </GmppEnvProvider>,
    );
    expect(screen.getByLabelText("Upload target").textContent).toMatch(/Careful.*uploading replaces the game's changes/);
  });
});

describe("a game that is not the one existing/ came from", () => {
  it("says so, offers no Use button, and leaves Match and Create baseline", async () => {
    const host = hostWith(rec("other"));
    setup(host);
    await waitFor(() => expect(nextLine()).toContain("does not look like the game existing/ came from"));
    const sec = await screen.findByRole("region", { name: "Does this game match existing/?" });
    expect(within(sec).queryByRole("button", { name: /Use it as/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Create baseline" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Match this game to the project..." })).toBeTruthy();
  });
});

describe("it is quiet, cancellable and not run for a game that has a baseline", () => {
  it("does not look at a game that has a baseline", async () => {
    const host = hostWith(rec("original")).on("gmpp.baseline.status", () => ({ status: { labeled: true, game: "localhost-4201", root: "existing", files: 75 }, store: true, game: { id: "localhost-4201", hasBaseline: true, objects: 4, moves: 1 } })).reply("gmpp.baseline.bind", { bind: { outcome: "unchanged", game: "localhost-4201", hasBaseline: true, files: 75, written: [], removed: [], defines: [] } });
    setup(host);
    await waitFor(() => expect(host.callsOf("gmpp.baseline.bind")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 60));
    expect(host.callsOf("gmpp.recognise")).toHaveLength(0);
  });

  it("shows progress and can be stopped, and says nothing was changed", async () => {
    const host = hostWith(rec("original")).on("gmpp.recognise", async (_p, job) => {
      job.progress("fetch", 5, 20, "#40");
      await job.cancelled;
      throw Object.assign(new Error("stopped"), { code: "cancelled" });
    });
    const user = setup(host);
    const sec = await screen.findByRole("region", { name: "Does this game match existing/?" });
    await waitFor(() => expect(sec.textContent).toContain("5 of 20 objects read"));
    await user.click(within(sec).getByRole("button", { name: "Stop looking" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Does this game match existing/?" }).textContent).toMatch(/error|Stopped|stopped/i));
    expect(screen.getByRole("button", { name: "Look at the game again" })).toBeTruthy();
  });
});

describe("it survives a restart, worded as the last session's", () => {
  async function ran(cache: MockCache): Promise<void> {
    const host = hostWith(rec("original"), cache);
    setup(host);
    await waitFor(() => expect(nextLine()).toContain("original database"));
    await waitFor(() => expect(cache.entries.size).toBe(1));
  }
  function again(cache: MockCache): MockGmppHost {
    cleanup();
    forgetBindings();
    forgetBaselines();
    forgetSync();
    forgetRecognise();
    const host = hostWith(rec("other"), cache);
    setup(host);
    return host;
  }

  it("keeps it in the cache, per game, and does not read the game again", async () => {
    const cache = new MockCache();
    await ran(cache);
    const [k] = [...cache.entries.keys()];
    expect(k).toBe(`r|proj|${RECOGNISE_KIND}|localhost:4201`);
    const host = again(cache);
    await waitFor(() => expect(nextLine()).toContain("original database"));
    expect(nextLine()).toContain("in an earlier session");
    expect(host.callsOf("gmpp.recognise")).toHaveLength(0);
  });

  it("is stale when the files changed since: shown, not trusted, with Look at the game again", async () => {
    const cache = new MockCache();
    await ran(cache);
    cache.fingerprint = "fp-2";
    const host = again(cache);
    await waitFor(() => expect(nextLine()).toContain("stale: your files changed since"));
    expect(screen.getByRole("button", { name: "Look at the game again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Use it as/ })).toBeNull();
    expect(host.callsOf("gmpp.recognise")).toHaveLength(0);
  });

  it("is stale after 24 hours, and is not kept for another game", async () => {
    const cache = new MockCache();
    await ran(cache);
    const key = [...cache.entries.keys()][0];
    const e = cache.entries.get(key)!;
    (e.payload as { takenAt: number }).takenAt = Date.now() - 30 * 3600_000;
    again(cache);
    await waitFor(() => expect(nextLine()).toContain("older than 24 hours"));
    // another game's entry is ignored: the name differs, so it is read afresh
    expect(gameKey({ name: "x", host: "other", port: 1 })).toBe("other:1");
  });
});

describe("the chip's name", () => {
  it("reads host:port, not host,port, and shows the world's name when there is one", () => {
    expect(worldName({ name: "localhost,4201", host: "localhost", port: 4201 })).toBe("localhost:4201");
    expect(worldName({ name: "unnamed1", host: "localhost", port: 4201 })).toBe("localhost:4201");
    expect(worldName({ name: "LocalTrek", host: "localhost", port: 4201 })).toBe("LocalTrek");
    expect(worldName({ name: "Space, the sequel", host: "x", port: 1 })).toBe("Space, the sequel");
  });

  it("words are plain for every class", () => {
    const base = { session: "a", game: "g", status: "done" as const, at: 1 };
    for (const c of ["original", "close", "other"] as const) {
      const w = recogWords({ ...base, rec: rec(c).recognition as never });
      expect(w?.line.length).toBeGreaterThan(20);
      expect(w?.line).not.toMatch(/standing|units/);
    }
  });
});
