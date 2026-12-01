// Narrow on a thread: one route, one press at a time per thread.
import { OverCap } from "../core/model.ts";
import { failure } from "../core/trace.ts";
import { changed } from "../server/hub.ts";
import type { ServerFeature } from "../server/types.ts";
import { press } from "./write.ts";

const busy = new Set<string>();

export const feature: ServerFeature = {
  name: "narrow",
  routes: {
    "/api/narrow/:id": {
      POST: async (req, server) => {
        // A press takes longer than Bun.serve's 10 s idle cutoff, which would reset the connection.
        server.timeout(req, 0);
        const id: string = req.params.id;
        if (busy.has(id)) return Response.json({ toast: "Already narrowing" }, { status: 409 });
        const b = await req.json().catch(() => ({}));
        busy.add(id);
        try {
          const toast = await press(id, { format: b?.format, idea: b?.idea });
          changed(id);
          return Response.json({ toast });
        } catch (err) {
          if (!(err instanceof OverCap)) failure("narrow", id, err);
          const toast =
            err instanceof OverCap
              ? "This month's spend cap is reached: nothing narrowed"
              : (err as Error).message;
          return Response.json({ toast }, { status: 400 });
        } finally {
          busy.delete(id);
        }
      },
    },
  },
};
