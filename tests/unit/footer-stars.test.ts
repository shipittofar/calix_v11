import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BIG, MAX_DUST, footerStarsCss } from "../../scripts/footer-stars-css.mjs";

const root = process.cwd();

test("app/footer-stars.css is the generator's current output (run node scripts/footer-stars-css.mjs)", () => {
  const onDisk = readFileSync(join(root, "app/footer-stars.css"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(onDisk, footerStarsCss());
});

test("every density shows only stars the stylesheet places, and the field uses no inline styles", () => {
  const src = readFileSync(join(root, "components/layout/FooterStars.tsx"), "utf8");
  const counts = [...src.matchAll(/big: (\d+), dust: (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(counts.length, 3);
  for (const [big, dust] of counts) {
    assert.ok(big <= BIG.length, `big ${big} > ${BIG.length}`);
    assert.ok(dust <= MAX_DUST, `dust ${dust} > ${MAX_DUST}`);
  }
  // The admin pages' CSP blocks style attributes, and the footer is rendered there too.
  assert.doesNotMatch(src, /style=/);
});
