import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
test("Blok 3: een formulierbehandelaar kan tot 366 dagen worden aangewezen, de rest van de controle blijft", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261213160000_behandelaar_termijn_jaar.sql", import.meta.url), "utf8");
  assert.match(sql, /\(d->>'valid_until'\)::timestamptz>clock_timestamp\(\)\+interval '366 days'/);
  assert.doesNotMatch(sql, /interval '7 days'/);
  assert.match(sql, /not private\.f4_intake_staff\(s\.organization_id,target\)/);
  assert.match(sql, /private\.f1_chair\(s\.organization_id\)/);
  const page = readFileSync(new URL("../src/app/app/administratie/aanvragen/page.tsx", import.meta.url), "utf8");
  assert.match(page, /maximaal één jaar/);
});
