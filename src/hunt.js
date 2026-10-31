// Lead hunting. Source: Hacker News "Show HN" launches (public Algolia API, no key).
// A lead is a launch with its own website. We rank founders who say they built it with AI coding agents first,
// because that is exactly who the Mechanism Audit is for (Codex Part 3, offer G1).

export const UA = "JacarandaLabsBot/1.0 (+https://jacarandalabs.pages.dev; a person reads every reply)";

// Big platforms and non-product hosts: no founder site to look at, or not theirs.
const PLATFORM = /(^|\.)(github\.com|github\.io|gitlab\.com|bitbucket\.org|codeberg\.org|sr\.ht|apple\.com|google\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|medium\.com|substack\.com|arxiv\.org|zenodo\.org|npmjs\.com|pypi\.org|crates\.io|huggingface\.co|reddit\.com|ycombinator\.com|itch\.io|visualstudio\.com|mozilla\.org|producthunt\.com|wikipedia\.org|linkedin\.com|facebook\.com|instagram\.com|tiktok\.com|notion\.site|notion\.so|gist\.github\.com|docs\.rs|pkg\.go\.dev|archive\.org|discord\.gg|discord\.com|t\.me|loom\.com|vimeo\.com|figma\.com|dropbox\.com|apps\.apple\.com|play\.google\.com|chromewebstore\.google\.com|addons\.mozilla\.org|wordpress\.org|blogspot\.com|nytimes\.com|bbc\.co\.uk|amazon\.com)$/i;

