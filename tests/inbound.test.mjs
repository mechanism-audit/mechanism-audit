import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyInbound } from "../src/inbound.js";
import { checkReplies } from "../src/engine.js";
import { fakeImap } from "./helpers.mjs";

// Owner 2026-11-04: wrong inbox, full inbox, unavailable, unmonitored are delivery problems, never stop replies.
const fx = JSON.parse(readFileSync(new URL("./inbound.fixtures.json", import.meta.url)));
for (const f of fx) test(`classifier: ${f.name}`, () => assert.equal(classifyInbound(f).kind, f.kind));
