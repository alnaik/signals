// Make proof folder, Clone it and Open folder on a thread: one press at a time per thread.
import { failure } from "../core/trace.ts";
import { changed } from "../server/hub.ts";
import type { Handler, ServerFeature } from "../server/types.ts";
import { cloneAsked, makeFolder, openFolder } from "./folder.ts";

const busy = new Set<string>();

/** One press at a time per thread; a clone can take two minutes, past Bun.serve's idle cutoff. */
const press =
  (run: (id: string) => Promise<string>): Handler =>
  async (req, server) => {
    server.timeout(req, 0);
    const id: string = req.params.id;
    if (busy.has(id)) return Response.json({ toast: "Already working on the folder" }, { status: 409 });
    busy.add(id);
    try {
      const toast = await run(id);
      changed(id);
      return Response.json({ toast });
    } catch (err) {
      failure("proof", id, err);
      return Response.json({ toast: (err as Error).message }, { status: 400 });
    } finally {
      busy.delete(id);
    }
  };

export const feature: ServerFeature = {
  name: "proof",
  routes: {
    "/api/proof/:id": {
      POST: press((id) => makeFolder(id)),
    },
    "/api/proof/:id/clone": {
      POST: press((id) => cloneAsked(id)),
    },
    "/api/proof/:id/open": {
      POST: (req) => {
        try {
          return Response.json({ toast: openFolder(req.params.id) });
        } catch (err) {
          return Response.json({ toast: (err as Error).message }, { status: 400 });
        }
      },
    },
  },
};
