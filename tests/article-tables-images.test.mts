import assert from 'node:assert/strict';
import test,{before,after} from 'node:test';
import { f1Database,j } from './helpers/f1-database.mts';
import { f1BodyFromText,safeF1Preview,f1PublicPayloadValid } from '../src/lib/f1-workflows.ts';
import { safePublicationHtml,f2BodySchema } from '../src/lib/f2-contract.ts';

const payload=(value:string,media:unknown[]=[])=>({title:'TESTFIXTURE — NIET PUBLICEREN',summary:'Uitsluitend synthetische proef',slug:'testfixture-niet-publiceren',locale:'nl-BE',body:{format:'sanitized_html',value},media});
const table='<h2>Vergelijking</h2><table><thead><tr><th>Model</th><th>Prijs</th></tr></thead><tbody><tr><td>Razer</td><td>€59</td></tr></tbody></table><p>[[beeld:2]]</p>';

test('tekstinvoer wordt tussenkopje, lijst, tabel en beeldmarkering zonder ruwe HTML',()=>{
 const html=f1BodyFromText('## Vergelijking\n\n| Model | Prijs |\n|---|---|\n| Razer | €59 |\n| **HyperX** | €65 |\n\n- eerste\n- tweede\n\n1. stap\n2. stap\n\n[[beeld:2]]\n\n### Detail\nGewone <script>tekst</script>\nnieuwe regel');
 assert.equal(html,'<h2>Vergelijking</h2><table><thead><tr><th>Model</th><th>Prijs</th></tr></thead><tbody><tr><td>Razer</td><td>€59</td></tr><tr><td><strong>HyperX</strong></td><td>€65</td></tr></tbody></table><ul><li>eerste</li><li>tweede</li></ul><ol><li>stap</li><li>stap</li></ol><p>[[beeld:2]]</p><h3>Detail</h3><p>Gewone &lt;script&gt;tekst&lt;/script&gt;<br>nieuwe regel</p>');
 assert.equal(safeF1Preview(html),html);
 assert.equal(f1PublicPayloadValid(payload(html),'news'),true);
 assert.equal(f1BodyFromText('| a | b |\n| c | d |'),'<table><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>');
 assert.equal(f1BodyFromText('Eerste alinea\r\n\r\nTweede'),'<p>Eerste alinea</p><p>Tweede</p>');
});

test('voorbeeld en websitecontract laten tabellen toe maar geen attributen, links of afbeeldingen',()=>{
 assert.equal(safePublicationHtml(table),table);
 assert.equal(f2BodySchema.safeParse({format:'sanitized_html',value:table}).success,true);
 for(const bad of ['<table style="x"><tr><td>a</td></tr></table>','<p><img src="https://example.invalid/a.png"></p>','<td onclick="x">a</td>','<h1>Titel</h1>','<a href="https://example.invalid">x</a>']){
  assert.equal(f2BodySchema.safeParse({format:'sanitized_html',value:bad}).success,false,bad);
  assert.notEqual(safeF1Preview(bad),bad,bad);
  assert.equal(f1PublicPayloadValid(payload(bad),'news'),false,bad);
 }
});

let f:Awaited<ReturnType<typeof f1Database>>;
before(async()=>{f=await f1Database();});after(async()=>{await f?.db.close();});
test('database aanvaardt tabellen en tussenkopjes en weigert al de rest',async()=>{
 await f.owner();
 const ok=await f.db.query<{p:unknown}>(`select private.f1_public_payload(${j(payload(table))},'news') p`);assert.equal(ok.rows.length,1);
 for(const bad of ['<table style="x"><tr><td>a</td></tr></table>','<p><img src="https://example.invalid/a.png"></p>','<h1>Titel</h1>','<td onclick="x">a</td>']){
  await assert.rejects(f.db.query(`select private.f1_public_payload(${j(payload(bad))},'news')`),/f1_public_html_unsafe/,bad);
 }
});
