// Public pages (offer, free self-check). No external assets (strict CSP).
// The owner console and unsubscribe pages were removed 2026-12-29 with the outreach engine.
import { esc } from "./lib.js";
const BOOK_URL = "https://couragegarikai.pages.dev/works/proof-of-mechanism/";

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
export function claimNotedPage() {
  return shell("Sample-audit request noted · Jacaranda Labs", `
<h1>Noted.</h1>
<p class="lead">Your free sample-audit request is in the queue. A person — the same person who wrote the self-check — will look at your product and reply by email if there's a fit. No account was created, and you have not been added to any list.</p>
<p>Want the full version sooner? <a href="/mechanism-audit">The Mechanism Audit</a> traces every promise on your site to the code that keeps it, in five working days. Founding price $450 for the first five.</p>`, { desc: "Your free sample-audit request was noted. A person will review it and reply by email if there's a fit." });
}
export function selfCheckPage() {
  return shell("Free self-check: is your product real behind the screens? · Jacaranda Labs", `
<h1>Fifteen minutes. Ten checks.<br>No sign-up.</h1>
<p class="lead">Built fast, or with AI coding agents? Walk through these on your own product today. Tick each one only when you have seen it work with your own eyes, not when you believe it does.</p>
${CHECKS.map(([q, d], i) => `<label class="q"><input type="checkbox" name="c${i}"><b>${i + 1}. ${esc(q)}</b>${esc(d)}</label>`).join("")}
<div class="card"><b>All ten ticked?</b> Wonderful. You are ahead of most launches.<br><b>Some you couldn't tick?</b> That's normal, and it's exactly what the <a href="/mechanism-audit">Mechanism Audit</a> maps in full: every promise traced to the code that keeps it, with a ranked list of fixes. Founding price $450 for the first five.</div>
<div class="card"><b>Want a person to run the first pass on your product?</b>
<p style="margin:8px 0 14px">Leave your work email and your product domain. We'll note a free sample-audit request for review — no account is created and you are not added to any list. A person reads every request.</p>
<form method="POST" action="/self-check/claim">
<label style="display:block;margin:8px 0">Work email<br><input type="email" name="email" required maxlength="180" autocomplete="email" style="width:100%;padding:10px;font-size:16px"></label>
<label style="display:block;margin:8px 0">Product domain<br><input type="text" name="domain" required maxlength="253" placeholder="https://yourproduct.com" autocomplete="url" style="width:100%;padding:10px;font-size:16px"></label>
<input type="text" name="company_site_url" tabindex="-1" autocomplete="off" style="display:none">
<button class="btn" type="submit" style="margin-top:12px">Note my free sample-audit request</button>
</form></div>`, { desc: "Ten checks to run on your own product in fifteen minutes: does the code keep the promises your site makes? Free, no sign-up." });
}
