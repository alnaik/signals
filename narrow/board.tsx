// Narrow, under Work's block on a thread: the 90-minute version of Work's proof, from the material
// read for it. A steer is optional (a format, one line of your own); "Narrow it differently" runs it
// again. What enters the version is checked in code (narrow/shape.ts).
import { useState } from "react";
import { safeHref } from "../board/format.ts";
import { press, usePressing } from "../board/presses.ts";
import type { BoardFeature, Ctx } from "../board/slots.ts";
import type { Detail } from "../core/derive.ts";
import { ProofFolder } from "../proof/card.tsx";
import {
  doneLines,
  FIELDS,
  type Field,
  FORMATS,
  type Format,
  LABEL,
  type Line,
  MAX_IDEA,
  narrowState,
  OUTSIDE_LEDGER,
  type Saved,
} from "./shape.ts";

function Link({ url, label }: { url: string; label?: string }) {
  const href = safeHref(url);
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {label ?? url} ↗
    </a>
  ) : (
    <span>{label ?? url}</span>
  );
}

/** One field: its words, then what it rests on (facts by number, saved pages, your evidence). */
function FieldLine({ field, line, d }: { field: Field; line: Line; d: Detail }) {
  const label = LABEL[field];
  const links = line.facts.flatMap((n) => {
    const url = d.facts.find((f) => f.n === n)?.source?.url;
    return url ? [{ n, url }] : [];
  });
  const lead = field === "make" || field === "first_step";
  return (
    <div className={`point${lead ? " lead" : ""}`}>
      <span className="muted">{label}</span>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {field === "done_when" ? (
          doneLines(line.text).map((t) => <span key={t}>{t}</span>)
        ) : (
          <span>{line.text}</span>
        )}
        {field === "first_step" && (links.length > 0 || line.sources.length > 0) && (
          <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>
            {links.map((l) => (
              <span key={l.url}>
                <Link url={l.url} label={`fact ${l.n}`} />{" "}
              </span>
            ))}
            {line.sources.map((s) => (
              <span key={s.file} title={`sources/${s.file} · ${s.label}`}>
                saved page{" "}
              </span>
            ))}
          </span>
        )}
        {line.evidence.length > 0 && (
          <span className="muted" style={{ fontSize: 12, fontWeight: 400 }}>
            your evidence: {line.evidence.map((e) => e.claim).join("; ")}
          </span>
        )}
      </span>
      <span className="num muted" style={{ fontSize: 12, fontWeight: 400 }}>
        {line.facts.length ? `fact ${line.facts.join(", ")}` : ""}
      </span>
    </div>
  );
}

/** What was read for the folder, and what couldn't be: one line, opened on a press. */
function Material({ saved }: { saved: Saved[] }) {
  const [open, setOpen] = useState(false);
  const kept = saved.filter((s) => s.file);
  const not = saved.filter((s) => !s.file);
  if (!saved.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 12 }}>
      <button
        type="button"
        className="small link muted"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{ alignSelf: "flex-start" }}
      >
        {kept.length} saved · {not.length} skipped {open ? "▾" : "▸"}
      </button>
      {open &&
        kept.map((s) => (
          <div key={s.url} className="muted" title={`sources/${s.file}`}>
            <Link url={s.url} label={s.label} /> · saved
            {s.note && <span className="held-text"> · {s.note}</span>}
          </div>
        ))}
      {open &&
        not.map((s) => (
          <div key={s.url} className="muted">
            <Link url={s.url} label={s.label} /> · {s.reason}
            {s.note && <span className="held-text"> · {s.note}</span>}
          </div>
        ))}
    </div>
  );
}

// The steer typed in a thread's block, so the footer's Narrow presses with it too.
const steers = new Map<string, { format: Format | null; idea: string }>();

