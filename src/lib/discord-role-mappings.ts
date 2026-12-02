// Discordrollen stap 2: hulpfuncties voor de koppeltabel (zonder effect op toegang).
export type DiscordRoleRow = { role_id: string; name: string; position: number; color: number; managed: boolean };
export type DiscordMappingRow = { role_id: string; base_role: string | null; access_role_id: string | null; version: number; updated_at: string };
export type MappingProfile = { id: string; name: string; base_role: string; finance_role: string; capabilities: string[] | null };

export const mappingBaseLabels: Record<string, string> = { none: "Geen CC-toegang", volunteer: "Vrijwilliger", member: "Crew", board: "Bestuur" };

/** Profielen die nooit via Discord gegeven mogen worden: Admin, financiële rollen, technisch beheer. */
export function mappableProfile(profile: MappingProfile) {
  return profile.base_role !== "admin" && profile.finance_role === "none"
    && !(profile.capabilities ?? []).some(c => ["manageUsers", "manageIntegrations", "manageFinance"].includes(c));
}

export function mappingTarget(mapping?: DiscordMappingRow) {
  if (!mapping) return "";
  return mapping.access_role_id ? "profile:" + mapping.access_role_id : mapping.base_role ?? "";
}

export type AccessPreviewRow = {
  userId: string; name: string; currentRole: string; status: string; discordLinked: boolean; inGuild: boolean | null;
  rejoinPending: boolean; discordName: string | null; derived: string; profileName: string | null; sourceRole: string | null;
};

export const roleLabels: Record<string, string> = { admin: "Admin", board: "Bestuur", member: "Crew", volunteer: "Vrijwilliger" };

/** Wat de Discordrollen zouden geven, in mensentaal. Wijzigt niets (stap 3). */
export function derivedLabel(row: AccessPreviewRow) {
  switch (row.derived) {
    case "admin_manual": return "Admin blijft manueel";
    case "not_linked": return "Geen Discord-login gekoppeld";
    case "not_seen": return "Nog niet gezien door de bot";
    case "left": return "Heeft Discord verlaten → non-actief";
    case "rejoin_pending": return "Terug in Discord → wacht op goedkeuring";
    case "none": return "Geen functierol → non-actief";
    default: return (roleLabels[row.derived] ?? row.derived) + (row.profileName ? " · profiel " + row.profileName : "") + (row.sourceRole ? " (via " + row.sourceRole + ")" : "");
  }
}

/** Zou de toegang veranderen als stap 4 actief was? */
export function previewChanges(row: AccessPreviewRow) {
  if (["admin_manual", "not_linked", "not_seen"].includes(row.derived)) return false;
  if (["left", "none", "rejoin_pending"].includes(row.derived)) return row.status === "active";
  return row.currentRole !== row.derived || row.status !== "active";
}
