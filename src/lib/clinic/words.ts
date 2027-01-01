/**
 * The words of a message, in one small markup for both channels.
 *
 * The clinic writes `# heading`, `**bold**`, `- a list`, `[a button](https://...)`
 * and `![a picture](image:...)`; the same text becomes an email, a WhatsApp
 * chat and a preview. Everything else in it is text, whoever typed it.
 */

/** What a message can fill in for itself. */
export const BLANKS = ["client", "clinic", "phone", "employee", "services", "date", "time", "meeting", "place", "points", "link", "amount", "number", "code", "until", "recipient", "message"] as const;
export type Blank = (typeof BLANKS)[number];

/** The blanks as themselves, to read a default out of the catalogue with its blanks still in it. */
export const BLANK_SELF = Object.fromEntries(BLANKS.map((b) => [b, `{${b}}`])) as Record<Blank, string>;

/** A client typed their own name on a public page: it may not turn into a link or a heading. */
const plain = (value: string) => value.replace(/[[\]*#!]/gu, "").replaceAll("://", " ").trim();
const LINKS: readonly string[] = ["link", "meeting"];

/**
 * Fills the blanks. A line whose blank has nothing to put in it goes: "Join
 * here: {meeting}" on a visit with no video call is a line about nothing.
 */
export function fill(text: string, values: Partial<Record<Blank, string>>): string {
  return text
    .split("\n")
    .filter((line) => ![...line.matchAll(/\{(\w+)\}/gu)].some(([, key]) => values[key as Blank] === ""))
    .map((line) => line.replace(/\{(\w+)\}/gu, (all, key: Blank) => (values[key] == null ? all : LINKS.includes(key) ? values[key] : plain(values[key]))))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const FONT = "-apple-system,Segoe UI,Roboto,sans-serif";
const URL_IN = /\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)|(https:\/\/[^\s<]+)/gu;
const BUTTON = /^\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)$/u;
const IMAGE = /^!\[([^\]\n]*)\]\(image:([0-9a-f-]{36})\)$/u;

function inline(text: string, color: string): string {
  let out = "";
  let at = 0;
  for (const m of text.matchAll(URL_IN)) {
    out += escape(text.slice(at, m.index));
    const url = escape(m[2] ?? m[3]);
    out += `<a href="${url}" style="color:${color}">${escape(m[1] ?? m[3])}</a>`;
    at = m.index + m[0].length;
  }
  out += escape(text.slice(at));
  return out.replace(/\*\*([^*\n]+)\*\*/gu, "<strong>$1</strong>").replaceAll("\n", "<br>");
}

/** `image` gives the address of a picture, or null to leave it out. */
export function toHtml(text: string, look: { color: string; image?: (id: string) => string | null }): string {
  const p = (style: string, body: string, tag = "p") => `<${tag} style="margin:0 0 16px;font:400 15px/1.6 ${FONT};color:#231f33;${style}">${body}</${tag}>`;
  const block = (raw: string): string => {
    const b = raw.trim();
    const image = IMAGE.exec(b);
    if (image) {
      const src = look.image?.(image[2]);
      return src ? `<img src="${escape(src)}" alt="${escape(image[1])}" style="display:block;max-width:100%;height:auto;margin:0 0 16px;border-radius:8px">` : "";
    }
    const button = BUTTON.exec(b);
    if (button) return `<p style="margin:0 0 16px"><a href="${escape(button[2])}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:${look.color};color:#ffffff;font:600 15px/1.2 ${FONT};text-decoration:none">${escape(button[1])}</a></p>`;
    if (/^-{3,}$/u.test(b)) return '<hr style="margin:0 0 16px;border:0;border-top:1px solid #e3deee">';
    if (/^#{1,3} /u.test(b) && !b.includes("\n")) return p("font-size:20px;line-height:1.3;font-weight:600", inline(b.replace(/^#+ /u, ""), look.color), "h2");
    const lines = b.split("\n");
    if (lines.every((l) => /^[-•] /u.test(l))) return `<ul style="margin:0 0 16px;padding-left:22px;font:400 15px/1.6 ${FONT};color:#231f33">${lines.map((l) => `<li>${inline(l.slice(2), look.color)}</li>`).join("")}</ul>`;
    return p("", inline(b, look.color));
  };
  // A button, picture, heading or list stands alone even when written against its neighbours.
  const spaced = text.split("\n").map((l) => (BUTTON.test(l.trim()) || IMAGE.test(l.trim()) || /^#{1,3} /u.test(l) || /^-{3,}$/u.test(l.trim()) ? `\n${l.trim()}\n` : l)).join("\n")
    .replace(/^(?![-•] )(.+)\n(?=[-•] )/gmu, "$1\n\n").replace(/^([-•] .+)\n(?![-•] |\n)/gmu, "$1\n\n");
  return spaced.split(/\n{2,}/u).filter((b) => b.trim()).map(block).join("");
}

/** The same words where there is no HTML. WhatsApp's own bold is one star. */
export function toPlain(text: string, channel: "whatsapp" | "text" = "text"): string {
  const bold = channel === "whatsapp" ? "*$1*" : "$1";
  return text
    .split("\n")
    .filter((l) => !IMAGE.test(l.trim()))
    .map((l) => l.replace(/^#{1,3} (.+)$/u, bold).replace(/\*\*([^*\n]+)\*\*/gu, bold).replace(/\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)/gu, "$1: $2"))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/** The pictures a text shows. */
export const imagesIn = (text: string): string[] => [...text.matchAll(/!\[[^\]\n]*\]\(image:([0-9a-f-]{36})\)/gu)].map((m) => m[1]);
