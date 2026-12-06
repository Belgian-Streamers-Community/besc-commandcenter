import {notFound} from "next/navigation";
import {AppShell} from "@/components/app-shell";
import {requirePermission} from "@/lib/auth-context";
import {changeStreamkit} from "./actions";
import {AutoRefresh} from "./auto-refresh";
import "./streamkit.css";

// Streamkit fase 1 — status van de mobiele streamkits. Alleen admins; onzichtbaar zolang BESC_STREAMKIT_ENABLED uit staat.
const errors:Record<string,string>={invalid_name:"Geef de kit een naam van 1 tot 80 tekens.",kit_unavailable:"Deze kit bestaat niet (meer) of is gearchiveerd.",unsupported_command:"Deze opdracht wordt nog niet ondersteund.",too_many_open_commands:"Er staan al 10 opdrachten open voor deze kit. Wacht tot de agent ze verwerkt of ze verlopen.",confirmation_required:"Typ ARCHIVEREN om te bevestigen.",upstream_unavailable:"De opdracht kon niet worden verwerkt. Probeer het opnieuw."};
const saved:Record<string,string>={kit_create:"Kit toegevoegd. Maak nu een sleutel voor deze kit (zie stappen hieronder).",kit_rename:"Naam opgeslagen.",kit_archive:"Kit gearchiveerd. De agent wordt vanaf nu geweigerd.",ping:"Verbindingstest verstuurd. De agent pikt hem binnen enkele seconden op."};
const commandStates:Record<string,string>={pending:"Wacht op agent",delivered:"Opgehaald door agent",done:"Beantwoord",failed:"Mislukt",expired:"Verlopen"};
const yesNo=(v:boolean|null|undefined)=>v===true?<span className="streamkit-ok">Verbonden</span>:v===false?<span className="streamkit-bad">Niet verbonden</span>:<span>Onbekend</span>;
// Servertijd van dit verzoek (de pagina is dynamisch en ververst elke 5 s).
function requestTime(){return Date.now();}
const ago=(ms:number)=>ms<60000?Math.max(0,Math.round(ms/1000))+" s geleden":ms<3600000?Math.round(ms/60000)+" min geleden":new Date(Date.now()-ms).toLocaleString("nl-BE");

