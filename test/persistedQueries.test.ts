import { test } from "node:test";
import assert from "node:assert/strict";

import {
  extractApqHashesFromBundle,
  extractBundleUrls,
  extractBundleVersion,
  extractCsrfToken,
  FALLBACK_APQ_HASHES,
  mergeApqHashes,
} from "../src/opentable/persistedQueries.js";

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

test("extractApqHashesFromBundle matches operationName-before-hash", () => {
  const src = `x={operationName:"Autocomplete",foo:1,extensions:{persistedQuery:{sha256Hash:"${HASH_A}"}}}`;
  const found = extractApqHashesFromBundle(src);
  assert.equal(found.Autocomplete, HASH_A);
});

test("extractApqHashesFromBundle matches hash-before-operationName", () => {
  const src = `q={sha256Hash:"${HASH_B}"};name="LocationPicker";`;
  const found = extractApqHashesFromBundle(src);
  assert.equal(found.LocationPicker, HASH_B);
});

test("extractApqHashesFromBundle ignores unrelated ops", () => {
  const src = `{operationName:"SomethingElse",sha256Hash:"${HASH_A}"}`;
  const found = extractApqHashesFromBundle(src);
  assert.equal(Object.keys(found).length, 0);
});

test("mergeApqHashes overlays scraped over fallback", () => {
  const merged = mergeApqHashes({ Autocomplete: HASH_A });
  assert.equal(merged.Autocomplete, HASH_A);
  // untouched ops keep fallback
  assert.equal(merged.LocationPicker, FALLBACK_APQ_HASHES.LocationPicker);
});

test("extractBundleUrls finds and absolutizes cfe chunks", () => {
  const html = `<script src="/static/cfe/15/js/chunk-ABC.js"></script><link href="https://www.opentable.com/static/cfe/15/js/multi-search-XYZ.js">`;
  const urls = extractBundleUrls(html, "https://www.opentable.com");
  assert.ok(urls.includes("https://www.opentable.com/static/cfe/15/js/chunk-ABC.js"));
  assert.ok(urls.includes("https://www.opentable.com/static/cfe/15/js/multi-search-XYZ.js"));
});

test("extractBundleVersion reads cfe/<n>", () => {
  assert.equal(extractBundleVersion("/static/cfe/15/js/chunk.js"), "cfe/15");
  assert.equal(extractBundleVersion("no version here"), undefined);
});

test("extractCsrfToken finds hydration token", () => {
  const html = `window.__STATE__={"security":{"csrfToken":"caee190a-3b43-4abe-9b6d-a5ecc776666a"}}`;
  assert.equal(extractCsrfToken(html), "caee190a-3b43-4abe-9b6d-a5ecc776666a");
});

test("extractCsrfToken finds meta tag", () => {
  const html = `<meta name="csrf-token" content="11111111-2222-3333-4444-555555555555">`;
  assert.equal(extractCsrfToken(html), "11111111-2222-3333-4444-555555555555");
});

test("extractCsrfToken returns undefined when absent", () => {
  assert.equal(extractCsrfToken("<html>nope</html>"), undefined);
});
