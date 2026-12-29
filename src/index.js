// Jacaranda Labs · Mechanism Audit desk (Cloudflare Worker).
// Product site only: / /mechanism-audit /self-check /health /robots.txt
// The lead-hunting/outreach engine (Hacker News hunt -> site scan -> cold
// email -> IMAP reply polling -> auto-replies, plus its owner console) was
// removed 2026-12-29. The audit offer and self-check pages are the product.
import { html, json, text, esc } from "./lib.js";
import { offerPage, selfCheckPage } from "./pages.js";

export const VERSION = "1.0.0";

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    const head = req.method === "HEAD";
    const out = async () => {
      if (p === "/" || p === "/mechanism-audit") return html(offerPage(env));
      if (p === "/self-check") return html(selfCheckPage());
      if (p === "/health") return json({ ok: true, service: "mechanism-audit", version: VERSION });
      if (p === "/robots.txt") return text("User-agent: *\n");
      return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title><p>Not found. <a href="/mechanism-audit">Mechanism Audit</a></p>`, 404);
    };
    const r = await out();
    return head ? new Response(null, { status: r.status, headers: r.headers }) : r;
  },
};
export { esc };
