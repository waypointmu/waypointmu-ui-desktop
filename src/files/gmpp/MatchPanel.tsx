// SPDX-License-Identifier: GPL-3.0-or-later
//
// "Match this game to the project": for a game whose objects have other numbers than the project's (and no
// baseline to say which is which), gmpp compares the project's attribute texts with the game's objects and
// proposes which object is which. Nothing is applied: each row is accepted, skipped or pointed at another
// candidate, and "Adopt as base for this game" records what was confirmed (the matched texts become the game's
// base, the mapping stays with the game's profile). Hidden until asked: one button in the Game tab.
import { useState } from "react";
import { shown } from "@common/files";
import type {
  GmppAdoptResult,
  GmppGameProfile,
  GmppMatchReport,
  GmppObjectMatch,
} from "../gmppTypes";
import { ProgressBar, sayError, useGmppEnv, useRunner } from "./shared";
import { profileFor } from "./binding";

export interface MatchPanelProps {
  /** the connection this project is bound to */
  session: { id: string; name: string; host?: string; port?: number };
  readOnly: boolean;
  /** another game action is running */
  busy: boolean;
  /** the base and the mapping were recorded: the profile now kept for the game */
  onAdopted(game: GmppGameProfile): void;
}

const pct = (c: number): number => Math.round(c * 100);
const STATUS: Record<string, string> = {
  same: "at the same number",
  matched: "found at another number",
  ambiguous: "ambiguous: two are about as alike",
  none: "no match",
};

/** The row's choice: a game object "#N", or '' to skip. */
type Choices = Record<string, string>;

export function initialChoices(r: GmppMatchReport): Choices {
  const c: Choices = {};
  for (const o of r.objects) c[o.project] = o.auto && o.game ? o.game : "";
  return c;
}

/** The map that goes to the host: only the rows with a choice, and only one project object per game object (a later row loses). */
export function chosenMap(c: Choices): {
  map: Record<string, string>;
  clash: string[];
} {
  const map: Record<string, string> = {};
  const used = new Map<string, string>();
  const clash: string[] = [];
  for (const [p, g] of Object.entries(c)) {
    if (!g) continue;
    const other = used.get(g);
    if (other) {
      clash.push(`${other} and ${p} are both ${g}`);
      continue;
    }
    used.set(g, p);
    map[p] = g;
  }
  return { map, clash };
}

export function MatchPanel({
  session,
  readOnly,
  busy,
  onAdopted,
}: MatchPanelProps) {
  const { bridge, root, dir } = useGmppEnv();
  const runner = useRunner(bridge);
  const adoptRunner = useRunner(bridge);
  const [report, setReport] = useState<GmppMatchReport | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  const [source, setSource] = useState<"game" | "existing">("game");
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<GmppAdoptResult | null>(null);
  const working = runner.running || adoptRunner.running;

  const run = async (): Promise<void> => {
    setMsg(null);
    setDone(null);
    setReport(null);
    try {
      const r = await runner.run((id) =>
        bridge.match({ root, dir, id, session: session.id }),
      );
      if (r.match) {
        setReport(r.match);
        setChoices(initialChoices(r.match));
        if (r.status !== "done")
          setMsg(
            r.status === "cancelled"
              ? "Stopped: this is what was reached."
              : (r.error ?? "The game could not be read completely."),
          );
      } else
        setMsg(
          r.status === "cancelled"
            ? "Stopped."
            : (r.error ?? "The game could not be read."),
        );
    } catch (e) {
      setMsg(sayError(e));
    }
  };

  const { map, clash } = chosenMap(choices);
  const count = Object.keys(map).length;

  const adopt = async (): Promise<void> => {
    setMsg(null);
    try {
      const games = await bridge
        .gamesList(root, dir)
        .catch(() => [] as GmppGameProfile[]);
      const { profile } = profileFor(session, games);
      const r = await adoptRunner.run((id) =>
        bridge.matchAdopt({
          root,
          dir,
          id,
          session: session.id,
          game: profile.id,
          name: profile.name,
          map,
          source,
        }),
      );
      if (r.adopted && r.game) {
        setDone(r.adopted);
        onAdopted(r.game);
      } else
        setMsg(
          r.status === "cancelled"
            ? "Stopped. Nothing was recorded."
            : (r.error ?? "Nothing was recorded."),
        );
    } catch (e) {
      setMsg(sayError(e));
    }
  };

  return (
    <div className="wpg-match">
      <div className="wpg-row">
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy || working}
        >
          Match this game to the project...
        </button>
        <span className="wpg-dim">
          For a game whose objects have other numbers than the project&apos;s.
          Reads the game and proposes which object is which; nothing is applied
          until you confirm.
        </span>
      </div>
      <ProgressBar runner={runner} what="the match" />
      {msg && <p role="status">{shown(msg)}</p>}
      {report && !done && (
        <section
          aria-label="Match this game to the project"
          className="wpg-matchview"
        >
          <h4>Match this game to the project</h4>
          <p>
            {report.identity && report.counts.same === report.objects.length
              ? "Every object of the project is at its own number in this game: there is nothing to translate."
              : `${report.objects.length} objects of the project looked for in ${report.read.length} objects of the game. ${report.auto} are confident enough to be preselected.`}
          </p>
          {(report.notes ?? []).map((n, i) => (
            <p key={i} className="wpg-dim">
              {shown(n)}
            </p>
          ))}
          <table aria-label="Proposed mapping">
            <thead>
              <tr>
                <th>Map</th>
                <th>Project object</th>
                <th>Game object</th>
                <th>Confidence</th>
                <th>Attributes</th>
              </tr>
            </thead>
            <tbody>
              {report.objects.map((o) => (
                <MatchRow
                  key={o.project}
                  o={o}
                  choice={choices[o.project] ?? ""}
                  onChoice={(g) =>
                    setChoices((c) => ({ ...c, [o.project]: g }))
                  }
                  readOnly={readOnly || working}
                />
              ))}
            </tbody>
          </table>
          {clash.length > 0 && (
            <p role="alert">
              Two project objects cannot be one game object: {clash.join("; ")}.
              The second is left out.
            </p>
          )}
          {!readOnly && (
            <div className="wpg-row">
              <label>
                The base is
                <select
                  value={source}
                  onChange={(e) =>
                    setSource(e.target.value as "game" | "existing")
                  }
                  disabled={working}
                >
                  <option value="game">
                    the game&apos;s own texts (the game holds the original)
                  </option>
                  <option value="existing">
                    the project&apos;s existing/ texts (the game holds our
                    changes)
                  </option>
                </select>
              </label>
              <button
                type="button"
                className="primary"
                disabled={count === 0 || working || busy}
                onClick={() => void adopt()}
              >
                Adopt as base for this game ({count})
              </button>
            </div>
          )}
          {!readOnly && (
            <p className="wpg-dim">
              Adopting records the {count} confirmed objects as this game&apos;s
              base and keeps the mapping with the game. Checking and applying
              changes then read the game through it; uploading to a game with
              other numbers is not supported yet and is refused.
            </p>
          )}
          <ProgressBar runner={adoptRunner} what="adopting the base" />
        </section>
      )}
      {done && (
        <p role="status">
          Adopted: {done.objects} objects ({done.attributes} attributes) are now
          the base of {shown(done.game)}
          {done.identity ? "." : `, with ${done.mapped} object numbers mapped.`}
          {done.missing && done.missing.length > 0
            ? ` No text for ${done.missing.join(" ")}.`
            : ""}{" "}
          Check for changes will use them.
        </p>
      )}
    </div>
  );
}

