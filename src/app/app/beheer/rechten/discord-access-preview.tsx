import { approveDiscordRejoin, setDiscordRoleAccess } from "@/app/app/beheer/actions";
import { derivedLabel, previewChanges, roleLabels, type AccessPreviewRow } from "@/lib/discord-role-mappings";

export type PendingRejoin = { discord_user_id: string; username: string; display_name: string | null };
export type AccessAuditRow = { id: string; user_id: string; reason: string; before: Record<string, unknown>; after: Record<string, unknown>; created_at: string };

const reasonLabels: Record<string, string> = { role: "functierol", no_role: "geen functierol", left: "Discord verlaten", rejoin_pending: "terugkeer wacht op goedkeuring", enabled: "schakelaar aangezet", disabled: "schakelaar uitgezet" };

export function DiscordAccessPreview({ serverId, rows, pending, syncedAt, enabled, audit, error }: {
  serverId: string | null; rows: AccessPreviewRow[]; pending: PendingRejoin[]; syncedAt: string | null; enabled: boolean; audit: AccessAuditRow[]; error?: boolean;
}) {
  const nameOf = (id: string) => rows.find(r => r.userId === id)?.name ?? "Gebruiker";
  const changes = rows.filter(previewChanges).length;
  return (
    <section className="panel discord-access-preview" id="discordtoegang">
      <div className="section-heading">
        <div>
          <span className="eyebrow">{enabled ? "Actief" : "Voorvertoning"}</span>
          <h2>Toegang via Discord</h2>
        </div>
        <span>{enabled ? "Rolgebaseerde toegang staat AAN" : changes + " zou(den) wijzigen"}</span>
      </div>
      {enabled
        ? <p className="form-help"><strong>Aan.</strong> De toegang van gebruikers met een Discord-login volgt automatisch hun Discordrollen. Admins, gebruikers zonder Discord-login en financiële rollen blijven manueel. Een manuele wijziging bij zo&apos;n gebruiker wordt bij de volgende rolwijziging overschreven.</p>
        : <p className="form-help"><strong>Nog zonder effect.</strong> Dit toont per gebruiker welke CC-toegang zijn Discordrollen zouden geven. Pas na inschakelen wordt dit echt toegepast.</p>}
      <p className="form-help">{syncedAt ? "Laatste volledige synchronisatie: " + new Date(syncedAt).toLocaleString("nl-BE") + "." : "Nog geen volledige synchronisatie ontvangen."}</p>
      {serverId && (enabled
        ? <form action={setDiscordRoleAccess} className="discord-access-switch">
            <input type="hidden" name="server_id" value={serverId}/><input type="hidden" name="enabled" value="false"/>
            <button className="secondary">Uitzetten (huidige toegang blijft zoals ze is)</button>
          </form>
        : <form action={setDiscordRoleAccess} className="discord-access-switch">
            <input type="hidden" name="server_id" value={serverId}/><input type="hidden" name="enabled" value="true"/>
            <label><span>Typ INSCHAKELEN om de {changes} wijziging(en) hieronder toe te passen</span><input name="confirm" placeholder="INSCHAKELEN" autoComplete="off"/></label>
            <button className="primary">Rolgebaseerde toegang aanzetten</button>
          </form>)}
      {error && <p className="error-note">De voorvertoning kon niet worden geladen.</p>}
      {serverId && pending.length > 0 && <div className="discord-rejoin-list">
        <h3>Terug in Discord · wacht op goedkeuring</h3>
        {pending.map(p => <form action={approveDiscordRejoin} className="discord-role-mapping" key={p.discord_user_id}>
          <input type="hidden" name="server_id" value={serverId}/>
          <input type="hidden" name="discord_user_id" value={p.discord_user_id}/>
          <div><strong>{p.display_name ?? p.username}</strong><small>@{p.username}</small></div>
          <span/>
          <button className="row-action">Terugkeer goedkeuren</button>
        </form>)}
      </div>}
      <div className="permissions-table discord-preview-table" role="table" aria-label="Voorvertoning toegang via Discord">
        <div className="permissions-head" role="row">
          <span role="columnheader">Gebruiker</span>
          <span role="columnheader">Nu</span>
          <span role="columnheader">Via Discord</span>
        </div>
        {rows.map(row => (
          <article role="row" key={row.userId} className={previewChanges(row) ? "discord-preview-change" : undefined}>
            <strong role="rowheader">{row.name}{row.discordName ? <small> · {row.discordName}</small> : null}</strong>
            <span role="cell">{roleLabels[row.currentRole] ?? row.currentRole}{row.status !== "active" ? " (" + row.status + ")" : ""}</span>
            <span role="cell">{derivedLabel(row)}{previewChanges(row) ? " · wijzigt" : ""}</span>
          </article>
        ))}
        {!rows.length && <div className="empty">Geen gebruikers.</div>}
      </div>
      {audit.length > 0 && <details className="discord-access-audit">
        <summary>Laatste toegangswijzigingen via Discord · {audit.length}</summary>
        {audit.map(a => <p key={a.id}>{new Date(a.created_at).toLocaleString("nl-BE")} · {a.reason === "enabled" || a.reason === "disabled" ? reasonLabels[a.reason] + " door " + nameOf(a.user_id)
          : nameOf(a.user_id) + ": " + (roleLabels[String(a.before.role)] ?? a.before.role) + " (" + a.before.status + ") → " + (roleLabels[String(a.after.role)] ?? a.after.role) + " (" + a.after.status + ") · " + (reasonLabels[a.reason] ?? a.reason)}</p>)}
      </details>}
    </section>
  );
}