/** Narrow (or Narrow it differently), as a press: with the steer typed in the thread's block. */
export async function pressNarrow(ctx: Ctx, id: string): Promise<boolean> {
  const ok = await press(`narrow:${id}`, async () => {
    const s = steers.get(id);
    try {
      const res = await ctx.post(`/api/narrow/${id}`, {
        ...(s?.format ? { format: s.format } : {}),
        idea: s?.idea ?? "",
      });
      const out = await res.json().catch(() => ({ toast: "Something went wrong" }));
      ctx.toast(out.toast);
      return res.ok;
    } catch {
      ctx.toast("Narrow lost its connection to the board; press again");
      return false;
    } finally {
      await ctx.refetch(id);
    }
  });
  return !!ok;
}

function Narrow({ d, ctx }: { d: Detail; ctx: Ctx }) {
  const busy = usePressing(`narrow:${d.id}`);
  const [format, setFormatHere] = useState<Format | null>(steers.get(d.id)?.format ?? null);
  const [idea, setIdeaHere] = useState(steers.get(d.id)?.idea ?? "");
  const [steering, setSteering] = useState(false);
  if (!d.research) return null;
  const { last, version } = narrowState(d.entries);
  const setFormat = (f: Format | null) => {
    setFormatHere(f);
    steers.set(d.id, { format: f, idea });
  };
  const setIdea = (i: string) => {
    setIdeaHere(i);
    steers.set(d.id, { format, idea: i });
  };
  const go = async () => {
    if (await pressNarrow(ctx, d.id)) setSteering(false);
  };
  const showSteer = !version || steering;
  return (
    <section className="d-sec">
      <span className="d-label">Proof · 90-minute version</span>
      {d.research.focusChanged && (
        <div className="held-text">Focus changed since this brief: press Work again.</div>
      )}
      {last && last.step !== "version" && <div className="held-text">{last.text}</div>}
      {version && (
        <>
          <div className="points">
            {version.opening && <div className="held-text">{version.opening}</div>}
            {FIELDS.slice(0, 2).map((f) =>
              version.version[f] ? <FieldLine key={f} field={f} line={version.version[f]!} d={d} /> : null,
            )}
            {version.version.seen_as && (
              <div className="point">
                <span className="muted">{LABEL.seen_as}</span>
                <span>{version.version.seen_as}</span>
                <span />
              </div>
            )}
            {FIELDS.slice(2).map((f) =>
              version.version[f] ? <FieldLine key={f} field={f} line={version.version[f]!} d={d} /> : null,
            )}
            {version.missing.map((x) => (
              <div key={x} className="held-text" style={{ fontSize: 12 }}>
                {x}
              </div>
            ))}
          </div>
          {(version.steer.format || version.steer.idea) && (
            <span className="muted" style={{ fontSize: 12 }}>
              Your steer:{" "}
              {[version.steer.format && FORMATS[version.steer.format], version.steer.idea]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </>
      )}
      {version && <ProofFolder d={d} ctx={ctx} />}
      {(last?.step === "version" || last?.step === "failed") && (
        <>
          <Material saved={last.saved} />
          <div className="muted" style={{ fontSize: 12 }}>
            {OUTSIDE_LEDGER}
          </div>
        </>
      )}
      {showSteer && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="segmented" role="group" aria-label="Format">
            <button type="button" aria-pressed={format === null} onClick={() => setFormat(null)}>
              Any
            </button>
            {(Object.keys(FORMATS) as Format[]).map((f) => (
              <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)}>
                {FORMATS[f]}
              </button>
            ))}
          </div>
          <input
            aria-label="My idea"
            value={idea}
            maxLength={MAX_IDEA}
            onChange={(e) => setIdea(e.target.value)}
            placeholder="My idea (optional, one line)"
            style={{ flex: 1, minWidth: 160 }}
          />
        </div>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        {showSteer ? (
          <button type="button" className="small primary" disabled={busy} onClick={go}>
            {busy ? "Narrowing…" : "Narrow"}
          </button>
        ) : (
          <button type="button" className="small" disabled={busy} onClick={() => setSteering(true)}>
            Narrow it differently
          </button>
        )}
        {busy && <span className="muted">reading the cited pages first</span>}
      </div>
    </section>
  );
}

const narrow: BoardFeature = {
  name: "narrow",
  order: 45, // under Work's block, above the message: the proof comes before the draft
  underWork: (d, ctx) => <Narrow key={d.id} d={d} ctx={ctx} />,
};

export default narrow;
