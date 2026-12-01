import assert from "node:assert/strict";
import test from "node:test";
import schema from "../src/lib/dossier-editor-schema.json" with { type: "json" };
import { dossierChoiceLabel } from "../src/lib/dossier-editor-labels.ts";

test("keuzelijsten uit databaseregels: elke waarde heeft een Nederlands label", () => {
  const fields: [string, string, string][] = [
    ["social", "social_posts", "post_type"], ["social", "social_posts", "status"],
    ["campaign", "campaigns", "campaign_type"], ["campaign", "campaigns", "status"], ["campaign", "campaigns", "reporting_status"],
    ["partner", "partners", "partner_type"], ["partner", "partners", "status"],
    ["community", "community_people", "status"], ["community", "community_people", "onboarding_status"],
  ];
  const all = schema as Record<string, Record<string, { name: string; options: string[] }[]>>;
  for (const [kind, table, field] of fields) {
    const options = all[kind][table].find(entry => entry.name === field)!.options;
    assert.ok(options.length > 1, `${table}.${field} is een keuzelijst`);
    for (const value of options) {
      const label = dossierChoiceLabel(value, table, field);
      assert.notEqual(label, value.replaceAll("_", " "), `${table}.${field}.${value} heeft een label`);
    }
  }
});

test("labels per veld gaan voor algemene labels", () => {
  assert.equal(dossierChoiceLabel("stream", "campaigns", "campaign_type"), "Stream");
  assert.equal(dossierChoiceLabel("stream"), "Streamer/content creator", "agendasoort blijft ongewijzigd");
  assert.equal(dossierChoiceLabel("copy_needed", "social_posts", "status"), "Copy nodig");
  assert.equal(dossierChoiceLabel("todo"), "Te doen");
});
