import test from "node:test";
import assert from "node:assert/strict";
import { aiSignal, productName, siteOf, leadFromHit, emailsFromText } from "../src/hunt.js";
import { robotsAllows, parsePage, pageFindings, pickEmail, internalLinks, scanSite } from "../src/scan.js";
import { firstTouch, followUp, manualDraft, withPostal, BOOK_URL, nudge, linkReply } from "../src/compose.js";
import { seal, unseal, unsubToken } from "../src/lib.js";
import { fakeWeb } from "./helpers.mjs";

test("aiSignal: strong, mention, none", () => {
  assert.equal(aiSignal("Show HN: Foo", "I built it with Claude Code over a weekend").level, "strong");
  assert.equal(aiSignal("Show HN: Foo", "I built it with Claude Code over a weekend").tool, "Claude Code");
  assert.equal(aiSignal("Show HN: I vibe coded a CRM", "").level, "strong");
  assert.equal(aiSignal("Show HN: Bar", "Made using Cursor and Lovable.").tool, "Cursor");
  assert.equal(aiSignal("Show HN: A dashboard for Claude Code sessions", "").level, "mention");
  assert.notEqual(aiSignal("Show HN: TeamOnly, a place IT can approve for vibe-coded internal apps", "").level, "strong");
  assert.notEqual(aiSignal("Show HN: Trama, Meta Vibe Coding Agent 0.1.1 Released", "").level, "strong");
  assert.notEqual(aiSignal("Show HN: Chopstick – Mac notch widgets built by your coding agent", "").level, "strong");
  assert.equal(aiSignal("Show HN: I Vibe Coded Orkut.com", "").level, "strong");
  assert.equal(aiSignal("Show HN: FOSS Habit Tracker", "Minimal habit tracker. Vibecoded for myself as a replacement.").level, "strong");
  assert.equal(aiSignal("Show HN: Z", "The whole app was vibe coded in a weekend.").level, "strong");
  assert.equal(aiSignal("Show HN: A Rust window switcher", "Written in Rust.").level, "none");
  // real-world traps
  assert.equal(aiSignal("Show HN: Similarity", "Similarity is not vibe coded, though I lean pretty heavily on codex").level, "none", "negated");
  assert.equal(aiSignal("Show HN: X", "It's not built with Cursor; I wrote every line.").level, "none");
  assert.equal(aiSignal("Show HN: A chatbot for dentists", "I built a chatbot with GPT-4o for my clinic.").level, "none", "uses a model, not coded by it");
  assert.equal(aiSignal("Show HN: Y", "I built this with Claude over a weekend.").level, "strong");
  assert.equal(aiSignal("Show HN: Jointter", "The game was created with the help of AI.").level, "strong");
  assert.equal(aiSignal("Show HN: CarFree", "Made by Codex, reviewed by me.").tool, "Codex");
  assert.equal(aiSignal("Show HN: A dashboard for Claude Code sessions", "").level, "mention");
  assert.notEqual(aiSignal("Show HN: TeamOnly, a place IT can approve for vibe-coded internal apps", "").level, "strong");
  assert.notEqual(aiSignal("Show HN: Trama, Meta Vibe Coding Agent 0.1.1 Released", "").level, "strong");
  assert.notEqual(aiSignal("Show HN: Chopstick – Mac notch widgets built by your coding agent", "").level, "strong");
  assert.equal(aiSignal("Show HN: I Vibe Coded Orkut.com", "").level, "strong");
  assert.equal(aiSignal("Show HN: FOSS Habit Tracker", "Minimal habit tracker. Vibecoded for myself as a replacement.").level, "strong");
  assert.equal(aiSignal("Show HN: Z", "The whole app was vibe coded in a weekend.").level, "strong");
});

test("productName and siteOf", () => {
  assert.equal(productName("Show HN: Sendly – email for dentists"), "Sendly");
  assert.equal(productName("Show HN: Recto, a design tool"), "Recto");
  assert.equal(productName("Launch HN: Alter (YC S25) – Access control"), "Alter");
  assert.equal(siteOf("https://github.com/a/b"), null);
  assert.equal(siteOf("https://apps.apple.com/x"), null);
  assert.equal(siteOf("https://www.Sendly.io/?ref=hn").host, "sendly.io");
  assert.equal(siteOf("ftp://x.com"), null);
});