export default async function StreamkitPage({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}){
 if(process.env.BESC_STREAMKIT_ENABLED!=="true")notFound();
 const{membership,supabase}=await requirePermission("manageIntegrations");const q=await searchParams,org=membership.organization_id;
 const [kits,status,commands]=await Promise.all([
  supabase.from("streamkit_kits").select("id,name,archived,created_at").eq("organization_id",org).order("created_at").limit(50),
  supabase.from("streamkit_status").select("*").eq("organization_id",org).limit(50),
  supabase.from("streamkit_commands").select("id,kit_id,kind,state,created_at,completed_at,result").eq("organization_id",org).order("created_at",{ascending:false}).limit(30),
 ]);
 const now=requestTime();
 const active=(kits.data??[]).filter(k=>!k.archived),archived=(kits.data??[]).filter(k=>k.archived);
 return <AppShell active="Streamkit"><header className="topbar module-top"><div><p>BEHEER</p><h1>Streamkit</h1></div></header>
 <div className="module-body streamkit-admin"><AutoRefresh/>
 <p className="lead">Status van de BESC mobiele streamkits. De kit-agent op de streampc meldt zich hier via een uitgaande verbinding. Fase 1: status en verbindingstest; instellingen en controleborden volgen.</p>
 {q.fout&&<p className="error-note" role="alert">{errors[q.fout]??errors.upstream_unavailable}</p>}{q.opgeslagen&&<p className="success" role="status">{saved[q.opgeslagen]??"Opgeslagen."}</p>}
 {(kits.error||status.error||commands.error)&&<p className="error-note">De streamkitgegevens konden niet volledig worden geladen.</p>}
 <section className="panel"><h2>Kits</h2>
 {active.map(k=>{const s=status.data?.find(x=>x.kit_id===k.id);const since=s?now-Date.parse(s.last_seen_at):Infinity;const state=since<15000?"online":since<300000?"lost":"offline";
  return <div className="streamkit-kit" key={k.id}>
   <div className="streamkit-row"><strong>{k.name}</strong><span className={"streamkit-state "+state}><i aria-hidden="true"/>{state==="online"?"Online":state==="lost"?"Verbinding verloren":s?"Offline":"Nog nooit verbonden"}</span>{s&&<small>Laatste melding {ago(since)}</small>}</div>
   {s&&<div className="streamkit-grid">
    <div className="streamkit-cell"><span>OBS</span>{yesNo(s.obs_connected)}</div>
    <div className="streamkit-cell"><span>Streamer.bot</span>{yesNo(s.streamerbot_connected)}</div>
    <div className="streamkit-cell"><span>Live</span>{s.live===true?<span className="streamkit-bad">LIVE</span>:s.live===false?"Niet live":"Onbekend"}</div>
    <div className="streamkit-cell"><span>Scène</span>{s.scene||"—"}</div>
    <div className="streamkit-cell"><span>Agent</span>{s.agent_version||"—"}<small> · {s.client_id}</small></div>
    <div className="streamkit-cell"><span>Instellingen</span>versie {s.settings_version}</div>
   </div>}
   <div className="streamkit-row"><form action={changeStreamkit}><input type="hidden" name="operation" value="ping"/><input type="hidden" name="kit_id" value={k.id}/><button className="primary">Verbindingstest (ping)</button></form></div>
   <details><summary>Kit-ID, hernoemen en archiveren</summary>
    <p className="form-help">Kit-ID (nodig voor de sleutel): <span className="streamkit-id">{k.id}</span></p>
    <form action={changeStreamkit} className="streamkit-form"><input type="hidden" name="operation" value="kit_rename"/><input type="hidden" name="kit_id" value={k.id}/><label>Naam<input name="name" defaultValue={k.name} required maxLength={80}/></label><button>Naam opslaan</button></form>
    <form action={changeStreamkit} className="streamkit-form"><input type="hidden" name="operation" value="kit_archive"/><input type="hidden" name="kit_id" value={k.id}/><input type="hidden" name="name" value={k.name}/><label>Typ ARCHIVEREN om deze kit uit te schakelen<input name="confirmation" required pattern="ARCHIVEREN"/></label><button>Archiveren</button></form>
   </details>
  </div>;})}
 {!active.length&&<p>Nog geen kits. Voeg hieronder de eerste kit toe.</p>}
 </section>
 <section className="panel"><h2>Kit toevoegen</h2>
  <form action={changeStreamkit} className="streamkit-form"><input type="hidden" name="operation" value="kit_create"/><label>Naam<input name="name" required maxLength={80} placeholder="BESC mobiele kit"/></label><button>Kit toevoegen</button></form>
  <p className="form-help">Een kit zonder geregistreerde sleutel kan niets. Daarna: (1) maak lokaal een sleutel met <code>node ops/create-streamkit-client.mjs --create --id besc-kit-1 --org {org} --kit &lt;kit-ID&gt; --expires 2027-12-31T23:59:59Z --output-prefix &lt;afgeschermd pad&gt;</code>; (2) voeg het registervoorstel toe aan <code>BESC_STREAMKIT_CLIENTS_JSON</code> op de server (alleen-configuratiewijziging); (3) zet de sleutel in <code>kit/agent/agent.private.env</code> op de streampc. Deel de sleutel nooit in chat of Git.</p>
 </section>
 <section className="panel"><h2>Recente opdrachten</h2>
  {commands.data?.length?<table className="streamkit-commands"><thead><tr><th>Kit</th><th>Opdracht</th><th>Status</th><th>Aangevraagd</th><th>Antwoord</th></tr></thead><tbody>
   {commands.data.map(c=><tr key={c.id}><td>{kits.data?.find(k=>k.id===c.kit_id)?.name??"—"}</td><td>{c.kind==="ping"?"Verbindingstest":c.kind}</td><td>{commandStates[c.state]??c.state}</td><td>{new Date(c.created_at).toLocaleString("nl-BE")}</td><td>{c.completed_at&&c.state==="done"?ago(Date.parse(c.completed_at)-Date.parse(c.created_at)).replace(" geleden","")+" na aanvraag":"—"}</td></tr>)}
  </tbody></table>:<p>Nog geen opdrachten.</p>}
 </section>
 {!!archived.length&&<section className="panel"><h2>Gearchiveerd</h2>{archived.map(k=><p key={k.id}>{k.name} <small className="streamkit-id">{k.id}</small></p>)}</section>}
 </div></AppShell>;
}
