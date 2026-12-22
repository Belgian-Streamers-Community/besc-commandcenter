// Give-aways: voorraad, waarde en editorregels (besluit Linda 22/12/2026).
// De databankregels worden echt getest in tests/giveaways-native.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {giveawayAvailable,giveawayClaimOverdue,giveawayErrors,giveawayExpiry,giveawayFieldVisible,giveawayPerSponsor,giveawayStockMap,giveawayTotals,type GiveawayItem} from "../src/lib/giveaways.ts";
import {auditOperationLabel} from "../src/lib/audit.ts";
import {editorLoader} from "./helpers/editor-loader.mts";

type EditorRecord=Record<string,unknown>;
const load=editorLoader();
const {validateEditorIssues}=load("src/lib/dossier-editor-draft.ts") as {validateEditorIssues:(bundle:unknown)=>{message:string;field?:string}[]};
const {dossierStorageFeedback}=load("src/lib/dossier-editor-feedback.ts") as {dossierStorageFeedback:(error:unknown,bundle:unknown)=>{message:string}};
const {dossierEditorCatalog}=load("src/lib/dossier-editor-catalog.ts") as {dossierEditorCatalog:Record<string,{table:string;fields:string[];collections:{table:string;fields:string[]}[]}>};

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const item=(values:Partial<GiveawayItem>):GiveawayItem=>({id:id(1),name:"Item",item_type:"physical",platform:null,status:"in_stock",quantity:1,unit_cost:null,source:"sponsor",sponsor_partner_id:id(90),purchase_expense_id:null,received_on:null,valid_until:null,location:null,sponsor:{name:"Alfa"},...values});
const bundle=(values:EditorRecord,parts:EditorRecord[]=[])=>({kind:"giveaway",root:{id:id(1),new:true,base:null,values:{name:"Item",item_type:"physical",status:"in_stock",quantity:1,...values}},parts:parts.map((part,index)=>({collection:"giveaway_awards",id:id(50+index),new:true,base:null,values:{quantity:1,status:"reserved",...part}}))});