test("leadFromHit ranks strong AI fit first and skips platforms", () => {
  const a = leadFromHit({ objectID: "1", title: "Show HN: A", url: "https://a.io", story_text: "built with Cursor", points: 5, created_at_i: 1, author: "u" });
  const b = leadFromHit({ objectID: "2", title: "Show HN: B", url: "https://b.io", points: 50, created_at_i: 1 });
  assert.ok(a.priority > b.priority);
  assert.equal(leadFromHit({ objectID: "3", title: "Show HN: C", url: "https://github.com/c" }), null);
  assert.equal(leadFromHit({ objectID: "4", title: "Show HN: D" }), null);
  assert.equal(leadFromHit({ objectID: "5", title: "Launch HN: E", story_text: "Try it at https://e.dev." }).domain, "e.dev");
});

test("emailsFromText: literal on sites, de-obfuscation only for HN profiles", () => {
  assert.deepEqual(emailsFromText("Log in at console.fastbrowse.ai"), []);
  assert.deepEqual(emailsFromText("Write to hi@x.io."), ["hi@x.io"]);
  assert.deepEqual(emailsFromText("me [at] pawel [dot] io", { deobfuscate: true }), ["me@pawel.io"]);
  assert.deepEqual(emailsFromText("bob at foo dot com", { deobfuscate: true }), ["bob@foo.com"]);
  assert.deepEqual(emailsFromText("log in at console dot com", { deobfuscate: false }), []);
});

test("robots.txt: specific agent group wins, longest match wins, empty disallow allows", () => {
  const r = "User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: BadBot\nDisallow: /";
  assert.equal(robotsAllows(r, "/"), true);
  assert.equal(robotsAllows(r, "/private/x"), false);
  assert.equal(robotsAllows(r, "/private/ok/1"), true);
  assert.equal(robotsAllows("User-agent: JacarandaLabsBot\nDisallow: /", "/"), false);
  assert.equal(robotsAllows("User-agent: *\nDisallow:", "/anything"), true);
  assert.equal(robotsAllows("User-agent: *\nDisallow: /*.pdf$", "/a.pdf"), false);
  assert.equal(robotsAllows("", "/x"), true);
});

test("pageFindings: default title, placeholders, template people, empty shell, preview", () => {
  const p = parsePage('<html><head><title>Vite + React + TS</title></head><body><div id="root"></div><script src="/a.js"></script></body></html>', "https://x.io/");
  const codes = pageFindings(p, { url: "https://x.io/" }).map((f) => f.code);
  assert.ok(codes.includes("default_title") && codes.includes("empty_shell"));
  const q = parsePage('<title>Real</title><meta name="description" content="d"><p>Lorem ipsum dolor sit amet</p><p>"Great!" Jane Doe, TechCorp</p>', "https://x.io/");
  const qc = pageFindings(q, { url: "https://x.io/" }).map((f) => f.code);
  assert.ok(qc.includes("placeholder"));
  const r = parsePage('<title>Real</title><meta property="og:image" content="/og.png"><p>"Great!" Jane Doe at TechCorp</p>', "https://x.io/");
  assert.deepEqual(pageFindings(r, { url: "https://x.io/" }).map((f) => f.code), ["template_people"]);
  const clean = parsePage('<title>Sendly</title><meta property="og:image" content="/og.png"><p>Email for dentists</p>', "https://x.io/");
  assert.deepEqual(pageFindings(clean, { url: "https://x.io/" }), []);
  assert.equal(parsePage('<title>T</title><p>Hi</p>', "https://x.io/").og.image, null);
});

test("dead CTA only counts when the page has no JavaScript at all", () => {
  const s = parsePage('<title>A</title><meta name="description" content="d"><a href="#">Get started</a>', "https://x.io/");
  assert.ok(pageFindings(s, { url: "https://x.io/" }).some((f) => f.code === "dead_cta"));
  const j = parsePage('<title>A</title><meta name="description" content="d"><a href="#">Get started</a><script src="/app.js"></script>', "https://x.io/");
  assert.ok(!pageFindings(j, { url: "https://x.io/" }).some((f) => f.code === "dead_cta"));
});

