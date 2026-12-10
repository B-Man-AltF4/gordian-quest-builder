// Word filter shared with the database (web/supabase/schema.sql -> public.text_is_clean). Keep both lists in sync.
// The database enforces it; this copy only gives a friendly message before anything is sent.
const BLOCKED = /\b(fuck\w*|shit\w*|cunt\w*|nigg\w*|fag|fags|faggot\w*|retard\w*|whore\w*|slut\w*|bitch\w*|rape|rapes|raped|rapist\w*|kys|porn\w*|cock|cocks|dick|dicks|pussy|nazi\w*)\b/i;
const LINK = /(https?:\/\/|www\.)/i;

export const isClean = text => !BLOCKED.test(String(text || ""));
export const hasLink = text => LINK.test(String(text || ""));
/** Throws a readable error if the text would be refused. */
export function assertClean(text, { links = true, what = "text" } = {}) {
  if (!isClean(text)) throw new Error(`please remove offensive words from the ${what}`);
  if (!links && hasLink(text)) throw new Error(`links are not allowed in ${what === "comment" || what === "text" ? "comments" : what}`);
}
