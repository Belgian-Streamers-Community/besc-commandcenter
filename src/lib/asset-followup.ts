import {localDateTimeToIso} from "./format.ts";
// Herkomst (besluit Linda 22/12/2026): BESC leent zelf niets uit; materiaal is eigendom van BESC of in bruikleen.
export const assetAcquisitions={purchased:"Eigendom BESC · aangekocht",gifted:"Eigendom BESC · geschonken",borrowed_crew:"Bruikleen · crewlid",borrowed_lender:"Bruikleen · uitleendienst",borrowed_partner:"Bruikleen · sponsor/partner"} as const;
export const assetBorrowed=["borrowed_crew","borrowed_lender","borrowed_partner"];
export const assetTypes:Record<string,string>={equipment:"Materiaal",computer:"Computer",streaming:"Streamingmateriaal",furniture:"Meubilair",software:"Software / licentie",vehicle:"Voertuig",other:"Overige"};
export function assetHasPurchaseFields(values:Record<string,unknown>){return values.acquisition_type==="purchased";}
/** Welke velden horen bij de gekozen herkomst (zelfde regels als de databasetrigger). */
export function assetFieldVisible(name:string,values:Record<string,unknown>){
 const origin=String(values.acquisition_type??"");
 if(["acquired_date","purchase_value","current_value","purchase_expense_id"].includes(name))return origin==="purchased";
 if(name==="owner_person_id")return origin==="borrowed_crew";
 if(name==="owner_partner_id")return ["gifted","borrowed_lender","borrowed_partner"].includes(origin);
 if(["available_from","available_until"].includes(name))return assetBorrowed.includes(origin);
 return true;
}
export function assetStorageValues(values:Record<string,unknown>){
 // Een ingevulde herkomst wist de velden die er niet bij horen, zoals de database dat ook doet.
 if(!values.acquisition_type)return values;
 const cleared=Object.fromEntries(["acquired_date","purchase_value","current_value","purchase_expense_id","owner_person_id","owner_partner_id","available_from","available_until"].filter(name=>!assetFieldVisible(name,values)).map(name=>[name,null]));
 return {...values,...cleared};
}
export type AssetUse={id:string;event_id:string;name:string;status:string;pickup_at:string|null;return_at:string|null;events:{title:string;status:string;start_at:string|null;end_at:string|null;start_date:string|null;end_date:string|null}|null};
export type AssetRepair={id:string;title:string;status:string;due_at:string|null};
export type AssetProjectUse={id:string;project_id:string;name:string;status:string;starts_at:string|null;ends_at:string|null;projects:{title:string;start_date:string|null;due_date:string|null}|null};
export type AssetCampaignUse={id:string;campaign_id:string;name:string;status:string;starts_at:string|null;ends_at:string|null;campaigns:{title:string;start_date:string|null;end_date:string|null}|null};
export type AssetContentUse={id:string;content_id:string;name:string;status:string;starts_at:string|null;ends_at:string|null;content_items:{title:string;content_type:string|null}|null};
export type AssetFollowup={uses:AssetUse[];repairs:AssetRepair[];projectUses?:AssetProjectUse[];campaignUses?:AssetCampaignUse[];contentUses?:AssetContentUse[]};
export function openAssetRepairs(rows:AssetRepair[]){return rows.filter(row=>!["done","cancelled","archived"].includes(row.status));}
export function assetUsePeriod(row:AssetUse){return {start:row.pickup_at??row.events?.start_at??row.events?.start_date??null,end:row.return_at??row.events?.end_at??row.events?.end_date??null};}
export function activeAssetUses(rows:AssetUse[],now=Date.now()){
 return rows.filter(row=>{
  if(!row.events||["cancelled","archived"].includes(row.events.status)||["cancelled","returned"].includes(row.status))return false;
  if(row.status==="in_use")return true;
  const {start,end}=assetUsePeriod(row);
  // An incomplete reservation is displayed, never guessed to be current use.
  return Boolean(start&&end&&Date.parse(start)<=now&&now<=Date.parse(end));
 });
}

export type AssetBooking={table:string;id:string;start:string|null;end:string|null};
export type AssetCalendar={id:string;asOf?:string;unavailable:boolean;repair:boolean;availableFrom?:string|null;availableUntil?:string|null;bookings:AssetBooking[]};
export const assetReservationTables=["event_materials","project_materials","campaign_materials","content_materials"];
export function materialPeriod(table:string,values:Record<string,unknown>,root:Record<string,unknown>){
 const isEvent=table==="event_materials";
 // Livestreams en andere content hebben geen eigen periode: begin en einde komen uit de reservering.
 const parent=table==="content_materials"?{}:root;
 const start=String(values[isEvent?"pickup_at":"starts_at"]??parent.start_at??parent.start_date??"");
 const end=String(values[isEvent?"return_at":"ends_at"]??parent.end_at??parent[isEvent||table==="campaign_materials"?"end_date":"due_date"]??"");
 // Whole end dates include that day; timestamp ends are exclusive.
 const startMoment=start.includes("T")?start:start?localDateTimeToIso(start+"T00:00"):null;
 const nextDay=end&&!end.includes("T")?new Date(Date.parse(end)+86400000).toISOString().slice(0,10):null;
 const endMoment=end.includes("T")?end:nextDay?localDateTimeToIso(nextDay+"T00:00"):null;
 return {start:startMoment?Date.parse(startMoment):null,end:endMoment?Date.parse(endMoment):null};
}
export function materialBlocked(calendar:AssetCalendar|undefined,period:{start:number|null;end:number|null},table:string,rowId:string){
 if(!calendar)return null;
 if(calendar.unavailable)return "Buiten dienst";
 if(calendar.repair)return "In herstelling";
 const dayStart=(day:string)=>{const iso=localDateTimeToIso(day.slice(0,10)+"T00:00");return iso?Date.parse(iso):null;};
 // Einddag inbegrepen: de bruikleen loopt tot het begin van de volgende dag (Brusselse tijd).
 const loanStart=calendar.availableFrom?dayStart(calendar.availableFrom):null;
 const loanEnd=calendar.availableUntil?dayStart(new Date(Date.parse(calendar.availableUntil.slice(0,10))+86400000).toISOString()):null;
 if((loanStart!==null&&period.start!==null&&period.start<loanStart)||(loanEnd!==null&&period.end!==null&&period.end>loanEnd))return "Buiten bruikleenperiode";
 if(calendar.bookings.some(b=>!(b.table===table&&b.id===rowId)&&(period.start===null||period.end===null||!b.start||!b.end||Date.parse(b.start)<period.end&&period.start<Date.parse(b.end))))return "Gereserveerd";
 return null;
}
