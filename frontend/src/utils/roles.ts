import type {
  AgentArchitecture,
  AgentPermissions,
  RoleSpec,
  SubagentSpec,
} from "../types";

export const AVAILABLE_AGENT_TOOLS = [
  "read",
  "write",
  "edit",
  "grep",
  "glob",
  "bash",
  "subagent",
] as const;

export function clonePermissions(perms: AgentPermissions): AgentPermissions {
  return {
    allow_shell: Boolean(perms.allow_shell),
    allow_write: Boolean(perms.allow_write),
    allow_network: Boolean(perms.allow_network),
    allowed_commands: [...(perms.allowed_commands || [])],
    blocked_commands: [...(perms.blocked_commands || [])],
  };
}

export function createDefaultPermissions(): AgentPermissions {
  return {
    allow_shell: true,
    allow_write: true,
    allow_network: false,
    allowed_commands: [],
    blocked_commands: ["rm -rf /", "git push --force"],
  };
}

export function sanitizeRoleSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[_-]+|[_-]+$/g, "");
}

export function getUniqueRoleId(
  blueprint: AgentArchitecture,
  base: string = "role"
): string {
  const existing = new Set((blueprint.roles || []).map((r) => r.id));
  const cleanBase = sanitizeRoleSlug(base) || "role";
  if (!existing.has(cleanBase)) return cleanBase;
  let idx = 2;
  while (existing.has(`${cleanBase}-${idx}`)) {
    idx += 1;
  }
  return `${cleanBase}-${idx}`;
}

export function getRoleForSubagent(
  blueprint: AgentArchitecture,
  sa: SubagentSpec
): RoleSpec | null {
  const rid = sa.role_id?.trim();
  if (!rid) return null;
  return (blueprint.roles || []).find((r) => r.id === rid) || null;
}

export function getEffectiveRoleDescription(
  blueprint: AgentArchitecture,
  sa: SubagentSpec
): string {
  const linked = getRoleForSubagent(blueprint, sa);
  if (linked) return linked.description || "";
  return sa.role || "";
}

export function getUnresolvedRoleIds(blueprint: AgentArchitecture): string[] {
  const definedIds = new Set((blueprint.roles || []).map((r) => r.id));
  const missing: string[] = [];
  const seenMissing = new Set<string>();
  for (const sa of blueprint.subagents || []) {
    const rid = sa.role_id?.trim();
    if (rid && !definedIds.has(rid) && !seenMissing.has(rid)) {
      seenMissing.add(rid);
      missing.push(rid);
    }
  }
  return missing;
}

export function hasRoleDefaults(role: RoleSpec | null | undefined): boolean {
  if (!role) return false;
  return Boolean(
    (role.default_model && role.default_model.trim()) ||
      (role.default_tools !== null && role.default_tools !== undefined) ||
      role.default_permissions != null
  );
}

export function applyRoleDefaultsToSubagent(
  sa: SubagentSpec,
  role: RoleSpec
): SubagentSpec {
  return {
    ...sa,
    model:
      role.default_model && role.default_model.trim()
        ? role.default_model.trim()
        : sa.model,
    tools:
      role.default_tools !== null && role.default_tools !== undefined
        ? [...role.default_tools]
        : [...(sa.tools || [])],
    permissions: role.default_permissions
      ? clonePermissions(role.default_permissions)
      : clonePermissions(sa.permissions),
  };
}

export function assignRoleToSubagentInBlueprint(
  blueprint: AgentArchitecture,
  subagentId: string,
  roleId: string,
  applyDefaults = true
): AgentArchitecture {
  const targetId = roleId.trim();
  const role = (blueprint.roles || []).find((r) => r.id === targetId) || null;
  return {
    ...blueprint,
    subagents: blueprint.subagents.map((sa) => {
      if (sa.id !== subagentId) return sa;
      const updated: SubagentSpec = { ...sa, role_id: targetId || null };
      return role && applyDefaults ? applyRoleDefaultsToSubagent(updated, role) : updated;
    }),
  };
}

