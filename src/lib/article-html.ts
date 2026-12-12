import sanitizeHtml from "sanitize-html";

/**
 * Eén bron voor de HTML die een website-artikel mag bevatten.
 * Dezelfde regel staat in de database (private.f1_public_payload) en in de website (src/lib/contract.ts).
 * Enkel kale tags; links alleen als <a href="https://...">; geen afbeeldingen in de HTML zelf.
 * Beelden staan in payload.media en komen op hun plaats via een alinea [[beeld:N]].
 */
export const ARTICLE_TAGS=["p","strong","em","ul","ol","li","br","h2","h3","table","caption","thead","tbody","tr","th","td","a"] as const;
export const ARTICLE_HTTPS=/^https:\/\/[^\s"<>]+$/i;
export const articleTagPattern=new RegExp(`</?(?:${ARTICLE_TAGS.filter(t=>t!=="a").join("|")})\\s*/?>|<a href="https://[^"<>\\s]+">|</a>`,"gi");

const linkTransform=(_tag:string,attribs:sanitizeHtml.Attributes):sanitizeHtml.Tag=>ARTICLE_HTTPS.test(attribs.href??"")?{tagName:"a",attribs:{href:attribs.href??""}}:{tagName:"span",attribs:{}};
const base:sanitizeHtml.IOptions={allowedTags:[...ARTICLE_TAGS],allowedAttributes:{a:["href"]},allowedSchemes:["https"],allowProtocolRelative:false,disallowedTagsMode:"discard",transformTags:{a:linkTransform}};
const editor:sanitizeHtml.IOptions={...base,transformTags:{a:linkTransform,h1:"h2",h4:"h3",h5:"h3",h6:"h3",b:"strong",i:"em"},nonTextTags:["style","script","textarea","option","noscript","colgroup"]};

export function cleanArticleHtml(value:string){return sanitizeHtml(value,base).replaceAll("<br />","<br>");}
/** Geeft de tekst ongewijzigd terug als ze al veilig is, anders de opgeschoonde versie. */
export function safeArticleHtml(value:string){const clean=cleanArticleHtml(value);return clean===value.replaceAll("&#39;","'").replaceAll("&quot;",'"')?value:clean;}

export type ArticleImage={url:string;alt:string;credit:string};
const decode=(v:string)=>v.replaceAll("&quot;",'"').replaceAll("&#39;","'").replaceAll("&lt;","<").replaceAll("&gt;",">").replaceAll("&amp;","&");
const escapeAttr=(v:string)=>v.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const attr=(tag:string,name:string)=>{const m=new RegExp(`\\s${name}="([^"]*)"`,"i").exec(tag);return m?decode(m[1]):"";};
const marker=/<p>\s*\[\[beeld:(\d{1,2})\]\]\s*<\/p>/gi;

/**
 * Zet de HTML van de tekstverwerker om naar veilige artikel-HTML.
 * Elk beeld (img met data-media-url) wordt een alinea [[beeld:N]]; het omslagbeeld is altijd beeld 1.
 */
export function articleFromEditor(html:string,cover:ArticleImage|null):{body:string;media:ArticleImage[];errors:string[]}{
 const media:ArticleImage[]=cover?[cover]:[];const errors:string[]=[];
 let s=html.replace(/<img\b[^>]*>/gi,tag=>{
  const url=attr(tag,"data-media-url");if(!url)return "";
  let index=media.findIndex(m=>m.url===url);
  if(index<0){media.push({url,alt:attr(tag,"alt").trim(),credit:attr(tag,"title").trim()});index=media.length-1;}
  return `<p>[[beeld:${index+1}]]</p>`;
 });
 s=sanitizeHtml(s,editor).replaceAll("<br />","<br>");
 // Beelden in een tabel kan de website niet tonen.
 s=s.replace(/<table>[\s\S]*?<\/table>/g,table=>{if(/\[\[beeld:\d+\]\]/.test(table)){errors.push("Een beeld in een tabel wordt niet ondersteund. Zet het beeld boven of onder de tabel.");return table.replace(/<p>\s*\[\[beeld:\d+\]\]\s*<\/p>|\[\[beeld:\d+\]\]/g,"");}return table;});
 // De tekstverwerker zet in cellen en lijstpunten een alinea; de website heeft die niet nodig.
 s=s.replace(/<(th|td|li)>([\s\S]*?)<\/\1>/g,(_m,tag:string,inner:string)=>`<${tag}>${inner.replace(/<\/p>\s*<p>/g,"<br>").replace(/<\/?p>/g,"")}</${tag}>`);
 // Een eerste rij met enkel koppen wordt de tabelkop.
 s=s.replace(/<table>\s*<tbody>\s*(<tr>(?:(?!<\/tr>)[\s\S])*<\/tr>)/g,(whole,row:string)=>/<td>/.test(row)?whole:`<table><thead>${row}</thead><tbody>`);
 s=s.replace(/<tbody>\s*<\/tbody>/g,"").replace(/<p>(?:\s|<br>|&nbsp;)*<\/p>/g,"").replace(/<a href="[^"]*">\s*<\/a>/g,"").replace(/(?:<br>)+(<\/(?:p|li|th|td)>)/g,"$1").trim();
 s=cleanArticleHtml(s);
 media.forEach((m,i)=>{if(m.alt.length<2)errors.push(`Geef beeld ${i+1} een korte beschrijving (alt-tekst).`);if(m.alt.length>500||m.credit.length>500)errors.push(`De beschrijving of credit van beeld ${i+1} is te lang.`);});
 if(media.length>10)errors.push("Een artikel kan maximaal 10 beelden hebben.");
 if(s.length>32000)errors.push("De tekst is te lang (maximaal 32.000 tekens HTML).");
 return {body:s,media,errors};
}

/**
 * Zet opgeslagen artikel-HTML om naar HTML voor de tekstverwerker.
 * [[beeld:N]] wordt het beeld zelf; beelden die nergens in de tekst staan (behalve beeld 1, de omslag) komen bovenaan.
 */
export function editorFromArticle(body:string,media:ArticleImage[],preview:(url:string)=>string=url=>url){
 const img=(m:ArticleImage)=>`<img src="${escapeAttr(preview(m.url))}" data-media-url="${escapeAttr(m.url)}" alt="${escapeAttr(m.alt)}" title="${escapeAttr(m.credit)}">`;
 const used=new Set<number>();
 const html=body.replace(marker,(whole,n:string)=>{const item=media[Number(n)-1];if(!item)return "";used.add(Number(n));return img(item);});
 const loose=media.map((m,i)=>({m,n:i+1})).filter(({n})=>n>1&&!used.has(n)).map(({m})=>img(m)).join("");
 return loose+html;
}
