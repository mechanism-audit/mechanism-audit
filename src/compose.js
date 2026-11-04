// The words. Flower and bees (playbook/FLOWER-AND-BEES.md): five petals in order, one ask, an easy no.
// 1 Recognition (their launch, the specific thing we saw)  2 The cost  3 The after
// 4 The proof (the finding itself + the book)  5 The small door (founding price, or just a reply)
// Rules: every first touch names a real, checkable finding; no em dashes; postal address + "reply stop" on email.
// Outreach v2 (owner 2026-11-04): the first touch carries NO links; the links go out when they reply, or on day 7.

export const BOOK_URL = "https://couragegarikai.pages.dev/works/proof-of-mechanism/";
const SIGN = "Courage Garikai\nJacaranda Labs";

const dashFree = (s) => String(s).replace(/\u2014/g, ",").replace(/\u2013/g, "-");
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const launchWhere = (lead) => (lead.source === "ph" ? "on Product Hunt" : "on Hacker News");

function aiLine(lead) {
  // Only repeat back what the founder actually said (ai_level "strong"); a mere mention gets the neutral line.
  if (lead.ai_level === "strong") {
    const how = lead.ai_tool ? `with ${lead.ai_tool}` : lead.ai_phrase && /vibe/i.test(lead.ai_phrase) ? "by vibe coding" : "with help from AI";
    return `You mentioned building it ${how}. Products built that way often look complete before they are: the screens exist, but parts of the machinery behind them don't, and the founder is usually the last to find out. That is a lonely place to be with customers arriving.`;
  }
  return "When a product moves fast, the gap between what the site promises and what the machinery behind it actually does grows quietly, and the founder is usually the last to find out. That is a lonely place to be with customers arriving.";
}

