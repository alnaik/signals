// Make proof folder and Open folder on a thread: one press at a time per thread.
import { failure } from "../core/trace.ts";
import { changed } from "../server/hub.ts";
import type { ServerFeature } from "../server/types.ts";
import { makeFolder, openFolder } from "./folder.ts";

const busy = new Set<string>();

export const feature: ServerFeature = {
  name: "proof",
  routes: {
    "/api/proof/:id": {
      POST: (req) => {
        const id: string = req.params.id;
        if (busy.has(id)) return Response.json({ toast: "Already making the folder" }, { status: 409 });
        busy.add(id);
        try {
          const toast = makeFolder(id);
          changed(id);
          return Response.json({ toast });
        } catch (err) {
          failure("proof", id, err);
          return Response.json({ toast: (err as Error).message }, { status: 400 });
        } finally {
          busy.delete(id);
        }
      },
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
