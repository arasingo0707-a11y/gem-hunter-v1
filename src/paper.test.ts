import test from "node:test";
import assert from "node:assert/strict";
import { config } from "./config";
import { PaperTrader } from "./paper";
test("slippage hard cap is seven percent", () => { assert.ok(config.maxSlippagePct <= 7); });
test("paper engine starts with configured balance", () => { const p = new PaperTrader(); assert.equal(p.balance, config.startingBalance); });
test("score stays within 0..100", () => { const p = new PaperTrader(); assert.ok(p.score({ mint:"m", vSolInBondingCurve:40, solAmount:2, traderPublicKey:"w", name:"x", symbol:"X", marketCapSol:1 }) <= 100); });
