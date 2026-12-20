import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { communityProfileTypes } from "../src/lib/community-people.ts";
import schema from "../src/lib/dossier-editor-schema.json" with { type: "json" };
const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

test("websitebezoeker is een gekend profieltype met Nederlands label", () => {
  assert.equal(communityProfileTypes.website_visitor, "Websitebezoeker");
  const all = schema as Record<string, Record<string, { name: string; options?: string[] }[]>>;
  assert.ok(all.community.community_people.find(f => f.name === "person_type")!.options!.includes("website_visitor"));
});

test("toegang tot het CC vraag je zelf aan; beheer toont accounts zonder aanvraag apart", () => {
  const page = read("src/app/wachten-op-goedkeuring/page.tsx"), action = read("src/app/wachten-op-goedkeuring/actions.ts");
  assert.match(page, /Toegang tot het Command Center aanvragen/);
  assert.match(page, /access_requested_at/);
  assert.match(action, /rpc\("cc_access_request"\)/);
  const users = read("src/app/app/beheer/gebruikers/page.tsx");
  assert.match(users, /access_requested_at/);
  assert.match(users, /zonder toegangsaanvraag/);
});

test("migratie: alleen eigen aanvraag, trigger op Discord-identiteit, geen rechten", () => {
  const sql = read("supabase/migrations/20261220140000_websitebezoekers.sql");
  assert.match(sql, /create trigger besc_website_visitor after insert on auth\.identities/);
  assert.match(sql, /where user_id=auth\.uid\(\) and status='pending' and access_requested_at is null/);
  assert.match(sql, /revoke all on function private\.ensure_website_visitor\(uuid\) from public,anon,authenticated/);
  assert.doesNotMatch(sql, /status='active'[^;]*update|set status/i, "nooit lidmaatschap activeren");
});
