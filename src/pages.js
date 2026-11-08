// Public pages (offer, free self-check, unsubscribe) and the owner console. No external assets (strict CSP).
import { esc } from "./lib.js";
import { BOOK_URL } from "./compose.js";

const CSS = `*{box-sizing:border-box}body{margin:0;font:17px/1.6 Georgia,'Iowan Old Style',serif;color:#241b2f;background:#fbf9fd}
a{color:#5b2d8e}.w{max-width:760px;margin:0 auto;padding:28px 20px 64px}header{display:flex;justify-content:space-between;align-items:center;font:600 15px/1 system-ui,sans-serif}
header a{text-decoration:none;color:#241b2f}.mark{display:inline-block;width:12px;height:12px;border-radius:50%;background:#7b4bb7;margin-right:8px;box-shadow:10px 0 0 #b79ad9}
h1{font-size:40px;line-height:1.15;margin:44px 0 14px;letter-spacing:-.01em}h2{font-size:24px;margin:40px 0 8px}.lead{font-size:20px;color:#4a3d5c}
.card{background:#fff;border:1px solid #e6def0;border-radius:14px;padding:22px 24px;margin:22px 0}.price{font:700 30px system-ui,sans-serif}.price s{color:#9a8fab;font-weight:400;font-size:20px;margin-left:8px}
.btn{display:inline-block;background:#5b2d8e;color:#fff;text-decoration:none;font:600 16px system-ui,sans-serif;padding:13px 22px;border-radius:10px;border:0;cursor:pointer}.btn.ghost{background:#efe8f7;color:#3d1f63}
.muted{color:#6d6280;font-size:15px}ul.t li{margin:6px 0}footer{margin-top:56px;font:14px system-ui,sans-serif;color:#6d6280}
label.q{display:block;background:#fff;border:1px solid #e6def0;border-radius:12px;padding:14px 16px;margin:10px 0}label.q input{margin-right:10px;transform:scale(1.2)}label.q b{display:block}`;

