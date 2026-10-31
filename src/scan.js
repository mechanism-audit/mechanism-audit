// Passive, polite look at a launched product's public website. A visitor could see everything we check:
// we read robots.txt and obey it, send an honest User-Agent, fetch at most ~16 URLs per site, never submit
// forms, never log in, never probe for vulnerabilities.
// Output: findings (ranked, worded with honest hedges) + a contact (published email, or a contact page).
// No finding = no message. That is the rule that keeps every first touch specific and true.
import { UA, emailsFromText } from "./hunt.js";

const MAX_HTML = 400_000;

// ---------------------------------------------------------------- robots.txt
export function robotsAllows(robotsTxt, path, agent = "jacarandalabsbot") {
  if (!robotsTxt) return true;
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(robotsTxt).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase();
    const v = m[2].trim();
    if (k === "user-agent") {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (k === "allow" || k === "disallow")) cur.rules.push({ allow: k === "allow", path: v });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const pick = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  let best = null;
  for (const g of pick) for (const r of g.rules) {
    if (!r.path) continue; // "Disallow:" (empty) allows everything
    const re = new RegExp(`^${r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$")}`);
    if (re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

// ---------------------------------------------------------------- html parsing (regex, bounded input)
const decode = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")); return m ? decode(m[2] ?? m[3] ?? m[4] ?? "") : null; };

export function parsePage(htmlText, baseUrl) {
  const h = String(htmlText || "").slice(0, MAX_HTML);
  const title = decode(((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim());
  const body = h.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  const visible = decode(body.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  const links = [];
  for (const m of h.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[1], "href");
    if (href == null) continue;
    const label = decode(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 80) || attr(m[1], "aria-label") || "";
    let abs = null;
    try { abs = new URL(href, baseUrl).href; } catch { /* malformed */ }
    links.push({ href, abs, label, hasHandler: /\son\w+\s*=/i.test(m[1]) });
  }
  const mailtos = [...new Set(links.filter((l) => /^mailto:/i.test(l.href)).map((l) => decodeURIComponent(l.href.slice(7).split("?")[0]).trim().toLowerCase()).filter(Boolean))];
  const forms = (h.match(/<form\b/gi) || []).length;
  const emailInputs = /<input[^>]+type\s*=\s*["']?email/i.test(h) || /<input[^>]+name\s*=\s*["']?e-?mail/i.test(h);
  const scripts = (h.match(/<script\b/gi) || []).length;
  const meta = (key) => { for (const m of h.matchAll(/<meta\b[^>]*>/gi)) { const k = (attr(m[0], "property") || attr(m[0], "name") || "").toLowerCase(); if (k === key) return attr(m[0], "content") || ""; } return null; };
  const abs = (u) => { try { return new URL(u, baseUrl).href; } catch { return null; } };
  const images = [...new Set([...h.matchAll(/<img\b[^>]*>/gi)].map((m) => attr(m[0], "src")).filter((u) => u && !/^data:/i.test(u)).map(abs).filter(Boolean))];
  const og = { image: meta("og:image") ? abs(meta("og:image")) : null, description: meta("og:description") || meta("description") || "" };
  return { images, og, title, visible, links, mailtos, forms, emailInputs, scripts, rootShell: /<div[^>]+id\s*=\s*["'](root|app|__next|svelte)["'][^>]*>\s*<\/div>/i.test(h) };
}

// ---------------------------------------------------------------- checks
const DEFAULT_TITLE = /^(vite \+ react(?: \+ ts)?|vite \+ vue(?: \+ ts)?|vite app|react app|create next app|next\.js app|lovable(?: app| generated project)?|my (?:v0 |lovable )?app|bolt(?:\.new)? app|sveltekit app|nuxt app|replit app|untitled|document|index|home)$/i;
const COMPLIANCE = /\b(SOC ?2(?: type (?:I|II|1|2))?|HIPAA[- ]compliant|HIPAA|GDPR[- ]compliant|ISO ?27001|end[- ]to[- ]end encrypt\w*|E2EE|bank[- ](?:level|grade) (?:security|encryption)|military[- ]grade encryption|zero[- ]knowledge encryption)\b/i;
const TRUST_LINK = /\/(security|trust|privacy|compliance|legal|dpa|gdpr|soc-?2)\b|trust\.|security\./i;
const PLACEHOLDER = /\b(lorem ipsum|dolor sit amet|your company name|company name here|insert (?:text|logo|image) here|john@example\.com|jane@example\.com|you@example\.com|test@test\.com)\b|\{\{\s*[\w.]+\s*\}\}|\bTODO:|\bTBD\b(?= \w)/i;
const TEMPLATE_PEOPLE = /\b(john doe|jane doe|jane smith|john smith|techcorp|startupxyz|innovateco|company xyz|xyz corp|abc corp|example corp)\b/i;
const LEGAL_BRACKETS = /\[(?:your )?(?:company(?: name)?|business name|date|email(?: address)?|address|website(?: url)?|jurisdiction|state|country|contact (?:email|information))\]|\{(?:company|company_name|date|email)\}/i;
const CTA = /\b(sign ?up|get started|start (?:free|now|trial|building)|try (?:it|free|now)|buy|subscribe|book a (?:demo|call)|join (?:the )?waitlist|request (?:access|a demo)|download|upgrade|pricing|get access)\b/i;
const PRIORITY_PATH = /pricing|plans|signup|sign-up|register|start|demo|docs|features|privacy|terms|about|contact|security|blog|login|faq/i;
const SKIP_PATH = /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|json|xml|pdf|zip|mp4|webm|woff2?|ttf)(\?|$)|\/(cdn-cgi|_next|static|assets)\/|logout|signout|sign-out|unsubscribe/i;

export function internalLinks(page, origin, max = 8) {
  const host = new URL(origin).hostname.replace(/^www\./, "");
  const base = (x) => x.split(".").slice(-2).join(".");
  const hosted = /\.(vercel\.app|netlify\.app|pages\.dev|workers\.dev|lovable\.app|replit\.app|onrender\.com|fly\.dev|herokuapp\.com|github\.io|web\.app|firebaseapp\.com|up\.railway\.app)$/i.test(host);
  const seen = new Set();
  const out = [];
  for (const l of page.links) {
    if (!l.abs || !/^https?:/.test(l.abs)) continue;
    const u = new URL(l.abs);
    const h2 = u.hostname.replace(/^www\./, "");
    if (h2 !== host && (hosted || base(h2) !== base(host))) continue;
    u.hash = "";
    const key = (h2 !== host ? h2 : "") + (u.pathname.replace(/\/$/, "") || "/");
    if ((key === "/" && h2 === host) || seen.has(key) || SKIP_PATH.test(u.pathname)) continue;
    seen.add(key);
    out.push({ url: u.href, path: u.pathname, label: l.label, score: PRIORITY_PATH.test(u.pathname) ? 1 : 0 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, max);
}

/** Pure checks on the home page. Network checks (broken links, trust pages) are added by scanSite(). */
export function pageFindings(page, { url }) {
  const f = [];
  const t = page.title.trim();
  if (DEFAULT_TITLE.test(t) || (!t && page.scripts > 0)) {
    f.push({ code: "default_title", sev: 1, short: `browser tab says "${t || "(no title)"}"`, detail: `the page title is still "${t || "(empty)"}", so browser tabs, bookmarks and every link preview on Slack, X or iMessage show that instead of your product's name`, evidence: url });
  }
  const ph = page.visible.match(PLACEHOLDER);
  if (ph) f.push({ code: "placeholder", sev: 2, short: `placeholder text ("${ph[0]}") on the home page`, detail: `the home page still shows template text ("${ph[0].slice(0, 40)}"), which a careful visitor reads as "not finished yet"`, evidence: url });
  const tp = page.visible.match(TEMPLATE_PEOPLE);
  if (tp && !ph) f.push({ code: "template_people", sev: 1, short: `"${tp[0]}" on the home page`, detail: `the home page mentions "${tp[0]}", which reads like a template placeholder (the kind AI site builders fill testimonials and logos with). If it is one, a sharp visitor will notice before you do`, evidence: url });
  const dead = page.links.filter((l) => /^(#|javascript:void\(0\);?|javascript:;?)$/i.test(l.href.trim()) && !l.hasHandler && CTA.test(l.label));
  if (dead.length && page.scripts === 0) {
    f.push({ code: "dead_cta", sev: 2, short: `"${dead[0].label}" button points nowhere`, detail: `the "${dead[0].label}" link on the home page points to "${dead[0].href}" and the page loads no JavaScript, so clicking it seems to do nothing`, evidence: url });
  }
  if (page.visible.length < 200 && page.scripts > 0 && page.rootShell) {
    f.push({ code: "empty_shell", sev: 1, short: "search engines see an empty page", detail: "the home page HTML is an empty app shell (the words only appear after JavaScript runs), so search engines and link previews see almost nothing about what the product does", evidence: url });
  }
  if (!page.og.image && !page.og.description && page.title) {
    f.push({ code: "no_preview", sev: 1, short: "no link preview when people share it", detail: "the home page has no preview image or description tags, so when someone shares the link on Slack, LinkedIn or X it shows up as a bare URL instead of a card", evidence: url });
  }
  return f;
}

export function ownDomain(email, host) {
  const d = String(email).split("@")[1] || "";
  const base = (x) => x.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
  return d && base(d) === base(host);
}
const BAD_EMAIL = /^(no-?reply|do-?not-?reply|noreply|mailer-daemon|postmaster|abuse|bounce|example|test|user|you|name|email|your)@|@(example\.(com|org|net)|sentry\.|wixpress\.com|domain\.com|email\.com|yourdomain|company\.com|acme\.)|\.(png|jpg|svg|webp)$/i;
const PERSONAL = /@(gmail|googlemail|outlook|hotmail|live|icloud|me|proton|protonmail|pm|hey|fastmail|yahoo)\.(com|me|ch|net)$/i;
/** Best address to write to, or "". Rank: hello/hi/founder/name > contact/team > support/sales > legal/privacy. */
export function pickEmail(cands, host) {
  const ok = [...new Set(cands.map((c) => c.email.toLowerCase()))].filter((e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e) && !BAD_EMAIL.test(e))
    .filter((e) => { const c = cands.find((x) => x.email.toLowerCase() === e); return ownDomain(e, host) || c.how === "hn" || (c.how === "mailto" && PERSONAL.test(e)); });
  const rank = (e) => { const u = e.split("@")[0]; return /^(hello|hi|hey|founders?|team|me|courage)$/.test(u) ? 0 : /^(contact|info|mail|general|inbox)$/.test(u) ? 2 : /^(support|help|sales|business|partners?|press)$/.test(u) ? 3 : /^(legal|privacy|security|dpo|gdpr|compliance|billing)$/.test(u) ? 4 : 1; };
  return ok.sort((a, b) => rank(a) - rank(b))[0] || "";
}

async function getText(fetcher, url, budget, { method = "GET" } = {}) {
  if (budget.left <= 0) return { status: 0, text: "", url };
  budget.left--;
  try {
    const r = await fetcher(url, { method, redirect: "follow", headers: { "User-Agent": UA, Accept: method === "HEAD" ? "*/*" : "text/html,text/plain;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
    if (method === "HEAD") return { status: r.status, text: "", url: r.url || url };
    const ct = r.headers.get("content-type") || "";
    const text = /text|html|xml/i.test(ct) || !ct ? (await r.text()).slice(0, MAX_HTML) : "";
    return { status: r.status, text, url: r.url || url };
  } catch (e) { return { status: 0, text: "", url, error: String(e && e.message || e).slice(0, 120) }; }
}

/** Status a visitor would actually get: HEAD first (cheap); anything not OK is confirmed with a real GET,
 *  because many servers answer HEAD with 404/405 while serving the page fine. */
async function statusOf(fetcher, url, budget) {
  const h = await getText(fetcher, url, budget, { method: "HEAD" });
  if (h.status >= 200 && h.status < 400) return h.status;
  const g = await getText(fetcher, url, budget);
  return g.status;
}

/**
 * Full scan of one site. Returns { ok, blocked?, findings[], email, emailHow, contactUrl, commercial, error? }.
 * budget: max fetches (Workers free plan allows 50 subrequests per invocation; we use <= 18 per site).
 */
export async function scanSite(lead, { fetcher = fetch, budget = { left: 18 }, hnEmails = null } = {}) {
  const origin = new URL(lead.url).origin;
  const robots = await getText(fetcher, `${origin}/robots.txt`, budget);
  const robotsTxt = robots.status === 200 && !/<html/i.test(robots.text) ? robots.text : "";
  const allowed = (p) => robotsAllows(robotsTxt, p);
  const homePath = new URL(lead.url).pathname || "/";
  if (!allowed(homePath)) return { ok: false, blocked: true, findings: [], email: "", contactUrl: "" };
  const home = await getText(fetcher, lead.url, budget);
  if (home.status === 0 || home.status >= 400) return { ok: false, findings: [], email: "", contactUrl: "", error: `home ${home.status || home.error}` };
  const finalOrigin = new URL(home.url).origin;
  const page = parsePage(home.text, home.url);
  const findings = pageFindings(page, { url: home.url });

  // broken internal links (only paths robots.txt allows)
  const links = internalLinks(page, finalOrigin, 6).filter((l) => allowed(l.path));
  const broken = [];
  for (const l of links) {
    const st = await statusOf(fetcher, l.url, budget);
    if ([404, 410, 500, 502].includes(st)) broken.push({ ...l, status: st });
  }
  if (broken.length) {
    const b = broken[0];
    const more = broken.length > 1 ? ` (and ${broken.length - 1} other link${broken.length > 2 ? "s" : ""} on the home page)` : "";
    findings.push({ code: "broken_links", sev: 3, short: `${broken.length === 1 ? "a link" : `${broken.length} links`} on the home page return${broken.length === 1 ? "s" : ""} ${b.status}`, detail: `the "${b.label || b.path}" link on your home page goes to ${b.url}, which returns ${b.status === 404 ? "a 404 (page not found)" : `an error (${b.status})`}${more}`, evidence: b.url, extra: broken.map((x) => `${x.url} -> ${x.status}`) });
  }

  // broken images (the share-preview image first: it is what every shared link shows)
  const imgs = [...new Set([page.og.image, ...page.images].filter(Boolean))].slice(0, 2);
  for (const u of imgs) {
    const st = await statusOf(fetcher, u, budget);
    if (st === 404 || st === 410) {
      const isOg = u === page.og.image;
      findings.push({ code: "broken_image", sev: isOg ? 2 : 2, short: isOg ? "the link-preview image is missing (404)" : "an image on the home page is missing (404)", detail: isOg ? `the preview image your page asks Slack, LinkedIn and X to show (${u}) returns a 404, so shared links appear without it` : `an image on your home page (${u}) returns a 404, so visitors see a broken image`, evidence: u });
      break;
    }
  }

  // a compliance or security claim with no page behind it
  const claim = page.visible.match(COMPLIANCE);
  const hasTrust = page.links.some((l) => l.abs && TRUST_LINK.test(new URL(l.abs).pathname + " " + new URL(l.abs).hostname));
  if (claim && !hasTrust) {
    let found = false;
    for (const p of ["/security", "/trust"]) {
      if (!allowed(p)) continue;
      const st = await statusOf(fetcher, finalOrigin + p, budget);
      if (st === 0 || (st >= 200 && st < 400)) { found = true; break; }
    }
    if (!found) findings.push({ code: "unbacked_claim", sev: 3, short: `"${claim[0]}" with no security or privacy page`, detail: `the home page says "${claim[0]}", but I couldn't find a security, trust or privacy page that backs it up. Buyers who need that claim usually look for one before they sign up`, evidence: home.url });
  }
  // collects emails, no privacy policy link
  if (page.emailInputs && !page.links.some((l) => /privacy/i.test(`${l.abs || ""} ${l.label}`))) {
    findings.push({ code: "no_privacy", sev: 2, short: "an email sign-up with no privacy policy link", detail: "the home page asks for an email address but doesn't link a privacy policy, which is the first thing careful visitors (and EU law) look for before typing it in", evidence: home.url });
  }

  // contact discovery: published addresses only
  const cands = page.mailtos.map((e) => ({ email: e, how: "mailto" }));
  for (const e of emailsFromText(page.visible)) cands.push({ email: e, how: "text" });
  let contactUrl = "";
  const contactLinks = page.links.filter((l) => l.abs && new URL(l.abs).origin === finalOrigin && /contact|about|privacy|terms|imprint|impressum|team/i.test(new URL(l.abs).pathname));
  const contactPage = contactLinks.find((l) => /contact/i.test(l.abs));
  const toVisit = [...new Set([...contactLinks.map((l) => l.abs.split("#")[0]), `${finalOrigin}/contact`, `${finalOrigin}/privacy`])].slice(0, 3);
  for (const u of toVisit) {
    const legal = /privacy|terms|legal/i.test(u);
    if (pickEmail(cands, lead.domain) && (!legal || findings.some((x) => x.code === "legal_template"))) continue;
    if (!allowed(new URL(u).pathname)) continue;
    const r = await getText(fetcher, u, budget);
    if (r.status !== 200) continue;
    const p = parsePage(r.text, r.url);
    const lb = legal && p.visible.match(LEGAL_BRACKETS);
    if (lb) findings.push({ code: "legal_template", sev: 3, short: `the ${/terms/i.test(u) ? "terms" : "privacy policy"} still says "${lb[0]}"`, detail: `your ${/terms/i.test(u) ? "terms of service" : "privacy policy"} (${r.url}) still contains the template placeholder "${lb[0]}", so the document doesn't yet say who is responsible for your users' data`, evidence: r.url });
    for (const e of p.mailtos) cands.push({ email: e, how: "mailto" });
    for (const e of emailsFromText(p.visible)) cands.push({ email: e, how: "text" });
    if (!contactUrl && /contact/i.test(u) && p.forms > 0) contactUrl = r.url;
  }
  if (!pickEmail(cands, lead.domain)) {
    const s = await getText(fetcher, `${finalOrigin}/.well-known/security.txt`, budget);
    if (s.status === 200 && !/<html/i.test(s.text)) for (const m of s.text.matchAll(/^contact:\s*mailto:(\S+)/gim)) cands.push({ email: m[1].toLowerCase(), how: "mailto" });
  }
  if (hnEmails) for (const e of hnEmails) cands.push({ email: e, how: "hn" });
  const email = pickEmail(cands, lead.domain);
  const how = email ? (cands.find((c) => c.email.toLowerCase() === email) || {}).how : "";
  if (!contactUrl && contactPage) contactUrl = contactPage.abs;

  const commercial = /\$\s?\d|€\s?\d|£\s?\d|\bpricing\b|\bfree trial\b|\bper month\b|\/mo\b|\bsubscribe\b/i.test(page.visible) || page.links.some((l) => /pricing|plans|sign-?up|register|login|log-?in|sign-?in|waitlist|get-?started|checkout|^https?:\/\/(app|dashboard|console|account)\./i.test(l.abs || "")) || /\b(sign up|get started|join the waitlist|start free|book a demo)\b/i.test(page.visible);
  findings.sort((a, b) => b.sev - a.sev);
  return { ok: true, findings, email, emailHow: how, contactUrl, commercial, title: page.title };
}
