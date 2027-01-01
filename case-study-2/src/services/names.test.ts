import test from "node:test";
import assert from "node:assert/strict";
import { bestNameMatch, compareNames, normalizeName } from "./names.js";

test("normalizes honorifics, punctuation and relation suffixes", () => {
  assert.deepEqual(normalizeName("Shri Amit Kumar S/O Ramesh"), ["AMIT", "KUMAR"]);
});
test("matches exact names independent of case and punctuation", () => {
  assert.equal(compareNames("Amit Kumar", "AMIT KUMAR").kind, "EXACT");
});
test("matches supported spelling and token-order variants", () => {
  assert.equal(compareNames("Mohd. Imran Khan", "Imran Mohammad Khan").ok, true);
  assert.equal(compareNames("AmitKumar", "Amit Kumar").ok, true);
});
test("does not accept a common surname as sufficient identity", () => {
  assert.equal(compareNames("Kumar", "Amit Kumar").ok, false);
});
test("bestNameMatch selects a valid ECR alias over a mismatching alias", () => {
  const match = bestNameMatch("Amit Kumar", ["Ramesh Kumar", "Amit Kumar"]);
  assert.equal(match.ok, true);
  assert.equal(match.matchedName, "Amit Kumar");
});
test("blank names are not considered a match", () => {
  assert.equal(compareNames("", "Amit Kumar").ok, false);
});