/** T1 carries no links: "https://site.dev/docs" becomes "/docs" (or the bare host for a home page). */
export const unlink = (t) => String(t || "").replace(/https?:\/\/(?:www\.)?([^\/\s,;)"']+)(\/[^\s,;)"']*)?/gi, (_, host, path) => (path && path !== "/" ? path.replace(/[.]$/, "") : host));
const offerUrl = (env) => `${String(env.SITE_URL || "").replace(/\/$/, "")}/mechanism-audit`;

/** Shared by email and the manual (contact form / LinkedIn) draft. links=false: the email first touch (no URLs). */
function core(lead, f, env, links = true) {
  return [
    `Congratulations on launching ${lead.product} ${launchWhere(lead)}. I had a look at ${lead.domain} and noticed something you may want to know: ${links ? f.detail : unlink(f.detail)}.`,
    aiLine(lead),
    links
      ? `I wrote a book on telling the two apart (Proof of Mechanism: ${BOOK_URL}) and I run 5-day written audits: every promise on your site traced to the code that does or doesn't keep it, a ranked list of defects, and a keep, repair or rebuild decision in writing. The first five clients pay $450 instead of $1,200: ${offerUrl(env)}`
      : "I wrote a book on telling the two apart (Proof of Mechanism) and I run 5-day written audits: every promise on your site traced to the code that does or doesn't keep it, a ranked list of defects, and a keep, repair or rebuild decision in writing. The first five clients pay $450 instead of $1,200.",
    links
      ? "One question: would a written list of what works and what doesn't, before your next customer finds out, give you some peace of mind? If not, no reply is needed."
      : "One question: would a written list of what works and what doesn't, before your next customer finds out, give you some peace of mind? If so, reply and I'll send the details and the book. If not, no reply is needed.",
  ];
}
const STOP = `If you'd rather not hear from me again, just reply "stop".`;
const subj = (lead, findings) => dashFree(`${lead.product}: ${findings[0].short}`).slice(0, 110);
const reSubj = (lead, findings) => `Re: ${dashFree(`${lead.product}: ${findings[0].short}`).slice(0, 106)}`;

/** T1: plain text, no links, no attachments. */
export function firstTouch(lead, findings, env) {
  const f = findings[0];
  const text = dashFree([
    "Hi,", "",
    core(lead, f, env, false).join("\n\n"), "",
    SIGN, "{{POSTAL}}", "",
    STOP,
  ].join("\n"));
  return { subject: subj(lead, findings), text };
}

/** T2, day 7 with no reply, same thread: a gift first (the attached brief), then the links. */
export function followUp(lead, findings, env) {
  const site = String(env.SITE_URL || "").replace(/\/$/, "");
  const second = findings[1];
  const fresh = second
    ? `It also covers something I left out of my first note so it wouldn't be two things at once: ${second.detail}.`
    : `The ten checks in it are the same ones on the free self-check page, ${site}/self-check, if you'd rather tick them on screen.`;
  const text = dashFree([
    "Hi again,", "",
    `I didn't want my last note to be all question and no help, so I made something for ${lead.product}: the attached one-page brief. It lists what I found on ${lead.domain}, why each item matters once paying customers arrive, and ten checks you can run yourself in fifteen minutes. You don't need me for any of it.`, "",
    fresh, "",
    `If the brief raises more questions than it answers, that is exactly what the audit is for: every promise on your site traced to the code that keeps it, in writing, in five days. The first five clients pay $450 instead of $1,200: ${offerUrl(env)}`,
    `The book behind the method, Proof of Mechanism: ${BOOK_URL}`, "",
    "Either way, I hope it saves you a bad morning.", "",
    SIGN, "{{POSTAL}}", "",
    STOP,
  ].join("\n"));
  return { subject: reSubj(lead, findings), text, brief: true };
}

/** T3, day 14 with no reply: one last short nudge, then silence. */
export function nudge(lead, findings, env) {
  const text = dashFree([
    `Last note from me, and thank you for reading. If ${findings[0].short} on ${lead.domain} ever becomes a priority, the audit details stay here: ${offerUrl(env)}`, "",
    "I won't write again.", "",
    SIGN, "{{POSTAL}}",
  ].join("\n"));
  return { subject: reSubj(lead, findings), text };
}

/** Answer to a real reply to T1: the links, once, in the same thread. */
export function linkReply(lead, findings, env) {
  const site = String(env.SITE_URL || "").replace(/\/$/, "");
  const text = dashFree([
    "Thank you for writing back. Here is everything:", "",
    `The audit, how it works and the founding price ($450 for the first five): ${offerUrl(env)}`,
    `The book, Proof of Mechanism: ${BOOK_URL}`,
    `A free fifteen-minute self-check you can run first: ${site}/self-check`, "",
    "Happy to answer anything here.", "",
    SIGN,
  ].join("\n"));
  return { subject: reSubj(lead, findings), text };
}

/** For leads with no published email: a ready-to-paste note for a contact form or LinkedIn. You send it. */
export function manualDraft(lead, findings, env) {
  const f = findings[0];
  const c = core(lead, f, env);
  const long = dashFree(["Hi,", "", c.join("\n\n"), "", "Courage Garikai, Jacaranda Labs"].join("\n"));
  // LinkedIn connection notes allow 300 characters: drop whole sentences, never cut one in half.
  const parts = [
    `Hi, congratulations on launching ${lead.product}.`,
    `I noticed ${f.short} on ${lead.domain}.`,
    "I wrote Proof of Mechanism and run 5-day written audits for products built fast; the first five pay $450.",
    "Would a written list of what works and what doesn't be useful? If not, no reply needed.",
    "Courage",
  ];
  const fits = (xs) => dashFree(xs.join(" ")).length <= 300;
  let pick = parts;
  if (!fits(pick)) pick = [parts[0], parts[1], "I run 5-day written audits for products built fast; the first five pay $450.", "Useful? If not, no reply needed.", "Courage"];
  if (!fits(pick)) pick = [parts[0], `I noticed something on ${lead.domain} you may want to know about.`, "I run 5-day written audits; the first five pay $450.", "Useful? If not, no reply needed.", "Courage"];
  const short = dashFree(pick.join(" ")).slice(0, 300);
  return { subject: dashFree(`${lead.product}: ${f.short}`), text: long, linkedin: short };
}

export const withPostal = (text, postal) => text.replace("{{POSTAL}}", String(postal || "").trim());
export { cap };
