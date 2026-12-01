// Narrow, under Work's block on a thread: the 90-minute version of Work's proof, from the material
// read for it. A steer is optional (a format, one line of your own); "Narrow it differently" runs it
// again. What enters the version is checked in code (narrow/shape.ts).
import { useState } from "react";
import { safeHref } from "../board/format.ts";
import type { BoardFeature, Ctx } from "../board/slots.ts";
import type { Detail } from "../core/derive.ts";
import { ProofFolder } from "../proof/card.tsx";
import {
  FIELDS,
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

/** One field: its words, then what it rests on (facts by number, saved files, your evidence). */
function Field({ label, line, d }: { label: string; line: Line; d: Detail }) {
  const links = line.facts.flatMap((n) => {
    const url = d.facts.find((f) => f.n === n)?.source?.url;
    return url ? [{ n, url }] : [];
  });
  return (
    <div className="point">
      <span className="muted">{label}</span>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span>{line.text}</span>
        {label === LABEL.first_step && (links.length > 0 || line.sources.length > 0) && (
          <span className="muted" style={{ fontSize: 12 }}>
            {links.map((l) => (
              <span key={l.url}>
                <Link url={l.url} label={`fact ${l.n}`} />{" "}
              </span>
            ))}
            {line.sources.map((s) => (
              <span key={s.file} className="mono">
                {s.file}{" "}
              </span>
            ))}
          </span>
        )}
        {line.evidence.length > 0 && (
          <span className="muted" style={{ fontSize: 12 }}>
            your evidence: {line.evidence.map((e) => e.claim).join("; ")}
          </span>
        )}
      </span>
      <span className="num muted" style={{ fontSize: 12 }}>
        {line.facts.length ? `fact ${line.facts.join(", ")}` : ""}
      </span>
    </div>
  );
}

/** What was read for the folder, and what couldn't be. */
function Material({ saved }: { saved: Saved[] }) {
  const kept = saved.filter((s) => s.file);
  const not = saved.filter((s) => !s.file);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 12 }}>
      {kept.length > 0 && (
        <details>
          <summary className="muted">
            Saved for the folder: {kept.length} page{kept.length > 1 ? "s" : ""}
          </summary>
          {kept.map((s) => (
            <div key={s.url} className="muted">
              <Link url={s.url} label={s.label} /> · <span className="mono">{s.file}</span>
              {s.note && <span className="held-text"> · {s.note}</span>}
            </div>
          ))}
        </details>
      )}
      {not.length > 0 && <span className="muted">Not saved:</span>}
      {not.map((s) => (
        <div key={s.url} className="muted">
          <Link url={s.url} label={s.label} /> · {s.reason}
          {s.note && <span className="held-text"> · {s.note}</span>}
        </div>
      ))}
    </div>
  );
}

function Narrow({ d, ctx }: { d: Detail; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<Format | null>(null);
  const [idea, setIdea] = useState("");
  const [steering, setSteering] = useState(false);
  if (!d.research) return null;
  const { last, version } = narrowState(d.entries);
  const go = async () => {
    setBusy(true);
    try {
      const res = await ctx.post(`/api/narrow/${d.id}`, { ...(format ? { format } : {}), idea });
      const out = await res.json().catch(() => ({ toast: "Something went wrong" }));
      ctx.toast(out.toast);
      if (res.ok) setSteering(false);
    } catch {
      ctx.toast("Narrow lost its connection to the board; press again");
    } finally {
      setBusy(false);
    }
    await ctx.refetch(d.id);
  };
  const showSteer = !version || steering;
  return (
    <section className="d-sec">
      <span className="d-label">Proof · 90-minute version</span>
      {last && last.step !== "version" && <div className="held-text">{last.text}</div>}
      {version && (
        <>
          <div className="points">
            {version.opening && <div className="held-text">{version.opening}</div>}
            {FIELDS.slice(0, 2).map((f) =>
              version.version[f] ? <Field key={f} label={LABEL[f]} line={version.version[f]!} d={d} /> : null,
            )}
            {version.version.seen_as && (
              <div className="point">
                <span className="muted">{LABEL.seen_as}</span>
                <span>{version.version.seen_as}</span>
                <span />
              </div>
            )}
            {FIELDS.slice(2).map((f) =>
              version.version[f] ? <Field key={f} label={LABEL[f]} line={version.version[f]!} d={d} /> : null,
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