function MatchRow({
  o,
  choice,
  onChoice,
  readOnly,
}: {
  o: GmppObjectMatch;
  choice: string;
  onChoice(g: string): void;
  readOnly: boolean;
}) {
  const options = [
    ...(o.game
      ? [{ game: o.game, name: o.gameName, confidence: o.confidence }]
      : []),
    ...(o.alternatives ?? []),
  ];
  const shownConf =
    options.find((x) => x.game === choice)?.confidence ?? o.confidence;
  return (
    <tr aria-label={`Match of ${o.project}`}>
      <td>
        <input
          type="checkbox"
          aria-label={`Map ${o.project}`}
          checked={!!choice}
          disabled={readOnly || options.length === 0}
          onChange={(e) =>
            onChoice(e.target.checked ? o.game || options[0]?.game || "" : "")
          }
        />
      </td>
      <td>
        {shown(o.project)}
        {o.name ? <span className="wpg-dim"> {shown(o.name)}</span> : null}
      </td>
      <td>
        {options.length === 0 ? (
          <span className="wpg-dim">no object like it</span>
        ) : (
          <select
            aria-label={`Game object for ${o.project}`}
            value={choice || o.game || options[0].game}
            onChange={(e) => onChoice(e.target.value)}
            disabled={readOnly}
          >
            {options.map((c) => (
              <option key={c.game} value={c.game}>
                {c.game}
                {c.name ? ` ${c.name}` : ""} ({pct(c.confidence)}%)
              </option>
            ))}
          </select>
        )}
        <div
          className={
            o.status === "ambiguous" || o.status === "none"
              ? "wpg-warn"
              : "wpg-dim"
          }
        >
          {STATUS[o.status] ?? o.status}
        </div>
      </td>
      <td>
        <meter
          aria-label={`Confidence of ${o.project}`}
          min={0}
          max={1}
          low={0.5}
          high={0.85}
          optimum={1}
          value={choice || o.game ? shownConf : 0}
        />
        <span> {options.length ? `${pct(shownConf)}%` : ""}</span>
      </td>
      <td>
        <details>
          <summary>
            {o.identical} same, {o.different} different, {o.absent} absent
          </summary>
          {(o.differAttrs?.length ?? 0) > 0 && (
            <p>Different: {(o.differAttrs ?? []).map(shown).join(", ")}</p>
          )}
          {(o.absentAttrs?.length ?? 0) > 0 && (
            <p>
              Not in the game: {(o.absentAttrs ?? []).map(shown).join(", ")}
            </p>
          )}
          {o.extra > 0 && (
            <p>
              Only in the game ({o.extra}):{" "}
              {(o.extraAttrs ?? []).map(shown).join(", ")}
            </p>
          )}
          {(o.sameAttrs?.length ?? 0) > 0 && (
            <p>Same: {(o.sameAttrs ?? []).map(shown).join(", ")}</p>
          )}
        </details>
      </td>
    </tr>
  );
}
