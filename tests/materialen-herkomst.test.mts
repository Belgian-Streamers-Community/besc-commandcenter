// Materialen & resources: herkomst, bruikleenperiode en reserveringen voor campagnes en livestreams
// (besluit Linda 22/12/2026). De databaseregels zelf zitten in 20261222120000_materialen_herkomst.sql.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assetAcquisitions,assetFieldVisible,assetStorageValues,materialBlocked,materialPeriod} from "../src/lib/asset-followup.ts";
import {assetStatuses} from "../src/lib/asset-bulk.ts";
const schema=JSON.parse(readFileSync("src/lib/dossier-editor-schema.json","utf8")) as Record<string,Record<string,{name:string}[]>>;

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;

test("BESC leent zelf niets uit: geen status Uitgeleend, wel Teruggegeven",()=>{
 assert.equal("loaned" in assetStatuses,false);
 assert.equal(assetStatuses.returned_to_owner,"Teruggegeven");
 assert.deepEqual(Object.keys(assetAcquisitions),["purchased","gifted","borrowed_crew","borrowed_lender","borrowed_partner"]);
});

test("Velden per herkomst: aankoop, eigenaar en bruikleenperiode",()=>{
 const purchased={acquisition_type:"purchased"},crew={acquisition_type:"borrowed_crew"},lender={acquisition_type:"borrowed_lender"},gifted={acquisition_type:"gifted"};
 assert.equal(assetFieldVisible("purchase_expense_id",purchased),true);
 assert.equal(assetFieldVisible("purchase_value",lender),false);
 assert.equal(assetFieldVisible("owner_person_id",crew),true);
 assert.equal(assetFieldVisible("owner_person_id",lender),false);
 assert.equal(assetFieldVisible("owner_partner_id",lender),true);
 assert.equal(assetFieldVisible("owner_partner_id",gifted),true);
 assert.equal(assetFieldVisible("available_until",crew),true);
 assert.equal(assetFieldVisible("available_until",purchased),false);
 assert.equal(assetFieldVisible("holder_person_id",lender),true);
 const stored=assetStorageValues({acquisition_type:"borrowed_partner",owner_partner_id:id(1),owner_person_id:id(2),purchase_value:10,available_until:"2027-01-31",holder_person_id:id(3)});
 assert.equal(stored.owner_person_id,null);assert.equal(stored.purchase_value,null);
 assert.equal(stored.owner_partner_id,id(1));assert.equal(stored.available_until,"2027-01-31");assert.equal(stored.holder_person_id,id(3));
 // Onbekende herkomst (oude gegevens) wordt niet stilzwijgend leeggemaakt.
 assert.equal(assetStorageValues({acquisition_type:null,purchase_value:5}).purchase_value,5);
});

test("Kiezer weigert reserveringen buiten de bruikleenperiode",()=>{
 const calendar={id:id(1),unavailable:false,repair:false,availableFrom:"2027-01-10",availableUntil:"2027-01-20",bookings:[]};
 const inside={start:Date.parse("2027-01-20T18:00:00Z"),end:Date.parse("2027-01-20T22:00:00Z")};
 const after={start:Date.parse("2027-01-21T18:00:00Z"),end:Date.parse("2027-01-21T22:00:00Z")};
 const before={start:Date.parse("2027-01-09T10:00:00Z"),end:Date.parse("2027-01-09T12:00:00Z")};
 assert.equal(materialBlocked(calendar,inside,"content_materials",id(9)),null);
 assert.equal(materialBlocked(calendar,after,"content_materials",id(9)),"Buiten bruikleenperiode");
 assert.equal(materialBlocked(calendar,before,"campaign_materials",id(9)),"Buiten bruikleenperiode");
});

test("Periode: campagne valt terug op haar looptijd, een livestream niet",()=>{
 const campaign=materialPeriod("campaign_materials",{},{start_date:"2027-02-05",end_date:"2027-02-07"});
 assert.ok(campaign.start!==null&&campaign.end!==null&&campaign.end>campaign.start);
 const live=materialPeriod("content_materials",{},{start_date:"2027-02-05",end_date:"2027-02-07"});
 assert.deepEqual(live,{start:null,end:null});
 const liveWithTimes=materialPeriod("content_materials",{starts_at:"2027-02-10T18:00:00.000Z",ends_at:"2027-02-10T22:00:00.000Z"},{});
 assert.equal(liveWithTimes.start,Date.parse("2027-02-10T18:00:00.000Z"));
});

test("Editor: herkomstvelden op de fiche, reserveringen bij campagne en content",()=>{
 const asset=schema.asset.assets.map(field=>field.name);
 for(const field of ["holder_person_id","owner_partner_id","purchase_expense_id","available_from","available_until"])assert.ok(asset.includes(field),field);
 assert.deepEqual(schema.campaign.campaign_materials.map(field=>field.name),["asset_id","name","starts_at","ends_at","status","notes"]);
 assert.deepEqual(schema.content.content_materials.map(field=>field.name),["asset_id","name","starts_at","ends_at","status","notes"]);
 assert.match(readFileSync("src/lib/dossier-editor-catalog.ts","utf8"),/collection\("campaign_materials","Materiaalreserveringen","materialen"/);
});

test("Migratie: Uitgeleend weg, eigenaar verplicht bij bruikleen, bezetting over alle soorten",()=>{
 const sql=readFileSync("supabase/migrations/20261222120000_materialen_herkomst.sql","utf8");
 assert.match(sql,/update public\.assets set status='active' where status='loaned'/);
 assert.doesNotMatch(sql.split("-- 2.")[1]??"",/'loaned'/);
 assert.match(sql,/asset_owner_person_required/);assert.match(sql,/asset_owner_partner_required/);
 assert.match(sql,/asset_outside_loan_period/);
 for(const table of ["event_materials","project_materials","campaign_materials","content_materials"])assert.match(sql,new RegExp(`'${table}'`));
 assert.match(sql,/alter table public\.campaign_materials enable row level security/);
 assert.match(sql,/alter table public\.content_materials enable row level security/);
});