function shell(title, body, { desc = "", robots = "index,follow" } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="robots" content="${robots}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><style>${CSS}</style></head>
<body><div class="w"><header><a href="/mechanism-audit"><span class="mark"></span>&nbsp;&nbsp;Jacaranda Labs</a><a href="https://jacarandalabs.pages.dev/">All ventures ↗</a></header>${body}
<footer>Jacaranda Labs · Courage Garikai · <a href="mailto:mechanismaudit@atomicmail.io">mechanismaudit@atomicmail.io</a> · <a href="${BOOK_URL}">Proof of Mechanism</a> · <a href="/self-check">Free self-check</a></footer></div></body></html>`;
}

export function offerPage(env) {
  const buy = env.MA_CHECKOUT_URL
    ? `<a class="btn" href="${esc(env.MA_CHECKOUT_URL)}">Book the audit · $450</a>`
    : `<span class="btn ghost" aria-disabled="true">Checkout opens soon</span> &nbsp;<a class="btn" href="mailto:mechanismaudit@atomicmail.io?subject=Mechanism%20Audit">Write to book a founding place</a>`;
  return shell("Mechanism Audit · Know what is real in your product · Jacaranda Labs", `
<h1>It demos beautifully.<br>Is it real behind the screens?</h1>
<p class="lead">You built fast, maybe with Claude, Cursor, Lovable or a team moving at full speed. The screens are there. Customers are arriving. And somewhere in the back of your mind is a quiet question: which of these promises does the code actually keep?</p>
<p>Founders are usually the last to find out. The first angry customer finds out first, or the investor's engineer in due diligence, or the enterprise buyer who asks to see the SOC 2 page. That is a lonely way to learn what your product really does.</p>
<h2>What it feels like afterwards</h2>
<p>You open your laptop on Monday and you know. Not a feeling: a written map. Every claim on your site, traced to the code that keeps it or the gap where it doesn't. A ranked list of what to fix first. A clear decision on each part: keep it, repair it, or rebuild it. You can sell, raise or scale with your eyes open.</p>
<div class="card"><b>The Mechanism Audit</b>
<ul class="t"><li><b>Claim–mechanism map:</b> every promise on your site and in your docs, traced to the code that does or doesn't keep it.</li>
<li><b>Ranked defect list:</b> what breaks, what's missing, what only looks finished, in the order it would hurt you.</li>
<li><b>Keep / repair / rebuild decision</b> for each part, in writing.</li>
<li><b>30-minute walkthrough call</b> to go through it together.</li></ul>
<p class="muted">Delivered within 5 working days of access to the repository and the live product. Read-only access is enough.</p>
<p class="price">$450 <s>$1,200</s></p><p class="muted">Founding price for the first five clients (code FOUNDING5 at checkout), then $1,200.</p>
<p>${buy}</p></div>
<h2>Where the method comes from</h2>
<p>I wrote <a href="${BOOK_URL}"><i>Proof of Mechanism</i></a> on exactly this problem: telling the difference between software that is complete and software that only looks complete. The audit is that method, applied to your product, by the person who wrote it.</p>
<h2>Not ready to talk? Start free.</h2>
<p>Run the <a href="/self-check">fifteen-minute self-check</a> on your own product. No sign-up, nothing to install. It's the first pass of the audit, so you can see for yourself whether the full version is worth it.</p>
<p class="muted">Questions first? Write to <a href="mailto:mechanismaudit@atomicmail.io">mechanismaudit@atomicmail.io</a>. A free 15-minute call is always on offer.</p>`, { desc: "A 5-day written audit for products built fast or with AI coding agents: every promise on your site traced to the code that keeps it. $450 founding price." });
}

export const CHECKS = [
  ["List every promise on your home page.", "For each one, can you open the file or the service that keeps it? Circle the ones where you can't."],
  ["Click every button on your pricing page while logged out.", "Does each one land somewhere real: a checkout, a form, a page that exists?"],
  ["Sign up with an email address you have never used.", "Did the welcome or verification email arrive within a minute? Does password reset work end to end?"],
  ["Pay, with a test card or a real dollar.", "Does the account change on its own, without you touching the database or an admin screen?"],
  ["Cancel.", "Does access end when your terms say it does, and does billing actually stop?"],
  ["Delete an account.", "Is the data really gone, the way your privacy page says it will be?"],
  ["Search your site for security words.", "If it says encrypted, SOC 2, HIPAA or GDPR, can you show the document or the configuration that makes it true?"],
  ["Switch off your AI provider key (or let it hit its limit).", "What does a paying user see? An honest message, or a spinner forever?"],
  ["Open the product on a phone, on slow mobile data.", "Can a new visitor understand what it does and sign up in under a minute?"],
  ["Write down the three things you'd hate a customer to discover.", "Those three, in that order, are where the audit starts."],
];
export function selfCheckPage() {
  return shell("Free self-check: is your product real behind the screens? · Jacaranda Labs", `
<h1>Fifteen minutes. Ten checks.<br>No sign-up.</h1>
<p class="lead">Built fast, or with AI coding agents? Walk through these on your own product today. Tick each one only when you have seen it work with your own eyes, not when you believe it does.</p>
${CHECKS.map(([q, d], i) => `<label class="q"><input type="checkbox" name="c${i}"><b>${i + 1}. ${esc(q)}</b>${esc(d)}</label>`).join("")}
<div class="card"><b>All ten ticked?</b> Wonderful. You are ahead of most launches.<br><b>Some you couldn't tick?</b> That's normal, and it's exactly what the <a href="/mechanism-audit">Mechanism Audit</a> maps in full: every promise traced to the code that keeps it, with a ranked list of fixes. Founding price $450 for the first five.</div>`, { desc: "Ten checks to run on your own product in fifteen minutes: does the code keep the promises your site makes? Free, no sign-up." });
}

export const unsubPage = (ok) => shell("Unsubscribed · Jacaranda Labs", ok
  ? `<h1>Done. You won't hear from me again.</h1><p class="lead">Sorry for the interruption, and good luck with the launch.</p><p class="muted">Courage Garikai, Jacaranda Labs</p>`
  : `<h1>That link didn't work.</h1><p>Reply to the email with the word "unsubscribe" and I will remove you by hand.</p>`, { robots: "noindex" });

