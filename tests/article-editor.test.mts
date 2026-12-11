import assert from 'node:assert/strict';
import test,{before,after} from 'node:test';
import { f1Database,j } from './helpers/f1-database.mts';
import { articleFromEditor,editorFromArticle,safeArticleHtml } from '../src/lib/article-html.ts';
import { f1BodyFromText,f1PublicPayloadValid,safeF1Preview } from '../src/lib/f1-workflows.ts';
import { f2BodySchema } from '../src/lib/f2-contract.ts';

const host='https://website-dev.example.invalid/media/';
const m=(n:number)=>`${host}00000000-0000-4000-8000-00000000000${n}`;
const payload=(value:string)=>({title:'TESTFIXTURE — NIET PUBLICEREN',summary:'Synthetische proef',slug:'testfixture-editor',locale:'nl-BE',body:{format:'sanitized_html',value},media:[]});

test('tekstverwerker-HTML wordt veilige artikel-HTML met beelden als [[beeld:N]]',()=>{
 const html=`<h1>Titel</h1><p>Zie <a target="_blank" rel="noopener noreferrer nofollow" href="https://gamegear.be/x?a=1&amp;b=2">deze link</a>, <a href="javascript:alert(1)">deze niet</a> en <a href="http://oud.example">deze ook niet</a>.</p><img src="https://signed.example/x" data-media-url="${m(2)}" alt="Een microfoon" title="Foto: BESC"><table style="min-width:75px"><colgroup><col style="min-width:25px"></colgroup><tbody><tr><th colspan="1"><p>Model</p></th><th><p>Prijs</p></th></tr><tr><td><p>Razer</p><p>Mini</p></td><td><p>€59</p></td></tr></tbody></table><ul><li><p>een</p></li></ul><p></p><blockquote><p>citaat</p></blockquote><hr><p>slot<br class="ProseMirror-trailingBreak"></p><script>alert(1)</script>`;
 const r=articleFromEditor(html,{url:m(1),alt:'Omslag',credit:''});
 assert.deepEqual(r.errors,[]);
 assert.equal(r.body,'<h2>Titel</h2><p>Zie <a href="https://gamegear.be/x?a=1&amp;b=2">deze link</a>, deze niet en deze ook niet.</p><p>[[beeld:2]]</p><table><thead><tr><th>Model</th><th>Prijs</th></tr></thead><tbody><tr><td>Razer<br>Mini</td><td>€59</td></tr></tbody></table><ul><li>een</li></ul><p>citaat</p><p>slot</p>');
 assert.deepEqual(r.media,[{url:m(1),alt:'Omslag',credit:''},{url:m(2),alt:'Een microfoon',credit:'Foto: BESC'}]);
 assert.equal(safeArticleHtml(r.body),r.body);assert.equal(safeF1Preview(r.body),r.body);
 assert.equal(f2BodySchema.safeParse({format:'sanitized_html',value:r.body}).success,true);
 assert.equal(f1PublicPayloadValid({...payload(r.body),media:r.media},'news'),true);
});

test('heen en terug: opgeslagen artikel opent met de beelden op hun plaats',()=>{
 const media=[{url:m(1),alt:'Omslag',credit:''},{url:m(2),alt:'Tweede',credit:'BESC'},{url:m(3),alt:'Los beeld',credit:''}];
 const editor=editorFromArticle('<p>a</p><p>[[beeld:2]]</p><p>b</p><p>[[beeld:7]]</p>',media,url=>url.replace(host,'https://voorbeeld/'));
 assert.equal(editor,`<img src="https://voorbeeld/00000000-0000-4000-8000-000000000003" data-media-url="${m(3)}" alt="Los beeld" title=""><p>a</p><img src="https://voorbeeld/00000000-0000-4000-8000-000000000002" data-media-url="${m(2)}" alt="Tweede" title="BESC"><p>b</p>`);
 const back=articleFromEditor(editor,media[0]);
 assert.equal(back.body,'<p>[[beeld:2]]</p><p>a</p><p>[[beeld:3]]</p><p>b</p>');
 assert.deepEqual(back.media.map(x=>x.alt),['Omslag','Los beeld','Tweede']);
});

test('beelden zonder beschrijving of in een tabel worden geweigerd',()=>{
 assert.match(articleFromEditor(`<img data-media-url="${m(1)}" src="x" alt="">`,null).errors[0],/beschrijving/);
 const t=articleFromEditor(`<table><tbody><tr><td><img data-media-url="${m(1)}" src="x" alt="Goed"></td></tr></tbody></table>`,null);
 assert.match(t.errors[0],/tabel/);assert.doesNotMatch(t.body,/beeld:/);
});

test('links: enkel https zonder extra attributen, ook vanuit het tekstformulier',()=>{
 assert.equal(f1BodyFromText('Lees [de gids](https://besc.example/gids?a=1&b=2) en [slecht](javascript:alert(1)).'),'<p>Lees <a href="https://besc.example/gids?a=1&amp;b=2">de gids</a> en [slecht](javascript:alert(1)).</p>');
 for(const bad of ['<a href="http://x.example">x</a>','<a href="https://x.example" target="_blank">x</a>','<a>x</a>','<a href="javascript:alert(1)">x</a>','<a href="/intern">x</a>']){
  assert.equal(f2BodySchema.safeParse({format:'sanitized_html',value:bad}).success,false,bad);
  assert.equal(f1PublicPayloadValid(payload(bad),'news'),false,bad);
 }
});

let f:Awaited<ReturnType<typeof f1Database>>;
before(async()=>{f=await f1Database();});after(async()=>{await f?.db.close();});
test('database aanvaardt https-links en weigert andere links',async()=>{
 await f.owner();
 await f.db.query(`select private.f1_public_payload(${j(payload('<p><a href="https://gamegear.be/x?a=1&amp;b=2">x</a></p>'))},'news')`);
 for(const bad of ['<a href="http://x.example">x</a>','<a href="https://x.example" target="_blank">x</a>','<a>x</a>','<a href="javascript:alert(1)">x</a>','<a href="https://x.example" onclick="x">x</a>','<a href="https://a.example/"onmouseover="x">x</a>']){
  await assert.rejects(f.db.query(`select private.f1_public_payload(${j(payload(bad))},'news')`),/f1_public_html_unsafe/,bad);
 }
});
