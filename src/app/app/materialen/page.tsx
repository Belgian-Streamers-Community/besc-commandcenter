import { dossierEditorGate } from "@/components/dossier-editor-gate";
import { AppShell } from "@/components/app-shell";
import { requireActiveMembership } from "@/lib/auth-context";
import { formatCurrency, formatDate } from "@/lib/format";
import { isManager } from "@/lib/permissions";
import {assetAcquisitions,type AssetCalendar} from "@/lib/asset-followup";
import {assetStatuses} from "@/lib/asset-bulk";
import {MaterialsInventory} from "@/components/materials-inventory";
import "./materials.css";

export default async function MaterialsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const unifiedEditor = await dossierEditorGate({kind:"asset",query:q});
  if (unifiedEditor) return unifiedEditor;

  const { supabase, membership } = await requireActiveMembership();
  const org = membership.organization_id;
  const [assetsResult,calendarResult] = await Promise.all([
    supabase.from("assets").select("*,holder:community_people!assets_holder_person_org_fk(display_name),owner_person:community_people!assets_owner_person_id_fkey(display_name),owner_partner:partners!assets_owner_partner_org_fk(name)").eq("organization_id", org).is("deleted_at", null).order("name"),
    supabase.rpc("asset_booking_calendar",{p_organization_id:org})
  ]);
  const rows = assetsResult.data ?? [];
  const calendar=(calendarResult.data??[]) as AssetCalendar[];
  const now=calendar[0]?.asOf?Date.parse(calendar[0].asOf):0;
  function planning(item:{id:string;status:string}){
    const entry=calendar.find(row=>row.id===item.id);
    if(calendarResult.error)return {relationLabel:"Planning niet beschikbaar",statusLabel:assetStatuses[item.status as keyof typeof assetStatuses]??item.status};
    const current=entry?.bookings.find(row=>(!row.start||Date.parse(row.start)<=now)&&(!row.end||now<Date.parse(row.end)));
    return {relationLabel:entry?.repair?"Open hersteltaak":current?"In gebruik bij "+({event_materials:"event",project_materials:"project",campaign_materials:"campagne",content_materials:"livestream/content"}[current.table]??"activiteit"):entry?.bookings.length?"Reservering gepland":"Geen reserveringen",statusLabel:entry?.repair?"In herstelling":current?"In gebruik":assetStatuses[item.status as keyof typeof assetStatuses]??item.status};
  }
  const canManage = isManager(membership);
  function originLabel(item:{acquisition_type:string|null;owner_person?:{display_name:string|null}|null;owner_partner?:{name:string|null}|null}){
    const origin=item.acquisition_type?assetAcquisitions[item.acquisition_type as keyof typeof assetAcquisitions]??item.acquisition_type:"Herkomst nog niet ingevuld";
    const owner=item.owner_person?.display_name||item.owner_partner?.name;
    return owner?`${origin} — ${owner}`:origin;
  }

  return (
    <AppShell active="Materialen & resources">
      <header className="topbar module-top">
        <div>
          <p>ORGANISATIE & INVENTARIS</p>
          <h1>Materialen & resources</h1>
        </div>
      </header>
      <div className="module-body">
        <p className="lead">
          Inventaris van alles wat BESC kan inzetten: eigen materiaal en toestellen in bruikleen
          van crewleden, uitleendiensten, sponsors of partners. BESC leent zelf niets uit.
          Reserveer materiaal voor events, projecten, campagnes en livestreams, zodat je ziet
          wat gebruikt is, wanneer iets bezet is en bij wie het ligt.
        </p>
        {calendarResult.error&&<p className="error-note">De materiaalplanning kon niet worden gecontroleerd. De inventaris blijft zichtbaar.</p>}
        {q.succes && <div className="success">De materialen- en resourceslijst is bijgewerkt.</div>}
        {q.fout && <div className="error-note">De actie is mislukt ({q.fout}).</div>}

        <section className="project-task-section">
          <div className="section-heading">
            <div>
              <span className="eyebrow">INVENTARIS</span>
              <h2>Materialen en resources</h2>
            </div>
            <span>{rows.length}</span>
          </div>
          {assetsResult.error?<p className="error-note" role="alert">De materiaallijst kon niet worden geladen. Probeer opnieuw.</p>:<MaterialsInventory canManage={canManage} rows={rows.map(item=>({id:item.id,name:item.name,asset_type:item.asset_type,status:item.status,location:item.location,serial_number:item.serial_number,document_url:item.document_url,ownerLabel:item.holder?.display_name||"Niet ingevuld",originLabel:originLabel(item),...planning(item),valueLabel:item.acquisition_type==="purchased"?formatCurrency(item.current_value??item.purchase_value):"Niet van toepassing",acquiredLabel:item.acquisition_type==="purchased"&&item.acquired_date?`Sinds ${formatDate(item.acquired_date)}`:item.available_until?`Terug tegen ${formatDate(item.available_until)}`:""}))}/>}
        </section>
      </div>
    </AppShell>
  );
}