// ---------------------------------------------------------------- console
const ACSS = `body{font:14px/1.5 system-ui,sans-serif;background:#f6f4f9;color:#221a2c;margin:0}.w{max-width:1180px;margin:0 auto;padding:18px}
h1{font-size:20px}h2{font-size:16px;margin:26px 0 8px}table{width:100%;border-collapse:collapse;background:#fff}td,th{border-bottom:1px solid #eee;padding:6px 8px;text-align:left;vertical-align:top}
.k{display:inline-block;background:#fff;border:1px solid #e3dcee;border-radius:10px;padding:10px 14px;margin:0 8px 8px 0}.k b{display:block;font-size:20px}
.bad{background:#fff4e5;border:1px solid #f3c88b;border-radius:10px;padding:10px 14px}.ok{background:#eaf7ee;border:1px solid #a7dcb6;border-radius:10px;padding:10px 14px}
textarea{width:100%;font:13px/1.4 ui-monospace,monospace}input[type=text],input[type=password],input[type=number]{padding:6px;width:100%;max-width:420px}button{padding:6px 12px;border-radius:8px;border:1px solid #5b2d8e;background:#5b2d8e;color:#fff;cursor:pointer}
button.g{background:#fff;color:#5b2d8e}form.i{display:inline}.d{background:#fff;border:1px solid #e3dcee;border-radius:10px;padding:12px;margin:10px 0}.m{color:#776c86}`;
const ashell = (body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Mechanism Audit desk</title><style>${ACSS}</style></head><body><div class="w">${body}</div></body></html>`;

export const loginPage = (err) => ashell(`<h1>Mechanism Audit desk</h1>${err ? `<p class="bad">${esc(err)}</p>` : ""}<form method="post" action="/admin/login"><p><input type="password" name="password" placeholder="Password" autofocus></p><button>Sign in</button></form>`);

const btn = (action, label, fields = {}, cls = "") => `<form class="i" method="post" action="${action}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("")}<button class="${cls}">${esc(label)}</button></form>`;

export function consolePage(d) {
  const block = d.blockers.length
    ? `<div class="bad"><b>Not sending yet.</b> Waiting for: ${d.blockers.map(esc).join("; ")}. Leads are still being found, checked and prepared, and contact-form drafts are ready below.</div>`
    : `<div class="ok"><b>Sending on its own.</b> Weekdays ${d.c.startH}:00 to ${d.c.endH}:00 UTC from ${d.c.boxes.length} box${d.c.boxes.length === 1 ? "" : "es"}, at most ${d.c.hourly} an hour per box and ${d.c.daily} a day today. First emails carry no links; the links go back when someone replies, or on day 7. Your job: answer replies in Gmail.</div>`;
  const counts = Object.entries(d.byStatus).map(([k, v]) => `<span class="k"><b>${v}</b>${esc(k)}</span>`).join("");
  const drafts = d.drafts.length ? d.drafts.map(({ lead: l, draft: x }) => `<div class="d"><b>${esc(l.product)}</b> · <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.domain)}</a> <span class="m">· ${esc(l.ai_level)} fit · ${esc((l.posted_at || "").slice(0, 10))}</span><br>
${l.contact_url ? `Contact form: <a href="${esc(l.contact_url)}" target="_blank" rel="noopener">${esc(l.contact_url)}</a> · ` : ""}<a href="https://www.linkedin.com/search/results/all/?keywords=${encodeURIComponent(`${l.product} founder`)}" target="_blank" rel="noopener">Find the founder on LinkedIn</a>${l.source === "hn" ? ` · <a href="https://news.ycombinator.com/user?id=${encodeURIComponent(l.author)}" target="_blank" rel="noopener">HN profile</a>` : ""}
<p class="m">Contact form / email message:</p><textarea rows="9" readonly>${esc(x.text)}</textarea><p class="m">LinkedIn connection note (≤300 characters):</p><textarea rows="3" readonly>${esc(x.linkedin)}</textarea>
${btn("/admin/lead", "I sent it", { id: l.id, to: "done" })} ${btn("/admin/lead", "Skip", { id: l.id, to: "skipped" }, "g")}</div>`).join("") : `<p class="m">None waiting. Leads with no published email land here with a message ready to paste.</p>`;
  const leads = d.leads.map((l) => { const f = JSON.parse(l.findings || "[]"); return `<tr><td>${esc((l.posted_at || "").slice(0, 10))}</td><td><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.product)}</a><br><span class="m">${esc(l.domain)}</span></td><td>${esc(l.status)}</td><td>${esc(l.ai_level)}${l.ai_tool ? ` (${esc(l.ai_tool)})` : ""}</td><td>${f.map((x) => esc(x.short)).join("<br>") || `<span class="m">${esc(l.error || "")}</span>`}</td><td>${esc(l.email || "")}</td><td>${["contacted", "followed", "ready"].includes(l.status) ? `${btn("/admin/lead", "Replied", { id: l.id, to: "replied" }, "g")} ${btn("/admin/lead", "Stop", { id: l.id, to: "skipped" }, "g")}` : ""}</td></tr>`; }).join("");
  const out = d.outbox.map((o) => `<tr><td>${esc((o.sent_at || o.created_at || "").slice(0, 16).replace("T", " "))}</td><td>${esc(o.kind)}</td><td>${esc(o.to_email)}</td><td><details><summary>${esc(o.subject)}</summary><pre style="white-space:pre-wrap">${esc(o.body)}</pre></details></td><td>${esc(o.status)}${o.error ? `<br><span class="m">${esc(o.error)}</span>` : ""}</td></tr>`).join("");
  const ev = d.events.map((e) => `<tr><td>${esc(e.at.slice(0, 16).replace("T", " "))}</td><td>${esc(e.kind)}</td><td>${esc(e.detail)}</td></tr>`).join("");
  const s = d.s;
  return ashell(`<h1>Mechanism Audit desk <span class="m">· Jacaranda Labs</span></h1>${block}
<p>${counts}<span class="k"><b>${d.sent.day}/${d.c.daily}</b>sent today</span></p>
<p class="m">Last automatic tick (every 10 minutes): ${esc(d.s.last_tick || "none yet")}</p>
<p>${btn("/admin/run", "Run a tick now (hunt + check + send if allowed)")} ${btn("/admin/test-mail", "Send a test email to the Gmail box", {}, "g")}</p>
<h2>Waiting for you: no published email (paste into a contact form or LinkedIn)</h2>${drafts}
<h2>Leads (latest 60)</h2><table><tr><th>Launched</th><th>Product</th><th>Status</th><th>AI fit</th><th>What we found</th><th>Email</th><th></th></tr>${leads}</table>
<h2>Sent mail (latest 30)</h2><table><tr><th>When (UTC)</th><th>Kind</th><th>To</th><th>Message</th><th>Status</th></tr>${out}</table>
<h2>Settings</h2><form method="post" action="/admin/settings" class="d">
<p>Postal address (printed at the foot of every email)<br><input type="text" name="postal_address" value="${esc(s.postal_address || "")}" placeholder="Street, city, country"></p>
<p>Gmail address<br><input type="text" name="gmail_user" value="${esc(s.gmail_user || "")}" placeholder="you@gmail.com"></p>
<p>Gmail app password <span class="m">(16 letters from myaccount.google.com/apppasswords; stored encrypted; leave empty to keep the current one)</span><br><input type="password" name="gmail_pass" placeholder="${s.gmail_pass ? "saved" : "not set"}"></p>
<p>Daily cap <span class="m">(ceiling on personal emails per day across both boxes; the ramp allows 10, then 25, then 50 a day from 5 Nov 2026; today ${esc(String(d.c.daily))})</span><br><input type="number" name="daily_cap" min="0" max="60" value="${esc(String(d.c.dailyCap))}"></p>
<p><label><input type="checkbox" name="auto_outreach" value="on" ${d.c.auto ? "checked" : ""}> Send on its own (auto outreach)</label></p>
${s.mail_paused ? `<p class="bad">${esc(s.mail_paused)} <label><input type="checkbox" name="resume" value="1"> Resume</label></p>` : ""}
<button>Save</button></form>
<h2>Activity</h2><table>${ev}</table>
<p class="m">${btn("/admin/logout", "Sign out", {}, "g")}</p>`);
}