test("pickEmail: own domain or HN profile or a mailto to a personal box; never noreply/example", () => {
  assert.equal(pickEmail([{ email: "support@x.io", how: "mailto" }, { email: "hello@x.io", how: "text" }], "x.io"), "hello@x.io");
  assert.equal(pickEmail([{ email: "noreply@x.io", how: "mailto" }], "x.io"), "");
  assert.equal(pickEmail([{ email: "someone@other.com", how: "text" }], "x.io"), "");
  assert.equal(pickEmail([{ email: "founder@gmail.com", how: "mailto" }], "x.io"), "founder@gmail.com");
  assert.equal(pickEmail([{ email: "founder@gmail.com", how: "text" }], "x.io"), "");
  assert.equal(pickEmail([{ email: "me@pawel.io", how: "hn" }], "catcopter.com"), "me@pawel.io");
  assert.equal(pickEmail([{ email: "hi@app.x.io", how: "text" }], "x.io"), "hi@app.x.io");
});

test("internalLinks: same site and its app subdomains, never hosted neighbours or assets", () => {
  const p = parsePage('<a href="/pricing">Pricing</a><a href="https://app.x.io/login">Log in</a><a href="/logo.png">l</a><a href="https://other.com/">o</a><a href="/">Home</a>', "https://x.io/");
  assert.deepEqual(internalLinks(p, "https://x.io").map((l) => l.url).sort(), ["https://app.x.io/login", "https://x.io/pricing"]);
  const v = parsePage('<a href="https://evil.vercel.app/a">x</a><a href="/b">b</a>', "https://me.vercel.app/");
  assert.deepEqual(internalLinks(v, "https://me.vercel.app").map((l) => l.url), ["https://me.vercel.app/b"]);
});

const SITE = {
  "https://sendly.dev/robots.txt": { body: "User-agent: *\nDisallow: /admin", type: "text/plain" },
  "https://sendly.dev/": { body: '<title>Sendly Dev</title><meta property="og:image" content="/og.png"><p>SOC 2 compliant. Built for teams.</p><a href="/pricing">Pricing</a><a href="/docs">Docs</a><a href="/admin/x">Admin</a><a href="mailto:hello@sendly.dev">Email</a>' },
  "https://sendly.dev/og.png": { body: "img", type: "image/png" },
  "https://sendly.dev/pricing": { body: "<title>Pricing</title>$10 per month" },
  "https://sendly.dev/docs": (init) => (init.method === "HEAD" ? { status: 404, body: "" } : { status: 404, body: "<title>404</title>" }),
};

test("scanSite: confirms broken links with a GET, finds an unbacked claim, obeys robots, finds the mailto", async () => {
  const web = fakeWeb(SITE);
  const r = await scanSite({ url: "https://sendly.dev/", domain: "sendly.dev" }, { fetcher: web, budget: { left: 18 } });
  assert.equal(r.ok, true);
  assert.equal(r.email, "hello@sendly.dev");
  const codes = r.findings.map((f) => f.code);
  assert.ok(codes.includes("broken_links") && codes.includes("unbacked_claim"), codes.join());
  assert.ok(!web.calls.some((c) => c.url.includes("/admin")), "robots.txt disallowed path was fetched");
  assert.ok(web.calls.filter((c) => c.url === "https://sendly.dev/docs").some((c) => c.method === "GET"), "404 on HEAD must be confirmed with GET");
  assert.ok(r.commercial);
  assert.ok(web.calls.length <= 18);
});

test("scanSite: HEAD 404 but GET 200 is NOT broken (real-world false positive)", async () => {
  const web = fakeWeb({ ...SITE, "https://sendly.dev/docs": (init) => (init.method === "HEAD" ? { status: 404, body: "" } : { status: 200, body: "<title>Docs</title>" }) });
  const r = await scanSite({ url: "https://sendly.dev/", domain: "sendly.dev" }, { fetcher: web });
  assert.ok(!r.findings.some((f) => f.code === "broken_links"));
});

test("scanSite: robots.txt disallowing everything means we do not even fetch the home page", async () => {
  const web = fakeWeb({ "https://shy.io/robots.txt": { body: "User-agent: *\nDisallow: /", type: "text/plain" } });
  const r = await scanSite({ url: "https://shy.io/", domain: "shy.io" }, { fetcher: web });
  assert.equal(r.blocked, true);
  assert.equal(web.calls.length, 1);
});

test("scanSite: a template privacy policy is a finding", async () => {
  const web = fakeWeb({
    "https://b.io/": { body: '<title>B</title><meta name="description" content="d"><a href="/privacy">Privacy</a><a href="mailto:hi@b.io">x</a>' },
    "https://b.io/privacy": { body: "<title>Privacy</title><p>[Company Name] collects data.</p>" },
  });
  const r = await scanSite({ url: "https://b.io/", domain: "b.io" }, { fetcher: web });
  assert.equal(r.findings[0].code, "legal_template");
});

