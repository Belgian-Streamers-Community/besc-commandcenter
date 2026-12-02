import assert from "node:assert/strict";
import test from "node:test";
import { f1Database, q } from "./helpers/f1-database.mts";

test("Content start op Idee en kent geen social post meer; Social planning blijft de enige plek", async () => {
  const f = await f1Database();
  try {
    await f.owner();
    const options = await f.db.query<{ value: string; is_default: boolean }>(
      `select value,is_default from public.dossier_choice_options where organization_id=${q(f.ids.org)} and set_key='content_items.content_type' order by position,value`);
    assert.ok(!options.rows.some(row => row.value === "social_post"), "social_post is geen keuze meer");
    assert.deepEqual(options.rows.filter(row => row.is_default).map(row => row.value), ["idea"]);

    const id = (await f.db.query<{ id: string; content_type: string }>(
      `insert into public.content_items(organization_id,title,created_by) values(${q(f.ids.org)},'TESTFIXTURE standaardtype',${q(f.ids.chair)}) returning id,content_type`)).rows[0];
    assert.equal(id.content_type, "idea");
    await assert.rejects(
      f.db.query(`insert into public.content_items(organization_id,title,content_type,created_by) values(${q(f.ids.org)},'TESTFIXTURE oud type','social_post',${q(f.ids.chair)})`),
      /choice_unavailable/);

    const catalog = (await f.db.query<{ item: { defaultValue: string; values: { value: string }[] } }>(
      "select item from jsonb_array_elements(private.dossier_choice_catalog()) item where item->>'key'='content_items.content_type'")).rows[0].item;
    assert.equal(catalog.defaultValue, "idea");
    assert.ok(!catalog.values.some(v => v.value === "social_post"));

    // Een nieuwe organisatie krijgt dezelfde keuzes via de seed-trigger.
    const org = (await f.db.query<{ id: string }>(`insert into public.organizations(name,slug) values('TESTFIXTURE C','fixture-c') returning id`)).rows[0].id;
    const seeded = await f.db.query<{ value: string; is_default: boolean }>(
      `select value,is_default from public.dossier_choice_options where organization_id=${q(org)} and set_key='content_items.content_type'`);
    assert.ok(seeded.rows.length > 5);
    assert.ok(!seeded.rows.some(row => row.value === "social_post"));
    assert.deepEqual(seeded.rows.filter(row => row.is_default).map(row => row.value), ["idea"]);

    // Andere keuzesets blijven onaangeroerd.
    const events = await f.db.query<{ n: number }>(`select count(*)::int n from public.dossier_choice_options where organization_id=${q(f.ids.org)} and set_key='events.event_type'`);
    assert.ok(events.rows[0].n > 0);
  } finally {
    await f.db.close();
  }
});
