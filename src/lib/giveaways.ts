/** Give-aways: één voorraadlijst met uitreikingen. Codes komen nooit in deze gegevens voor. */
export const giveawayItemTypes={physical:"Fysiek item",game_key:"Gamekey",software_key:"Softwaresleutel",gift_card:"Cadeaubon"} as const;
export const giveawayItemStatuses={expected:"Verwacht",in_stock:"In voorraad",archived:"Gearchiveerd"} as const;
export const giveawaySources={sponsor:"Gekregen van sponsor",purchased:"Zelf aangekocht"} as const;
export const giveawayAwardStatuses={reserved:"Voorzien",winner_known:"Winnaar bekend",handed_over:"Afgegeven",shipped:"Verzonden",distributed:"Uitgedeeld zonder winnaar",cancelled:"Vervallen"} as const;
export const giveawayPlatforms=["Steam","Epic Games","GOG","EA app","Ubisoft Connect","Battle.net","Xbox","PlayStation","Nintendo","Google Play","Apple","Twitch","Discord","Amazon","bol","Coolblue","Microsoft"];

export type GiveawayItem={
 id:string;name:string;item_type:keyof typeof giveawayItemTypes;platform:string|null;status:keyof typeof giveawayItemStatuses;
 quantity:number;unit_cost:number|string|null;source:keyof typeof giveawaySources;sponsor_partner_id:string|null;purchase_expense_id:string|null;
 received_on:string|null;valid_until:string|null;location:string|null;
 sponsor?:{name:string|null}|null;expense?:{title:string|null}|null;holder?:{display_name:string|null}|null;
};
export type GiveawayStock={item_id:string;allocated:number;delivered:number;codes_total:number;codes_free:number};
export const noGiveawayStock:Omit<GiveawayStock,"item_id">={allocated:0,delivered:0,codes_total:0,codes_free:0};

