import { saveDiscordRoleMapping } from "@/app/app/beheer/actions";
import { mappableProfile, mappingBaseLabels, mappingTarget, type DiscordMappingRow, type DiscordRoleRow, type MappingProfile } from "@/lib/discord-role-mappings";

export type { DiscordMappingRow, DiscordRoleRow } from "@/lib/discord-role-mappings";

export function DiscordRoleMappings({ serverId, serverName, roles, mappings, profiles, error }: {
  serverId: string | null; serverName: string; roles: DiscordRoleRow[]; mappings: DiscordMappingRow[]; profiles: MappingProfile[]; error?: boolean;
}) {
  const allowed = profiles.filter(mappableProfile);
  const own = roles.filter(r => !r.managed);
  const managed = roles.filter(r => r.managed);
  const orphaned = mappings.filter(m => !roles.some(r => r.role_id === m.role_id));
  return (
    <section className="panel discord-role-mappings" id="discordrollen">
      <div className="section-heading">
        <div>
          <span className="eyebrow">Discord</span>
          <h2>Discordrollen → CC-toegang</h2>
        </div>
        <span>{mappings.length} gekoppeld · {own.length} rollen</span>
      </div>
      <p className="form-help">Deze koppelingen bepalen welke toegang iemand in het Command Center krijgt op basis van zijn Discordrollen (zodra rolgebaseerde toegang hieronder aan staat). Bij meerdere rollen geldt de hoogste basisrol. Admin en financiële rollen worden nooit via Discord gegeven; die blijven manueel.</p>
      {error && <p className="error-note">De Discordrollen konden niet worden geladen.</p>}
      {!serverId && <p className="empty">Nog geen Discordserver ingericht in Botbeheer.</p>}
      {serverId && !own.length && <p className="empty">Nog geen rollen ontvangen van {serverName}. De bot meldt ze automatisch.</p>}
      {serverId && own.map(role => {
        const mapping = mappings.find(m => m.role_id === role.role_id);
        return (
          <form action={saveDiscordRoleMapping} className="discord-role-mapping" key={role.role_id}>
            <input type="hidden" name="server_id" value={serverId}/>
            <input type="hidden" name="role_id" value={role.role_id}/>
            <input type="hidden" name="version" value={mapping?.version ?? 0}/>
            <div>
              <strong><span className="bot-role-dot" style={{ background: role.color ? "#" + role.color.toString(16).padStart(6, "0") : "var(--muted, #888)" }} aria-hidden="true"/>{role.name}</strong>
              <small>{mapping ? "Laatst gewijzigd " + new Date(mapping.updated_at).toLocaleString("nl-BE") : "Nog niet gekoppeld"}</small>
            </div>
            <label>
              <span className="sr-only">CC-toegang voor {role.name}</span>
              <select name="target" defaultValue={mappingTarget(mapping)}>
                <option value="">Niet gekoppeld</option>
                {Object.entries(mappingBaseLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                {allowed.length > 0 && <optgroup label="Rolprofielen">
                  {allowed.map(p => <option key={p.id} value={"profile:" + p.id}>{p.name} ({mappingBaseLabels[p.base_role] ?? p.base_role})</option>)}
                </optgroup>}
              </select>
            </label>
            <button className="row-action">Opslaan</button>
          </form>
        );
      })}
      {managed.length > 0 && <p className="form-help">Niet koppelbaar (beheerd door een integratie of bot): {managed.map(r => r.name).join(", ")}.</p>}
      {orphaned.length > 0 && <p className="form-help">{orphaned.length} koppeling(en) horen bij een rol die niet meer op de server staat. Die tellen later niet mee.</p>}
    </section>
  );
}
