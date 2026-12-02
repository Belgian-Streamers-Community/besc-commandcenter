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
