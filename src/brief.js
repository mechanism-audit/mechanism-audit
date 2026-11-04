// The day-7 attachment (owner 2026-11-04): a one-page brief made for this founder, from what we actually found.
// Only real findings and the public self-check; no invented numbers, no superlatives.
import { makePdf } from "./pdf.js";
import { CHECKS } from "./pages.js";
import { BOOK_URL } from "./compose.js";

const slug = (s) => String(s || "product").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "product";

export function briefPdf(lead, findings, env, postal = "") {
  const site = String(env.SITE_URL || "").replace(/\/$/, "");
  const day = new Date().toISOString().slice(0, 10);
  const found = (findings || []).slice(0, 5).map((f) => `${f.short}: ${f.detail}`);
  return {
    filename: `${slug(lead.product)}-mechanism-brief.pdf`,
    content: makePdf({
      title: `${lead.product}: a first-pass mechanism brief`,
      subtitle: `Made for the ${lead.product} team, ${day}. From a public look at ${lead.domain}; nothing was logged into or tested beyond what any visitor sees.`,
      accent: "#5b2d8e",
      sections: [
        { heading: "What I found", bullets: found.length ? found : ["(no public findings recorded)"] },
        { heading: "Why it matters", paras: [
          "A product built quickly often looks finished before it is. The screens exist; some of the machinery behind them does not yet. Visitors cannot tell the difference until they rely on it, and then they find out at the worst moment, usually with money or data on the line.",
          "Each item above is a place where what the site says and what a visitor can verify do not yet line up. None of it is a verdict on the product. It is a list of things worth checking before your next customer checks them for you.",
        ] },
        { heading: "Ten checks you can run yourself (fifteen minutes)", paras: ["Tick each one only when you have seen it work with your own eyes, not when you believe it does."],
          bullets: CHECKS.map(([q, d]) => `${q} ${d}`) },
        { heading: "If you want it done properly", paras: [
          `The Mechanism Audit traces every promise on your site and in your docs to the code that does or doesn't keep it, ranks the defects in the order they would hurt you, and gives a keep, repair or rebuild decision for each part, in writing, in five days. The first five clients pay $450 instead of $1,200: ${site}/mechanism-audit`,
          `The method is written up in the book Proof of Mechanism: ${BOOK_URL}`,
        ] },
      ],
      footer: `Courage Garikai, Jacaranda Labs${postal ? " - " + postal : ""}`,
    }),
  };
}
