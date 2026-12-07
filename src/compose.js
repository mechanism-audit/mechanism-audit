// Coldread outreach copy. Observations come from the scanner, not invented claims.
export const BOOK_URL = "https://couragegarikai.pages.dev/works/proof-of-mechanism/";
const STORE = "https://coldread-store.pages.dev/";
const SIGN = "Coldread";
const STOP = `If you would rather not hear from Coldread again, reply "stop".`;
const clean = (s) => String(s || "").replace(/[\u2013\u2014]/g, ",");
export const unlink = (t) => String(t || "").replace(/https?:\/\/(?:www\.)?([^\/\s,;)"']+)(\/[^\s,;)"']*)?/gi, (_, host, path) => path && path !== "/" ? path.replace(/[.]$/, "") : host);
const subject = (lead, findings) => clean(`${lead.product}: ${findings[0].short}`).slice(0, 110);
const replySubject = (lead, findings) => `Re: ${subject(lead, findings).slice(0, 106)}`;

export function firstTouch(lead, findings) {
  const text = clean(["Hi,", "", `While looking at ${lead.domain}, I noticed ${unlink(findings[0].detail)}.`, "", "Coldread offers a written review of a product's public-facing experience. Would the details be useful? No reply is needed if not.", "", SIGN, "{{POSTAL}}", "", STOP].join("\n"));
  return { subject: subject(lead, findings), text };
}
export function followUp(lead, findings) {
  return { subject: replySubject(lead, findings), text: clean(["Hi again,", "", `Following up on the observation about ${lead.domain}: ${findings[0].detail}.`, "", `Details of the Coldread audit: ${STORE}`, "", "If this is not relevant, no reply is needed.", "", SIGN, "{{POSTAL}}", "", STOP].join("\n")) };
}
export function nudge(lead, findings) {
  return { subject: replySubject(lead, findings), text: clean([`Last note about ${lead.domain}. Coldread details are here: ${STORE}`, "", "I won't write again.", "", SIGN, "{{POSTAL}}", "", STOP].join("\n")) };
}
export function linkReply(lead, findings) {
  return { subject: replySubject(lead, findings), text: clean(["Thank you for writing back.", "", `The Coldread audit and current terms: ${STORE}`, "", "A person will follow up on your question.", "", SIGN, "{{POSTAL}}"].join("\n")) };
}
export function manualDraft(lead, findings) {
  const f = findings[0];
  const text = clean(["Hi,", "", `While looking at ${lead.domain}, I noticed ${f.detail}.`, "", `Coldread offers a written review of a product's public-facing experience. Details: ${STORE}`, "", "Would this be useful? No reply is needed if not.", "", SIGN].join("\n"));
  let linkedin = clean(`Hi, I noticed ${f.short} on ${lead.domain}. Would details of Coldread's product review be useful? No reply needed. Coldread`);
  if (linkedin.length > 300) linkedin = "Hi, would details of Coldread's product review be useful? No reply needed. Coldread";
  return { subject: subject(lead, findings), text, linkedin };
}
export const withPostal = (text, postal) => text.replace("{{POSTAL}}", String(postal || "").trim());
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