const LEAD = { product: "Sendly", domain: "sendly.io", source: "hn", ai_level: "strong", ai_tool: "Cursor", ai_phrase: "built with Cursor" };
const F = [{ code: "broken_links", short: "a link on the home page returns 404", detail: 'the "Docs" link on your home page goes to https://sendly.io/docs, which returns a 404 (page not found)', evidence: "https://sendly.io/docs" },
  { code: "no_preview", short: "no link preview", detail: "the home page has no preview image", evidence: "https://sendly.io/" }];
const ENV = { SITE_URL: "https://desk.example" };

test("first touch (v2): the five petals, the finding, the book by name, the founding price, an easy no, reply stop, NO links, no em dashes", () => {
  const m = firstTouch(LEAD, F, ENV);
  const t = withPostal(m.text, "1 Main St, Harare");
  assert.match(m.subject, /^Sendly: a link on the home page returns 404$/);
  for (const must of ["Congratulations on launching Sendly on Hacker News", "/docs", "with Cursor", "Proof of Mechanism", "$450 instead of $1,200", "no reply is needed", "1 Main St, Harare", 'reply "stop"']) assert.ok(t.includes(must), must);
  for (const never of ["http://", "https://", "www.", BOOK_URL, "/mechanism-audit", "/u?e="]) assert.ok(!t.includes(never), never);
  assert.ok(!/[\u2014]/.test(t + m.subject), "em dash");
  assert.ok(!t.includes("{{POSTAL}}"));
});
test("follow-up (day 7) carries the links and something new; the nudge (day 14) is short and final; the link reply has everything", () => {
  const a = followUp(LEAD, F, ENV);
  assert.ok(a.text.includes("no preview image") && a.text.includes("https://desk.example/mechanism-audit") && a.text.includes(BOOK_URL));
  assert.ok(a.subject.startsWith("Re: Sendly:"));
  const b = followUp(LEAD, F.slice(0, 1), ENV);
  assert.ok(b.text.includes("https://desk.example/self-check"));
  const n = nudge(LEAD, F, ENV);
  assert.ok(n.text.includes("I won't write again") && n.subject.startsWith("Re: Sendly:") && n.text.length < 600);
  const l = linkReply(LEAD, F, ENV);
  for (const must of ["https://desk.example/mechanism-audit", BOOK_URL, "https://desk.example/self-check"]) assert.ok(l.text.includes(must), must);
  assert.ok(!/[\u2014]/.test(a.text + b.text + n.text + l.text));
});

test("only what the founder said is repeated back: mention-level leads get the neutral line", () => {
  const m = firstTouch({ ...LEAD, ai_level: "mention", ai_tool: "Claude Code" }, F, ENV, "u").text;
  assert.ok(!/You mentioned/.test(m));
  assert.ok(firstTouch(LEAD, F, ENV, "u").text.includes("You mentioned building it with Cursor"));
});

test("LinkedIn note never cuts a sentence, even with a long product name and finding", () => {
  const long = manualDraft({ ...LEAD, product: "Supercalifragilistic Analytics Platform", domain: "supercalifragilistic-analytics-platform.example.io" }, [{ ...F[0], short: "the privacy policy still says \"[Company Name]\" in three places" }], ENV).linkedin;
  assert.ok(long.length <= 300);
  assert.match(long, /Courage$/);
});

test("manual draft: no unsubscribe/postal (you send it yourself), LinkedIn note fits 300 characters", () => {
  const d = manualDraft({ ...LEAD, ai_level: "none" }, F, ENV);
  assert.ok(!d.text.includes("{{POSTAL}}") && !/unsubscribe/i.test(d.text));
  assert.ok(d.linkedin.length <= 300);
  assert.ok(!/[\u2014]/.test(d.text + d.linkedin));
});

test("sealed settings round-trip; wrong key cannot open; unsubscribe tokens are stable and per-address", async () => {
  const e = { SIGNING_KEY: "k1" };
  const s = await seal(e, "abcd efgh ijkl mnop");
  assert.ok(!s.includes("abcd"));
  assert.equal(await unseal(e, s), "abcd efgh ijkl mnop");
  assert.equal(await unseal({ SIGNING_KEY: "k2" }, s), "");
  assert.equal(await unsubToken(e, "A@x.io"), await unsubToken(e, "a@x.io"));
  assert.notEqual(await unsubToken(e, "a@x.io"), await unsubToken(e, "b@x.io"));
});
