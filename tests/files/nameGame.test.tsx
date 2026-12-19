// An open connection that was opened by address ("localhost,4201" / "localhost:4201") is named by the person: the open session
// is renamed (engine.renameSession, no reconnect) and the Game chip, the profile id and the World manager follow.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorldManager } from "@common/components/dialogs/WorldManager";
import { MockEngine } from "@common/api/mock";
import type { SessionInfo, WorldConfig } from "@common/api/types";
import { useSessions, useUi } from "@common/state/stores";
import { GameChip } from "../../src/files/gmpp/GameChip";
import { forgetBindings, profileIdOf } from "../../src/files/gmpp/binding";
import { setNameGameHandler } from "../../src/files/gmpp/nameGame";
import type { GameBinding } from "../../src/files/gmpp/binding";

afterEach(() => {
  cleanup();
  forgetBindings();
  setNameGameHandler(null);
});

const OPEN = { id: "localhost:4201", name: "localhost:4201", host: "localhost", port: 4201, tls: false, state: "connected", via: "direct" } as unknown as SessionInfo;

function setupManager(rename: (id: string, name: string) => Promise<void>) {
  const engine = new MockEngine();
  const store: WorldConfig[] = [];
  engine.saveWorld = async (x: WorldConfig) => {
    const s = { ...x, id: x.id || "new-1" };
    store.push(s);
    return s;
  };
  engine.listWorlds = async () => [...store];
  engine.renameSession = rename;
  useUi.setState({ engine, worlds: [], squatters: [], editWorldId: null, worldsAdd: false, dialog: null });
  useSessions.setState({ sessions: { [OPEN.id]: OPEN }, fg: null });
}

async function saveNew() {
  useUi.getState().openAddWorld();
  render(<WorldManager />);
  const f = within(screen.getByRole("form", { name: "Edit world" }));
  await userEvent.type(f.getByLabelText("Name"), "LocalTrek");
  await userEvent.type(f.getByLabelText("Host"), "localhost");
  const port = f.getByLabelText("Port");
  await userEvent.clear(port);
  await userEvent.type(port, "4201");
  await userEvent.click(f.getByRole("button", { name: "Save" }));
}

describe("saving a world at the address of an open connection", () => {
  it("offers the name to the open connection in one line, and renames it on a click", async () => {
    const rename = vi.fn(async () => undefined);
    setupManager(rename);
    await saveNew();
    const offer = await screen.findByText(/is open at this address/);
    expect(offer.textContent).toContain("localhost:4201");
    expect(rename).not.toHaveBeenCalled(); // an offer, not a silent change
    await userEvent.click(within(offer).getByRole("button", { name: "Use this name for the open connection" }));
    await waitFor(() => expect(rename).toHaveBeenCalledWith("localhost:4201", "LocalTrek"));
    expect(await screen.findByText("The open connection is now called LocalTrek.")).toBeTruthy();
  });

  it("says why when the engine refuses the name", async () => {
    setupManager(async () => {
      throw new Error("there is already a world named LocalTrek");
    });
    await saveNew();
    await userEvent.click(await screen.findByRole("button", { name: "Use this name for the open connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("there is already a world named LocalTrek");
  });

  it("offers nothing when no connection is open at the address", async () => {
    setupManager(async () => undefined);
    useSessions.setState({ sessions: {}, fg: null });
    await saveNew();
    await screen.findByText("Saved LocalTrek.");
    expect(screen.queryByText(/is open at this address/)).toBeNull();
  });
});

describe("the Game chip", () => {
  const binding = (name: string, worldId?: string): GameBinding =>
    ({ sessions: [], front: null, error: null, boundId: "a", session: { id: "a", name, host: "localhost", port: 4201, state: "connected", ...(worldId ? { worldId } : {}) }, status: "bound", bind: () => {}, refresh: async () => [] }) as unknown as GameBinding;

  it("reads host:port for a quick connect, and has Name this game... only for one that is not a saved world", async () => {
    const asked = vi.fn();
    setNameGameHandler(asked);
    render(<GameChip binding={binding("localhost,4201")} />);
    const chip = screen.getByRole("button", { name: "Game: localhost:4201" });
    await userEvent.click(chip);
    await userEvent.click(await screen.findByRole("button", { name: "Name this game..." }));
    expect(asked).toHaveBeenCalledWith("a");
    cleanup();
    render(<GameChip binding={binding("LocalTrek", "w1")} />);
    await userEvent.click(screen.getByRole("button", { name: "Game: LocalTrek" }));
    expect(screen.queryByRole("button", { name: "Name this game..." })).toBeNull();
  });

  it("keeps the game's profile id when the connection is named while it is open", () => {
    const quick = { id: "a", name: "localhost,4201", host: "localhost", port: 4201 };
    expect(profileIdOf(quick)).toBe("localhost-4201");
    expect(profileIdOf({ ...quick, name: "LocalTrek" })).toBe("localhost-4201"); // renamed: same session, same game
    expect(profileIdOf({ id: "b", name: "LocalTrek", host: "localhost", port: 4201 })).toBe("localtrek"); // a connection opened under that name
  });
});
