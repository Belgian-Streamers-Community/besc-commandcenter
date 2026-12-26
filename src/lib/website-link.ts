/**
 * Klikbare links naar de website. De geregistreerde sitehost (publication_sites.host) is een vaste
 * interne sleutel: beeldverwijzingen en vrijgaven hangen eraan en blijven die gebruiken.
 * BESC_WEBSITE_LINK_ORIGIN bepaalt enkel het adres dat mensen openen; leeg = de geregistreerde host.
 */
export const registeredSiteHost="website-dev.belgianstreamerscommunity.be";

export function websiteOrigin(host:string,configured=process.env.BESC_WEBSITE_LINK_ORIGIN):string{
 try{
  const url=new URL(configured??"");
  if(url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&url.pathname==="/"&&!url.search&&!url.hash)return url.origin;
 }catch{/* leeg of ongeldig: de geregistreerde host */}
 return `https://${host}`;
}

/** Zet een eerder bewaarde link naar de geregistreerde site om naar het adres dat bezoekers gebruiken. */
export function websiteLink(value:string|null|undefined,configured=process.env.BESC_WEBSITE_LINK_ORIGIN):string|null{
 if(!value)return null;
 try{
  const url=new URL(value);
  if(url.protocol!=="https:"||url.host!==registeredSiteHost)return value;
  return websiteOrigin(url.host,configured)+url.pathname+url.search+url.hash;
 }catch{return value;}
}