export function reapplyRoleDefaultsInBlueprint(
  blueprint: AgentArchitecture,
  subagentId: string
): AgentArchitecture {
  const sa = blueprint.subagents.find((s) => s.id === subagentId);
  if (!sa) return blueprint;
  const linked = getRoleForSubagent(blueprint, sa);
  if (!linked || !hasRoleDefaults(linked)) return blueprint;
  return {
    ...blueprint,
    subagents: blueprint.subagents.map((s) =>
      s.id === subagentId ? applyRoleDefaultsToSubagent(s, linked) : s
    ),
  };
}

export function unlinkRoleFromSubagentInBlueprint(
  blueprint: AgentArchitecture,
  subagentId: string
): AgentArchitecture {
  return {
    ...blueprint,
    subagents: blueprint.subagents.map((sa) => {
      if (sa.id !== subagentId) return sa;
      const linked = getRoleForSubagent(blueprint, sa);
      const preservedDesc = linked?.description
        ? linked.description
        : sa.role || "";
      return {
        ...sa,
        role_id: null,
        role: preservedDesc,
      };
    }),
  };
}

export function extractRoleFromSubagentInBlueprint(
  blueprint: AgentArchitecture,
  subagentId: string
): { blueprint: AgentArchitecture; role: RoleSpec } | null {
  const sa = blueprint.subagents.find((s) => s.id === subagentId);
  if (!sa) return null;

  const newId = getUniqueRoleId(blueprint, sa.id || sa.name || "role");
  const newRole: RoleSpec = {
    id: newId,
    name: sa.name?.trim() || newId,
    description: sa.role || "",
    instructions: "",
    default_model: sa.model || null,
    default_tools: [...(sa.tools || [])],
    default_permissions: clonePermissions(sa.permissions),
  };

  return {
    role: newRole,
    blueprint: {
      ...blueprint,
      roles: [...(blueprint.roles || []), newRole],
      subagents: blueprint.subagents.map((s) =>
        s.id === subagentId ? { ...s, role_id: newRole.id } : s
      ),
    },
  };
}

export function renameRoleIdInBlueprint(
  blueprint: AgentArchitecture,
  oldId: string,
  rawNewId: string
): { blueprint: AgentArchitecture; newId: string; error?: string } {
  const candidate = sanitizeRoleSlug(rawNewId);
  if (!candidate) {
    return {
      blueprint,
      newId: oldId,
      error: "Role ID cannot be empty.",
    };
  }
  if (candidate === oldId) {
    return { blueprint, newId: oldId };
  }
  const exists = (blueprint.roles || []).some(
    (r) => r.id === candidate && r.id !== oldId
  );
  if (exists) {
    return {
      blueprint,
      newId: oldId,
      error: `Role ID '${candidate}' is already in use in this blueprint.`,
    };
  }

  return {
    newId: candidate,
    blueprint: {
      ...blueprint,
      roles: (blueprint.roles || []).map((r) =>
        r.id === oldId ? { ...r, id: candidate } : r
      ),
      subagents: blueprint.subagents.map((sa) =>
        sa.role_id?.trim() === oldId ? { ...sa, role_id: candidate } : sa
      ),
    },
  };
}

export function createRoleFromMissingIdInBlueprint(
  blueprint: AgentArchitecture,
  missingRoleId: string,
  seedDescription = ""
): { blueprint: AgentArchitecture; role: RoleSpec } {
  const cleanId = missingRoleId.trim();
  const titleName =
    cleanId
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ") || cleanId;
  const newRole: RoleSpec = {
    id: cleanId,
    name: titleName,
    description: seedDescription,
    instructions: "",
    default_model: null,
    default_tools: null,
    default_permissions: null,
  };
  return {
    role: newRole,
    blueprint: {
      ...blueprint,
      roles: [...(blueprint.roles || []), newRole],
    },
  };
}

export function deleteRoleInBlueprint(
  blueprint: AgentArchitecture,
  roleId: string
): AgentArchitecture {
  const targetRole = (blueprint.roles || []).find((r) => r.id === roleId);
  return {
    ...blueprint,
    roles: (blueprint.roles || []).filter((r) => r.id !== roleId),
    subagents: blueprint.subagents.map((sa) => {
      if (sa.role_id?.trim() !== roleId) return sa;
      return {
        ...sa,
        role_id: null,
        role: targetRole?.description
          ? targetRole.description
          : sa.role || "",
      };
    }),
  };
}