// Coding tools: saying you built with one of these means an AI wrote code. Model/API names (Claude, GPT, Gemini)
// usually mean the product USES the model, so they only count in "built it/this/the app with ..." or "with the help of ...".
const CODING = "claude code|cursor|lovable|bolt(?:\\.new)?|v0|replit(?: agent)?|windsurf|copilot|codex|aider|cline|devin|ai coding agents?|coding agents?";
const MODELS = "claude|chatgpt|gpt-?[45o][\\w.-]*|gemini|an? ai|ai|an? llm|llms?|ai agents?";
const STRONG_RES = [
  new RegExp(`\\b(?:built|made|coded|created|wrote|developed|shipped|generated)\\b[^.\\n]{0,50}?\\b(?:with|using|in|by)\\b[^.\\n]{0,25}?\\b(${CODING})\\b`, "gi"),
  new RegExp(`\\b(?:built|made|coded|created|wrote|developed|shipped)\\s+(?:it|this|everything|the whole thing|all of it|the (?:app|site|website|frontend|backend|ui|code|codebase|mvp))\\b[^.\\n]{0,30}?\\b(?:with|using|by)\\s+(?:the help of\\s+)?(${MODELS})\\b`, "gi"),
  new RegExp(`\\bwith the help of\\s+(${CODING}|${MODELS})\\b`, "gi"),
  new RegExp(`\\b(${CODING}|${MODELS})\\b[^.\\n]{0,20}\\b(?:wrote|built|generated|coded) (?:most|all|almost all|the bulk|nearly all|\\d+%)`, "gi"),
  // "vibe coded" only as the founder's own statement: "I/we vibe coded", "it was vibe coded", or a sentence that
  // starts "Vibecoded ...". Never "for vibe-coded apps" or "a vibe coding agent" (that is what the product is).
  /\b(?:i|we)(?:'ve| have)?\s+(?:fully |mostly |entirely |completely |totally |basically )?(vibe[- ]?cod(?:ed|ing))\b/gi,
  /\b(?:is|was|been|it's|it is|are|were)\s+(?:fully |mostly |entirely |completely |totally |100% )?(vibe[- ]?coded)\b/gi,
  /(?:^|[.!?|:]\s+|\n)(vibe[- ]?coded)\b/gi,
];
const MENTION = /\b(claude code|cursor|lovable|bolt\.new|v0\.dev|replit|windsurf|vibe[- ]?cod\w*|ai[- ](?:generated|assisted|built|coded)|coding agents?)\b/i;
const NEGATED = /(\bnot|n't|\bno|\bnever|\bwithout|\bzero|\bnothing)\b[^.\n]{0,12}$/i;
const NICE = { "claude code": "Claude Code", claude: "Claude", cursor: "Cursor", lovable: "Lovable", bolt: "Bolt", "bolt.new": "Bolt", v0: "v0", replit: "Replit", "replit agent": "Replit", windsurf: "Windsurf", copilot: "Copilot", chatgpt: "ChatGPT", gemini: "Gemini", codex: "Codex", aider: "Aider", cline: "Cline", devin: "Devin" };

export const stripHtml = (s) => String(s || "").replace(/<p>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&#x2F;/g, "/").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").trim();

/** Did the founder SAY an AI wrote code for it? "strong" = they said so (and didn't negate it); "mention" = an AI
 *  coding tool appears, which is not the same thing (it may be what the product is FOR). Only "strong" is ever
 *  repeated back to the founder. */
export function aiSignal(title, text) {
  const all = `${title || ""}\n${text || ""}`;
  for (const re of STRONG_RES) {
    for (const m of all.matchAll(re)) {
      if (NEGATED.test(all.slice(Math.max(0, m.index - 30), m.index))) continue;
      if (/\byou(?:r)?\b/i.test(m[0])) continue; // "built by your coding agent" describes the reader, not the founder
      const raw = String(m[1] || "").toLowerCase();
      if (/^vibe/.test(raw)) return { level: "strong", tool: "", phrase: "vibe coded" };
      const tool = NICE[raw] || (/^gpt/.test(raw) ? raw.toUpperCase() : "");
      return { level: "strong", tool, phrase: m[0].slice(0, 80) };
    }
  }
  const w = all.match(MENTION);
  if (w && !NEGATED.test(all.slice(Math.max(0, w.index - 30), w.index))) return { level: "mention", tool: NICE[w[1].toLowerCase()] || "", phrase: w[0] };
  return { level: "none", tool: "", phrase: "" };
}

/** "Show HN: Sendly – email for X" -> "Sendly" */
export function productName(title) {
  const t = String(title || "").replace(/^\s*(show|launch)\s+hn\s*[:\-–]\s*/i, "").trim();
  const head = t.split(/\s+[–—\-|:]\s+|[,:(]\s*/)[0].trim();
  const name = head.length <= 40 ? head : t.split(/\s+/).slice(0, 4).join(" ");
  return /^(i|we|my|a|an|the)\b/i.test(name) && name.split(/\s+/).length > 3 ? "" : name.replace(/[.!?]+$/, "");
}

export function siteOf(u) {
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol)) return null;
    const host = x.hostname.toLowerCase().replace(/^www\./, "");
    if (PLATFORM.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host === "localhost") return null;
    return { host, origin: `${x.protocol}//${x.hostname.toLowerCase()}`, url: x.href };
  } catch { return null; }
}

/** One Algolia hit -> lead row, or null with nothing to look at. */
export function leadFromHit(h) {
  if (h && !h.url && h.story_text) { const m = stripHtml(h.story_text).match(/https?:\/\/[^\s)<>"']+/); if (m) h = { ...h, url: m[0].replace(/[.,;]+$/, "") }; }
  if (!h || !h.url || !h.objectID) return null;
  const site = siteOf(h.url);
  if (!site) return null;
  const body = stripHtml(h.story_text || "");
  const ai = aiSignal(h.title, body);
  return {
    source: "hn", source_id: String(h.objectID), title: String(h.title || "").slice(0, 200),
    product: productName(h.title) || site.host, url: site.url, domain: site.host, author: String(h.author || "").slice(0, 60),
    points: Number(h.points || 0), ai_level: ai.level, ai_tool: ai.tool, ai_phrase: ai.phrase,
    posted_at: new Date((h.created_at_i || 0) * 1000).toISOString(),
    priority: (ai.level === "strong" ? 200 : ai.level === "mention" ? 100 : 0) + Math.min(Number(h.points || 0), 99),
  };
}

export async function fetchShowHN(sinceEpoch, { fetcher = fetch, pages = 3 } = {}) {
  const hits = [];
  for (let p = 0; p < pages; p++) {
    const u = `https://hn.algolia.com/api/v1/search_by_date?tags=(show_hn,launch_hn)&numericFilters=${encodeURIComponent(`created_at_i>${sinceEpoch}`)}&hitsPerPage=100&page=${p}`;
    const r = await fetcher(u, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) throw new Error(`HN search ${r.status}`);
    const d = await r.json();
    hits.push(...(d.hits || []));
    if (p + 1 >= (d.nbPages || 0)) break;
  }
  return hits;
}

/** Optional second source: Product Hunt (needs a free developer token in PH_TOKEN). */
export async function fetchProductHunt(token, { fetcher = fetch } = {}) {
  if (!token) return [];
  const q = "{ posts(order: NEWEST, first: 30) { edges { node { id name tagline description website url createdAt votesCount makers { username } } } } }";
  const r = await fetcher("https://api.producthunt.com/v2/api/graphql", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": UA }, body: JSON.stringify({ query: q }) });
  if (!r.ok) throw new Error(`Product Hunt ${r.status}`);
  const d = await r.json();
  return ((d.data && d.data.posts && d.data.posts.edges) || []).map(({ node: n }) => ({
    objectID: `ph${n.id}`, title: `${n.name} – ${n.tagline || ""}`, url: n.website, story_text: n.description || "",
    author: (n.makers && n.makers[0] && n.makers[0].username) || "", points: n.votesCount, created_at_i: Math.floor(Date.parse(n.createdAt) / 1000),
  })).map((h) => { const l = leadFromHit(h); if (l) { l.source = "ph"; l.source_id = h.objectID; } return l; }).filter(Boolean);
}

/** Emails a founder published in their HN profile ("about"), including "name [at] domain [dot] com". */
export function emailsFromText(t, { deobfuscate = false } = {}) {
  let s = stripHtml(t);
  if (deobfuscate) {
    s = s.replace(/\s*[[(<{]\s*at\s*[\])>}]\s*/gi, "@").replace(/\s*[[(<{]\s*dot\s*[\])>}]\s*/gi, ".")
      .replace(/\b([\w.+-]+)\s+at\s+([\w-]+(?:\s+dot\s+[\w-]+)+)\b/gi, (_, u, d) => `${u}@${d.replace(/\s+dot\s+/gi, ".")}`);
  }
  return [...new Set((s.match(/(?<![\w.%+-])[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi) || []).map((e) => e.toLowerCase().replace(/\.$/, "")))];
}
export async function hnProfileEmails(user, { fetcher = fetch } = {}) {
  if (!user || !/^[\w-]{2,40}$/.test(user)) return [];
  const r = await fetcher(`https://hacker-news.firebaseio.com/v0/user/${user}.json`, { headers: { "User-Agent": UA } });
  if (!r.ok) return [];
  const d = await r.json().catch(() => null);
  return d && d.about ? emailsFromText(d.about, { deobfuscate: true }) : [];
}
