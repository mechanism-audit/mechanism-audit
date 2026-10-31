// The words. Flower and bees (playbook/FLOWER-AND-BEES.md): five petals in order, one ask, an easy no.
// 1 Recognition (their launch, the specific thing we saw)  2 The cost  3 The after
// 4 The proof (the finding itself + the book)  5 The small door (founding price, or just a reply)
// Rules: every first touch names a real, checkable finding; no em dashes; postal address + unsubscribe on email.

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

/** Shared by email and the manual (contact form / LinkedIn) draft. */
function core(lead, f, env) {
  const offer = `${String(env.SITE_URL || "").replace(/\/$/, "")}/mechanism-audit`;
  return [
    `Congratulations on launching ${lead.product} ${launchWhere(lead)}. I had a look at ${lead.domain} and noticed something you may want to know: ${f.detail}.`,
    aiLine(lead),
    `I wrote a book on telling the two apart (Proof of Mechanism: ${BOOK_URL}) and I run 5-day written audits: every promise on your site traced to the code that does or doesn't keep it, a ranked list of defects, and a keep, repair or rebuild decision in writing. The first five clients pay $450 instead of $1,200: ${offer}`,
    "One question: would a written list of what works and what doesn't, before your next customer finds out, give you some peace of mind? If not, no reply is needed.",
  ];
}

export function firstTouch(lead, findings, env, unsubUrl) {
  const f = findings[0];
  const subject = dashFree(`${lead.product}: ${f.short}`).slice(0, 110);
  const text = dashFree([
    "Hi,", "",
    core(lead, f, env).join("\n\n"), "",
    SIGN, "{{POSTAL}}", "",
    `If you'd rather not hear from me again, this stops it: ${unsubUrl}`,
  ].join("\n"));
  return { subject, text };
}

/** Day ~5, same thread, brings something new: a second finding, or the free self-check. Then silence. */
export function followUp(lead, findings, env, unsubUrl) {
  const site = String(env.SITE_URL || "").replace(/\/$/, "");
  const second = findings[1];
  const fresh = second
    ? `While I was looking, I also noticed ${second.detail}. I didn't want to put two things in one email.`
    : `Since writing, I put together a free self-check founders can run on their own product in about fifteen minutes, no sign-up: ${site}/self-check. It's the first pass of the audit, so you can see for yourself whether the full version is worth it.`;
  const text = dashFree([
    "Hi again,", "",
    `A short follow-up on ${lead.product}. ${fresh}`, "",
    "If now isn't the right time, no reply is needed. This is my last note.", "",
    SIGN, "{{POSTAL}}", "",
    `Unsubscribe: ${unsubUrl}`,
  ].join("\n"));
  return { subject: `Re: ${dashFree(`${lead.product}: ${findings[0].short}`).slice(0, 106)}`, text };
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
