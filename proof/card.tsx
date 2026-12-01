// The proof folder in Narrow's block: Make proof folder under a version built from the current
// brief; once made, "Proof started" with its path, Open folder and the command to copy.
import { useState } from "react";
import type { Ctx } from "../board/slots.ts";
import { Copy } from "../board/ui.tsx";
import type { Detail } from "../core/derive.ts";
import {
  BRIEF_CHANGED,
  currentVersion,
  type FolderData,
  folderOf,
  MIN_CLAUDE,
  SEATBELT,
  startCommand,
} from "./shape.ts";

/** Make proof folder, as a press: the toast says what came of it. */
export async function makeProofFolder(ctx: Ctx, id: string): Promise<void> {
  try {
    const res = await ctx.post(`/api/proof/${id}`, {});
    const out = await res.json().catch(() => ({ toast: "Something went wrong" }));
    ctx.toast(out.toast);
  } catch {
    ctx.toast("Making the folder lost its connection to the board; press again");
  }
  await ctx.refetch(id);
}

function Started({ d, ctx, f }: { d: Detail; ctx: Ctx; f: FolderData }) {
  const cmd = startCommand(f);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        <span>
          <span className="muted">Proof started · </span>
          <span className="mono" style={{ fontSize: 12 }}>
            {f.path}
          </span>
        </span>
        <button
          type="button"
          className="small"
          onClick={async () => {
            const res = await ctx.post(`/api/proof/${d.id}/open`, {});
            const out = await res.json().catch(() => ({ toast: "Something went wrong" }));
            ctx.toast(out.toast);
          }}
        >
          Open folder
        </button>
      </div>
      {f.claude_ok === false && (
        <span className="held-text" style={{ fontSize: 12 }}>
          Claude Code {f.claude} is older than {MIN_CLAUDE}, which the folder's lockdown needs: update it
          first (the command below does).
        </span>
      )}
      {f.claude_ok === null && (
        <span className="held-text" style={{ fontSize: 12 }}>
          {f.claude
            ? `Claude Code's version couldn't be read (${f.claude}): it needs ${MIN_CLAUDE} or later.`
            : `Claude Code wasn't found on this Mac: install it (${MIN_CLAUDE} or later), then run the command below.`}
        </span>
      )}
      {f.git && (
        <span className="held-text" style={{ fontSize: 12 }}>
          git init failed ({f.git}): run git init in the folder yourself.
        </span>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <code className="mono" style={{ fontSize: 12, flex: 1, overflowWrap: "anywhere" }}>
          {cmd}
        </code>
        <Copy text={cmd} onCopied={() => ctx.toast("Copied")} />
      </div>
      <span className="muted" style={{ fontSize: 12 }}>
        {SEATBELT}
      </span>
    </div>
  );
}

/** Under Narrow's version: the folder's press, or the folder made for it. */
export function ProofFolder({ d, ctx }: { d: Detail; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const cur = currentVersion(d.entries, d.research?.id);
  if (!cur) return null;
  const f = folderOf(d.entries, cur.entry.id);
  const go = async () => {
    setBusy(true);
    await makeProofFolder(ctx, d.id);
    setBusy(false);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {f && <Started d={d} ctx={ctx} f={f} />}
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        {!f ? (
          <button type="button" className="small primary" disabled={busy || !cur.matches} onClick={go}>
            {busy ? "Making…" : "Make proof folder"}
          </button>
        ) : (
          <button type="button" className="small link" disabled={busy} onClick={go}>
            Make it again
          </button>
        )}
        {!cur.matches && <span className="held-text">{BRIEF_CHANGED}</span>}
      </div>
    </div>
  );
}
