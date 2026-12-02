import { approveDiscordRejoin } from "@/app/app/beheer/actions";
import { derivedLabel, previewChanges, roleLabels, type AccessPreviewRow } from "@/lib/discord-role-mappings";

export type PendingRejoin = { discord_user_id: string; username: string; display_name: string | null };

export function DiscordAccessPreview({ serverId, rows, pending, syncedAt, error }: {
  serverId: string | null; rows: AccessPreviewRow[]; pending: PendingRejoin[]; syncedAt: string | null; error?: boolean;
}) {
  const changes = rows.filter(previewChanges).length;
  return (
    <section className="panel discord-access-preview" id="discordtoegang">
      <div className="section-heading">
        <div>
          <span className="eyebrow">Voorvertoning</span>
          <h2>Toegang via Discord</h2>
        </div>
        <span>{changes} zou(den) wijzigen</span>
      </div>
      <p className="form-help"><strong>Nog zonder effect.</strong> Dit toont per gebruiker welke CC-toegang zijn Discordrollen zouden geven. Pas na inschakelen (stap 4) wordt dit echt toegepast. {syncedAt ? "Laatste volledige synchronisatie: " + new Date(syncedAt).toLocaleString("nl-BE") + "." : "Nog geen volledige synchronisatie ontvangen."}</p>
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
    </section>
  );
}
