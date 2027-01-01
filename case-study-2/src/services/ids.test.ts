import test from "node:test";
import assert from "node:assert/strict";
import { amountsMatch, isIpNumber, isUan, normalizeId, parseAmount } from "./ids.js";

test("normalizes UAN and IP identifiers without punctuation", () => {
  assert.equal(normalizeId("1234-5678 9012"), "123456789012");
  assert.equal(isUan("123456789012"), true);
  assert.equal(isUan("12345678901"), false);
  assert.equal(isIpNumber("1234567890"), true);
  assert.equal(isIpNumber("123456789"), false);
});

test("parses currency amounts and rejects missing values", () => {
  assert.equal(parseAmount("₹1,234.50"), 1234.5);
  assert.equal(parseAmount("N/A"), null);
  assert.equal(parseAmount(null), null);
});

test("applies inclusive configured amount tolerance", () => {
  assert.equal(amountsMatch(100, 101, 1), true);
  assert.equal(amountsMatch(100, 101.01, 1), false);
  assert.equal(amountsMatch(null, 100, 1), false);
});