export function giveawayStockMap(rows:unknown):Map<string,GiveawayStock>{
 return new Map((Array.isArray(rows)?rows:[]).map(row=>[String(row.item_id),{item_id:String(row.item_id),allocated:Number(row.allocated),delivered:Number(row.delivered),codes_total:Number(row.codes_total),codes_free:Number(row.codes_free)}]));
}
/** Nog vrij om te voorzien of weg te geven. Een gearchiveerd item is niet meer beschikbaar. */
export function giveawayAvailable(item:Pick<GiveawayItem,"quantity"|"status">,stock:Pick<GiveawayStock,"allocated">=noGiveawayStock){
 return item.status==="archived"?0:Math.max(0,item.quantity-stock.allocated);
}
const cents=(value:number|string|null)=>value===null||value===""?null:Math.round(Number(value)*100);
export type GiveawayTotals={items:number;received:number;receivedValue:number;delivered:number;deliveredValue:number;available:number;availableValue:number;withoutValue:number};
export function giveawayTotals(items:GiveawayItem[],stock:Map<string,GiveawayStock>):GiveawayTotals{
 const total={items:0,received:0,receivedValue:0,delivered:0,deliveredValue:0,available:0,availableValue:0,withoutValue:0};
 for(const item of items){
  const row=stock.get(item.id)??noGiveawayStock,value=cents(item.unit_cost),received=item.status==="expected"?0:item.quantity,available=item.status==="expected"?0:giveawayAvailable(item,row);
  total.items++;total.received+=received;total.delivered+=row.delivered;total.available+=available;
  if(value===null)total.withoutValue++;
  else{total.receivedValue+=received*value;total.deliveredValue+=row.delivered*value;total.availableValue+=available*value;}
 }
 total.receivedValue/=100;total.deliveredValue/=100;total.availableValue/=100;
 return total;
}
export function giveawayPerSponsor(items:GiveawayItem[],stock:Map<string,GiveawayStock>){
 const groups=new Map<string,GiveawayItem[]>();
 for(const item of items)if(item.source==="sponsor"){const key=item.sponsor_partner_id??"";groups.set(key,[...(groups.get(key)??[]),item]);}
 return [...groups].map(([id,rows])=>({id:id||null,name:rows[0].sponsor?.name??"Sponsor niet meer beschikbaar",totals:giveawayTotals(rows,stock)})).sort((a,b)=>a.name.localeCompare(b.name,"nl-BE"));
}
/** Vergelijkt kalenderdagen; `today` is de datum in Europe/Brussels (JJJJ-MM-DD). */
export function giveawayExpiry(validUntil:string|null,today:string):"expired"|"soon"|null{
 if(!validUntil)return null;
 const days=Math.round((Date.parse(validUntil.slice(0,10))-Date.parse(today))/86400000);
 return days<0?"expired":days<=30?"soon":null;
}
/** Winnaar meldde zich niet op tijd: alleen een signaal, er vervalt niets. */
export function giveawayClaimOverdue(award:{status:string;claim_until:string|null},linked:boolean,today:string){return Boolean(award.claim_until)&&!linked&&["reserved","winner_known"].includes(award.status)&&award.claim_until!.slice(0,10)<today;}
export function brusselsToday(now=new Date()){return new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Brussels"}).format(now);}
export function giveawayFieldVisible(name:string,values:Record<string,unknown>){
 if(name==="sponsor_partner_id")return values.source==="sponsor";
 if(name==="purchase_expense_id")return values.source==="purchased";
 if(name==="platform")return values.item_type!=="physical";
 if(["holder_person_id","location"].includes(name))return !["game_key","software_key"].includes(String(values.item_type));
 return true;
}
export const giveawayErrors:Record<string,string>={
 giveaway_identity_changed:"De organisatie of maker van een give-away kan niet wijzigen.",
 giveaway_sponsor_required:"Kies van welke sponsor je dit item kreeg.",
 giveaway_sponsor_unavailable:"De gekozen sponsor is niet meer beschikbaar. Kies opnieuw.",
 giveaway_expense_unavailable:"De gekozen factuur of kost is niet meer beschikbaar. Kies opnieuw.",
 giveaway_person_unavailable:"De gekozen persoon is niet meer beschikbaar. Kies opnieuw.",
 giveaway_quantity_below_awards:"Er zijn al meer stuks voorzien of uitgereikt dan dit aantal.",
 giveaway_quantity_below_codes:"Er zijn al meer codes toegevoegd dan dit aantal.",
 giveaway_type_has_codes:"Dit item heeft codes. Verwijder eerst de vrije codes voordat je er een fysiek item van maakt.",
 giveaway_not_received:"Dit item staat nog op Verwacht. Zet het eerst op In voorraad voordat je het uitreikt.",
 giveaway_open_awards:"Er staan nog uitreikingen open. Rond die af of laat ze vervallen voordat je archiveert.",
 giveaway_item_in_use:"Dit item heeft uitreikingen of codes en blijft daarom bewaard. Archiveer het in plaats van het te verwijderen.",
 giveaway_codes_assigned:"Er is al een code getoond voor deze uitreiking. Maak die code eerst vrij op de fiche van het item.",
 giveaway_item_unavailable:"Dit give-awayitem is niet meer beschikbaar. Kies een ander item.",
 giveaway_activity_unavailable:"Het gekozen event, project, de campagne of livestream is niet meer beschikbaar.",
 giveaway_winner_required:"Kies eerst wie de winnaar is en zet de uitreiking op Winnaar bekend.",
 giveaway_out_of_stock:"Er zijn niet genoeg stuks over van dit item. Verlaag het aantal of kies een ander item.",
 giveaway_no_access:"Je hebt geen bevoegdheid voor deze actie.",
 giveaway_type_without_codes:"Bij een fysiek item horen geen codes. Kies eerst Gamekey, Softwaresleutel of Cadeaubon als soort.",
 giveaway_codes_invalid:"Vul minstens één code in, met één code per lijn en 3 tot 500 tekens per code.",
 giveaway_codes_duplicate:"Een van deze codes staat al bij dit item.",
 giveaway_codes_exceed_quantity:"Er zijn meer codes dan stuks. Verhoog eerst het aantal van dit item.",
 giveaway_codes_insufficient:"Er zijn niet genoeg vrije codes voor deze uitreiking. Voeg eerst codes toe.",
 giveaway_no_codes_assigned:"Er is geen code toegewezen aan deze uitreiking.",
 giveaway_code_released:"De code is al vrijgegeven aan de winnaar. Trek eerst de vrijgave in, als hij de code nog niet bekeken heeft.",
 giveaway_code_opened:"De winnaar heeft de code al bekeken. De vrijgave kan niet meer ingetrokken worden.",
 giveaway_code_not_released:"Deze code is niet vrijgegeven.",
 giveaway_ticket_linked:"Deze uitreiking is al aan een ticket gekoppeld. Koppel ze eerst los in het ticket.",
 giveaway_ticket_not_linked:"Deze uitreiking is niet aan dit ticket gekoppeld.",
 giveaway_ticket_unavailable:"Dit ticket is niet beschikbaar.",
 giveaway_ticket_closed:"Dit ticket is gesloten. Heropenen kan niet; vraag de melder om een nieuw ticket.",
 giveaway_award_not_open:"Deze uitreiking is al afgerond of vervallen.",
 giveaway_person_missing:"Dit account heeft geen (of meer dan één) persoonsfiche. Maak of controleer die eerst bij Community, met het account gekoppeld.",
 giveaway_winner_differs:"Bij deze uitreiking staat al een andere winnaar.",
 giveaway_awards_one_activity:"Koppel een uitreiking aan hoogstens één event, campagne, project of livestream.",
};
