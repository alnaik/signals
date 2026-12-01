// Set person by hand: a name you know, and a link if you have one, saved to the thread as a
// verified contact. Free: no lookup, no provider, no spend. A LinkedIn link is kept as a link to
// open, never fetched.
import { isLinkedIn } from "../apply/linkedin.ts";
import type { Channel } from "../core/derive.ts";
import { derive } from "../core/derive.ts";
import * as index from "../core/index-db.ts";
import { append, read } from "../core/log.ts";

export const MAX_NAME = 100;

export function setPerson(
  id: string,
  body: { name?: unknown; link?: unknown },
): { ok: true; toast: string } | { ok: false; status: number; toast: string } {
  const log = read(id);
  if (!log.length) return { ok: false, status: 404, toast: "No such thread" };
  const name = String(body.name ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) return { ok: false, status: 400, toast: "Give the person's name" };
  if (name.length > MAX_NAME)
    return { ok: false, status: 400, toast: `A name is ${MAX_NAME} characters at most` };
  const link = String(body.link ?? "").trim();
  let url: URL | null = null;
  if (link) {
    try {
      url = new URL(link);
    } catch {}
    if (!url || !/^https?:$/.test(url.protocol) || !url.hostname)
      return { ok: false, status: 400, toast: "A link starts with https://" };
  }
  const d = derive(log);
  const fold = (x: string) => x.toLowerCase();
  if (d.contacts.some((c) => fold(c.name) === fold(name)))
    return { ok: false, status: 409, toast: `${name} is already on this thread` };
  const channels: Channel[] = url
    ? [
        {
          channel: isLinkedIn(url.href) ? "linkedin" : "link",
          value: url.href,
          url: url.href,
          confidence: "verified",
          source: "you",
        },
      ]
    : [];
  append(id, { actor: "you", kind: "contact", data: { name, role: "", confidence: "verified", channels } });
  index.reindex(id);
  const company = d.company || id;
  return {
    ok: true,
    toast: d.contact
      ? `Saved ${name} to ${company}, beside ${d.contact.name}`
      : `Saved ${name} to ${company}`,
  };
}