test("voorraad en waarde: verwacht telt niet als ontvangen, archief is niet vrij",()=>{
 const items=[item({id:id(1),quantity:10,unit_cost:"0.10"}),item({id:id(2),quantity:5,unit_cost:20,status:"expected"}),item({id:id(3),quantity:4,unit_cost:null}),item({id:id(4),quantity:3,unit_cost:7,status:"archived"})];
 const stock=giveawayStockMap([{item_id:id(1),allocated:"4",delivered:3,codes_total:0,codes_free:0},{item_id:id(4),allocated:2,delivered:2,codes_total:0,codes_free:0}]);
 assert.equal(giveawayAvailable(items[0],stock.get(id(1))),6);assert.equal(giveawayAvailable(items[3],stock.get(id(4))),0);
 assert.deepEqual(giveawayTotals(items,stock),{items:4,received:17,receivedValue:22,delivered:5,deliveredValue:14.3,available:10,availableValue:0.6,withoutValue:1});
});
test("overzicht per sponsor laat eigen aankopen weg",()=>{
 const rows=giveawayPerSponsor([item({id:id(1),sponsor_partner_id:id(91),sponsor:{name:"Zeta"},unit_cost:5}),item({id:id(2),unit_cost:2,quantity:2}),item({id:id(3),source:"purchased",sponsor_partner_id:null,sponsor:null})],giveawayStockMap(null));
 assert.deepEqual(rows.map(row=>[row.name,row.totals.receivedValue]),[["Alfa",4],["Zeta",5]]);
});
test("vervaldatum: vandaag is nog geldig",()=>{
 assert.equal(giveawayExpiry("2026-12-22","2026-12-22"),"soon");assert.equal(giveawayExpiry("2026-12-21","2026-12-22"),"expired");assert.equal(giveawayExpiry("2027-02-01","2026-12-22"),null);assert.equal(giveawayExpiry(null,"2026-12-22"),null);
});
test("melden tot is een signaal: niet op de dag zelf, niet na een ticket of uitreiking",()=>{
 const award={status:"reserved",claim_until:"2026-12-21"};
 assert.equal(giveawayClaimOverdue(award,false,"2026-12-22"),true);assert.equal(giveawayClaimOverdue(award,false,"2026-12-21"),false);
 assert.equal(giveawayClaimOverdue(award,true,"2026-12-22"),false);assert.equal(giveawayClaimOverdue({...award,status:"shipped"},false,"2026-12-22"),false);
 assert.equal(giveawayClaimOverdue({...award,claim_until:null},false,"2026-12-22"),false);
});
test("de code van een prijs gaat alleen via de afgeschermde functie naar de winnaar",()=>{
 const action=readFileSync("src/app/tickets/prize-actions.ts","utf8");assert.match(action,/web_ticket_prize_open/);assert.doesNotMatch(action,/console\.|redirect\(/);
 const migration=readFileSync("supabase/migrations/20261222180000_giveaways_tickets.sql","utf8");
 assert.match(migration,/t\.requester_user_id=uid and p\.account_user_id=uid/);assert.doesNotMatch(migration,/grant (?:insert|update|delete|all)[^;]*giveaway_award_tickets/);
});
test("velden volgen herkomst en soort",()=>{
 assert.equal(giveawayFieldVisible("sponsor_partner_id",{source:"sponsor"}),true);assert.equal(giveawayFieldVisible("purchase_expense_id",{source:"sponsor"}),false);
 assert.equal(giveawayFieldVisible("platform",{item_type:"physical"}),false);assert.equal(giveawayFieldVisible("platform",{item_type:"gift_card"}),true);
 assert.equal(giveawayFieldVisible("location",{item_type:"game_key"}),false);assert.equal(giveawayFieldVisible("location",{item_type:"gift_card"}),true);
});
test("editor: sponsor, winnaar en één activiteit",()=>{
 assert.equal(validateEditorIssues(bundle({source:"purchased"})).length,0);
 assert.equal(validateEditorIssues(bundle({source:"sponsor"}))[0].field,"sponsor_partner_id");
 assert.equal(validateEditorIssues(bundle({source:"purchased"},[{status:"shipped"}]))[0].field,"winner_person_id");
 assert.equal(validateEditorIssues(bundle({source:"purchased"},[{status:"distributed"}])).length,0);
 assert.match(validateEditorIssues(bundle({source:"purchased"},[{event_id:id(2),project_id:id(3)}]))[0].message,/hoogstens één/);
});
test("elke databankfout van give-aways heeft een Nederlandse uitleg",()=>{
 const sql=["20261222160000_giveaways_voorraad.sql","20261222180000_giveaways_tickets.sql"].map(file=>readFileSync(`supabase/migrations/${file}`,"utf8")).join("\n");
 const raised=[...new Set([...sql.matchAll(/raise exception '(giveaway_[a-z_]+)'/g)].map(match=>match[1]))].filter(name=>name!=="giveaway_unknown_operation");
 assert.ok(raised.length>20);
 for(const name of raised)assert.ok(giveawayErrors[name],name);
 assert.match(dossierStorageFeedback({code:"23514",message:"giveaway_out_of_stock"},bundle({})).message,/niet genoeg stuks/);
 assert.match(dossierStorageFeedback({code:"23514",message:'new row for relation "giveaway_awards" violates check constraint "giveaway_awards_one_activity"'},bundle({})).message,/hoogstens één/);
});
test("codes staan nooit in de editor, de historiek toont alleen de handeling",()=>{
 for(const config of Object.values(dossierEditorCatalog))for(const part of [config,...config.collections])if(part.table.startsWith("giveaway"))assert.equal(part.fields.some(field=>/code/.test(field)),false);
 for(const kind of ["event","campaign","project","content","giveaway"])assert.ok(dossierEditorCatalog[kind].collections.some(part=>part.table==="giveaway_awards"),kind);
 assert.equal(auditOperationLabel("giveaway_items",{operation:"codes.reveal"}),"Code getoond voor een winnaar");assert.equal(auditOperationLabel("events",{operation:"codes.reveal"}),null);
 const actions=readFileSync("src/app/app/giveaways/actions.ts","utf8");assert.doesNotMatch(actions,/console\./);assert.match(actions,/requirePermission\("manageOrganization"/);
});
