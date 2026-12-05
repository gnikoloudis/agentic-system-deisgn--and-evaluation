import type {
  AgentArchitecture,
  AgentMemoryBinding,
  MCPServerSpec,
  MemoryAccessMode,
  MemoryStoreSpec,
} from "../types";
import {
  findIndependentMcpPositionNearAgent,
  getSafeMcpLayoutKey,
  type AgentKind,
} from "./mcpScope";

export interface MemoryTemplatePreset {
  templateId:
    | "project-knowledge"
    | "episodic-lessons"
    | "session-scratchpad"
    | "knowledge-graph-mcp";
  label: string;
  shortDesc: string;
  requiresMemoryKgMcp?: boolean;
  spec: MemoryStoreSpec;
}

export const MEMORY_KG_MCP_PRESET: MCPServerSpec = {
  id: "memory-kg",
  description:
    "Knowledge Graph Memory Server. Persists entities, relations, and semantic observations across sessions.",
  transport: "stdio",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-memory"],
  cwd: null,
  url: null,
  headers: {},
  env: {},
};

export const MEMORY_TEMPLATES: MemoryTemplatePreset[] = [
  {
    templateId: "project-knowledge",
    label: "Project Knowledge",
    shortDesc: "Semantic file store · flushes on compact · /remember & /recall",
    spec: {
      id: "project-knowledge",
      name: "Project Knowledge Base",
      description:
        "Shared semantic knowledge base storing architecture invariants, domain conventions, and verified decisions.",
      backend: "file",
      kind: "semantic",
      lifetime: "persistent",
      path: null,
      format: "markdown",
      track_in_git: false,
      seed_content:
        "# Project Knowledge\n\nRecord durable architectural decisions, domain invariants, and verified findings here.\n",
      native_scope: null,
      auto_memory_enabled: null,
      mcp_server_id: null,
      max_entries: null,
      retention_policy: null,
      flush_on_compact: true,
      flush_on_stop: false,
      auto_generate_skills: true,
    },
  },
  {
    templateId: "episodic-lessons",
    label: "Episodic Lessons",
    shortDesc: "Episodic file store · flushes on session stop",
    spec: {
      id: "episodic-lessons",
      name: "Episodic Lessons & Retrospectives",
      description:
        "Persistent episodic log capturing resolved bugs, root causes, and team lessons at session stop.",
      backend: "file",
      kind: "episodic",
      lifetime: "persistent",
      path: null,
      format: "markdown",
      track_in_git: false,
      seed_content:
        "# Episodic Lessons\n\nSummarize resolved defects, pitfalls avoided, and verification outcomes.\n",
      native_scope: null,
      auto_memory_enabled: null,
      mcp_server_id: null,
      max_entries: null,
      retention_policy: null,
      flush_on_compact: false,
      flush_on_stop: true,
      auto_generate_skills: false,
    },
  },
  {
    templateId: "session-scratchpad",
    label: "Session Scratchpad",
    shortDesc: "Working JSON scratchpad · ephemeral session lifetime",
    spec: {
      id: "session-scratchpad",
      name: "Session Scratchpad",
      description:
        "Working-memory JSON scratchpad for intermediate plans, handoff checklists, and transient findings.",
      backend: "file",
      kind: "working",
      lifetime: "session",
      path: null,
      format: "json",
      track_in_git: false,
      seed_content: "{}\n",
      native_scope: null,
      auto_memory_enabled: null,
      mcp_server_id: null,
      max_entries: null,
      retention_policy: null,
      flush_on_compact: false,
      flush_on_stop: false,
      auto_generate_skills: false,
    },
  },
  {
    templateId: "knowledge-graph-mcp",
    label: "Knowledge Graph MCP",
    shortDesc: "MCP semantic graph · auto-adds memory-kg server",
    requiresMemoryKgMcp: true,
    spec: {
      id: "knowledge-graph-mcp",
      name: "Knowledge Graph Memory (MCP)",
      description:
        "Persistent semantic entity-relation knowledge graph backed by the memory-kg MCP server.",
      backend: "mcp",
      kind: "semantic",
      lifetime: "persistent",
      path: null,
      format: "json",
      track_in_git: false,
      seed_content: "",
      native_scope: null,
      auto_memory_enabled: null,
      mcp_server_id: "memory-kg",
      max_entries: null,
      retention_policy: null,
      flush_on_compact: false,
      flush_on_stop: false,
      auto_generate_skills: false,
    },
  },
];

export function sanitizeMemorySlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "");
}

export function cloneMemoryStoreSpec(
  store: MemoryStoreSpec,
  overrideId?: string
): MemoryStoreSpec {
  return {
    id: overrideId !== undefined ? overrideId : store.id,
    name: store.name || (overrideId ?? store.id),
    description: store.description || "",
    backend: store.backend || "file",
    kind: store.kind || "semantic",
    lifetime: store.lifetime || "persistent",
    path: store.path ?? null,
    format: store.format || "markdown",
    track_in_git: Boolean(store.track_in_git),
    seed_content: store.seed_content || "",
    native_scope: store.native_scope ?? null,
    auto_memory_enabled:
      store.auto_memory_enabled === undefined ? null : store.auto_memory_enabled,
    mcp_server_id: store.mcp_server_id ?? null,
    max_entries: store.max_entries ?? null,
    retention_policy: store.retention_policy ?? null,
    flush_on_compact: Boolean(store.flush_on_compact),
    flush_on_stop: Boolean(store.flush_on_stop),
    auto_generate_skills: Boolean(store.auto_generate_skills),
  };
}

export function createDefaultMemoryStore(
  id: string,
  overrides?: Partial<MemoryStoreSpec>
): MemoryStoreSpec {
  return {
    id,
    name: overrides?.name ?? id,
    description: overrides?.description ?? "",
    backend: overrides?.backend ?? "file",
    kind: overrides?.kind ?? "semantic",
    lifetime: overrides?.lifetime ?? "persistent",
    path: overrides?.path ?? null,
    format: overrides?.format ?? "markdown",
    track_in_git: overrides?.track_in_git ?? false,
    seed_content: overrides?.seed_content ?? "",
    native_scope: overrides?.native_scope ?? null,
    auto_memory_enabled: overrides?.auto_memory_enabled ?? null,
    mcp_server_id: overrides?.mcp_server_id ?? null,
    max_entries: overrides?.max_entries ?? null,
    retention_policy: overrides?.retention_policy ?? null,
    flush_on_compact: overrides?.flush_on_compact ?? false,
    flush_on_stop: overrides?.flush_on_stop ?? false,
    auto_generate_skills: overrides?.auto_generate_skills ?? false,
  };
}

function isBlueprintLike(val: unknown): val is AgentArchitecture {
  return Boolean(
    val &&
      typeof val === "object" &&
      "orchestrator" in val &&
      "subagents" in val
  );
}

/** Generate a unique memory slug against either a Blueprint or an iterable of existing IDs. */
export function getUniqueMemoryId(
  existingOrBlueprint: AgentArchitecture | Iterable<string>,
  preferredId = "memory-store"
): string {
  const taken = new Set<string>();
  if (isBlueprintLike(existingOrBlueprint)) {
    for (const m of existingOrBlueprint.memory_stores || []) taken.add(m.id);
    for (const pm of existingOrBlueprint.orchestrator.private_memory || []) {
      taken.add(pm.id);
    }
    for (const sa of existingOrBlueprint.subagents || []) {
      for (const pm of sa.private_memory || []) taken.add(pm.id);
    }
  } else {
    for (const id of existingOrBlueprint) taken.add(id);
  }

  const base = sanitizeMemorySlug(preferredId) || "memory-store";
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

/** Resolve the effective project-relative path matching backend `resolve_effective_memory_path`. */
export function defaultResolvedMemoryPath(
  store: Pick<MemoryStoreSpec, "id" | "backend" | "path" | "format">,
  ownerAgentId?: string | null
): string | null {
  if (store.backend === "file") {
    const trimmed = store.path?.trim();
    if (trimmed) return trimmed;
    const ext = store.format === "json" ? "json" : "md";
    const cleanId = store.id?.trim() || "memory";
    if (ownerAgentId?.trim()) {
      return `.harness-eval/memory/${ownerAgentId.trim()}/${cleanId}.${ext}`;
    }
    return `.harness-eval/memory/${cleanId}.${ext}`;
  }
  if (store.backend === "native") {
    const trimmed = store.path?.trim();
    return trimmed || null;
  }
  return null;
}

function updateAgentMemoryAccessList(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  updater: (curr: AgentMemoryBinding[]) => AgentMemoryBinding[]
): AgentArchitecture {
  if (agentKind === "orchestrator") {
    return {
      ...bp,
      orchestrator: {
        ...bp.orchestrator,
        memory_access: updater(bp.orchestrator.memory_access || []),
      },
    };
  }
  return {
    ...bp,
    subagents: bp.subagents.map((sa) =>
      sa.id === agentId
        ? { ...sa, memory_access: updater(sa.memory_access || []) }
        : sa
    ),
  };
}

function updateAgentPrivateMemoryList(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  updater: (curr: MemoryStoreSpec[]) => MemoryStoreSpec[]
): AgentArchitecture {
  if (agentKind === "orchestrator") {
    return {
      ...bp,
      orchestrator: {
        ...bp.orchestrator,
        private_memory: updater(bp.orchestrator.private_memory || []),
      },
    };
  }
  return {
    ...bp,
    subagents: bp.subagents.map((sa) =>
      sa.id === agentId
        ? { ...sa, private_memory: updater(sa.private_memory || []) }
        : sa
    ),
  };
}

export function getAgentPrivateMemories(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string
): MemoryStoreSpec[] {
  if (agentKind === "orchestrator") {
    return bp.orchestrator.private_memory || [];
  }
  return bp.subagents.find((sa) => sa.id === agentId)?.private_memory || [];
}

export function getAgentMemoryBinding(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  memoryId: string
): AgentMemoryBinding | null {
  const bindings =
    agentKind === "orchestrator"
      ? bp.orchestrator.memory_access || []
      : bp.subagents.find((sa) => sa.id === agentId)?.memory_access || [];
  return bindings.find((b) => b.memory_id === memoryId) || null;
}

export function setAgentMemoryAccess(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  memoryId: string,
  access: MemoryAccessMode | "none",
  instructions?: string
): AgentArchitecture {
  return updateAgentMemoryAccessList(bp, agentKind, agentId, (curr) => {
    const existing = curr.find((b) => b.memory_id === memoryId);
    if (access === "none") {
      return curr.filter((b) => b.memory_id !== memoryId);
    }
    const nextInstructions =
      instructions !== undefined ? instructions : existing?.instructions || "";
    if (existing) {
      return curr.map((b) =>
        b.memory_id === memoryId
          ? { ...b, access, instructions: nextInstructions }
          : b
      );
    }
    return [...curr, { memory_id: memoryId, access, instructions: nextInstructions }];
  });
}

export function cycleAgentMemoryAccess(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  memoryId: string
): AgentArchitecture {
  const existing = getAgentMemoryBinding(bp, agentKind, agentId, memoryId);
  const nextAccess: MemoryAccessMode | "none" = !existing
    ? "read"
    : existing.access === "read"
    ? "read_write"
    : "none";
  return setAgentMemoryAccess(bp, agentKind, agentId, memoryId, nextAccess);
}

export interface BoundAgentRef {
  kind: AgentKind;
  id: string;
  name: string;
  access: MemoryAccessMode;
  instructions: string;
}

export function getAgentsBoundToMemory(
  bp: AgentArchitecture,
  memoryId: string
): BoundAgentRef[] {
  const refs: BoundAgentRef[] = [];
  const orchHasShadowPrivate = (bp.orchestrator.private_memory || []).some(
    (pm) => pm.id === memoryId
  );
  if (!orchHasShadowPrivate) {
    const orchBinding = (bp.orchestrator.memory_access || []).find(
      (b) => b.memory_id === memoryId
    );
    if (orchBinding) {
      refs.push({
        kind: "orchestrator",
        id: bp.orchestrator.id,
        name: bp.orchestrator.name,
        access: orchBinding.access,
        instructions: orchBinding.instructions || "",
      });
    }
  }
  for (const sa of bp.subagents || []) {
    const hasShadowPrivate = (sa.private_memory || []).some(
      (pm) => pm.id === memoryId
    );
    if (hasShadowPrivate) continue;
    const binding = (sa.memory_access || []).find((b) => b.memory_id === memoryId);
    if (binding) {
      refs.push({
        kind: "subagent",
        id: sa.id,
        name: sa.name,
        access: binding.access,
        instructions: binding.instructions || "",
      });
    }
  }
  return refs;
}

export function findSharedMemoryPosition(
  bp: AgentArchitecture,
  anchorAgentId?: string
): { x: number; y: number } {
  const layout = bp.visual_layout?.nodes || {};
  const existingPositions = (bp.memory_stores || []).map((m, idx) => {
    return (
      layout[`memory:${m.id}`] || {
        x: 680,
        y: 440 + idx * 140,
      }
    );
  });

  let candidate = { x: 680, y: 440 };
  if (anchorAgentId) {
    let agentPos: { x: number; y: number } | undefined;
    if (anchorAgentId === bp.orchestrator.id) {
      agentPos =
        layout[`orchestrator:${anchorAgentId}`] ||
        layout[anchorAgentId] || { x: 380, y: 40 };
    } else {
      const idx = bp.subagents.findIndex((s) => s.id === anchorAgentId);
      agentPos =
        layout[`subagent:${anchorAgentId}`] ||
        layout[anchorAgentId] || {
          x: 100 + Math.max(0, idx) * 290,
          y: 230,
        };
    }
    candidate = {
      x: Math.round(agentPos.x + 310),
      y: Math.round(agentPos.y + 120),
    };
  } else {
    const mcpCount = (bp.mcp_servers || []).length;
    candidate = {
      x: 680,
      y: 300 + mcpCount * 140 + (mcpCount > 0 ? 40 : 0),
    };
  }

  let guard = 0;
  while (
    guard < 50 &&
    existingPositions.some(
      (p) => Math.abs(p.x - candidate.x) < 180 && Math.abs(p.y - candidate.y) < 105
    )
  ) {
    candidate = { x: candidate.x, y: candidate.y + 135 };
    guard += 1;
  }
  return candidate;
}

export function renameSharedMemoryInBlueprint(
  bp: AgentArchitecture,
  oldId: string,
  rawNewId: string
): { blueprint: AgentArchitecture; newId: string; error?: string } {
  const candidate = sanitizeMemorySlug(rawNewId);
  if (!candidate) {
    return {
      blueprint: bp,
      newId: oldId,
      error: "Memory store ID cannot be empty.",
    };
  }
  if (candidate === oldId) {
    return { blueprint: bp, newId: oldId };
  }
  const existing = bp.memory_stores || [];
  if (existing.some((m) => m.id === candidate && m.id !== oldId)) {
    return {
      blueprint: bp,
      newId: oldId,
      error: `Shared memory store '${candidate}' already exists.`,
    };
  }

  const nextLayout = { ...(bp.visual_layout?.nodes || {}) };
  const oldKey = `memory:${oldId}`;
  const newKey = `memory:${candidate}`;
  if (nextLayout[oldKey]) {
    nextLayout[newKey] = nextLayout[oldKey];
    delete nextLayout[oldKey];
  } else if (nextLayout[oldId]) {
    nextLayout[newKey] = nextLayout[oldId];
    const usedElsewhere =
      bp.orchestrator.id === oldId ||
      bp.subagents.some((s) => s.id === oldId) ||
      bp.skills.some((sk) => sk.id === oldId) ||
      bp.hooks.some((h) => h.id === oldId) ||
      (bp.mcp_servers || []).some((m) => m.id === oldId);
    if (!usedElsewhere) {
      delete nextLayout[oldId];
    }
  }

  const rewriteBindings = (
    bindings: AgentMemoryBinding[] | undefined,
    privateList: MemoryStoreSpec[] | undefined
  ): AgentMemoryBinding[] => {
    const privateIds = new Set((privateList || []).map((pm) => pm.id));
    if (privateIds.has(oldId)) {
      return bindings || [];
    }
    return (bindings || []).map((b) =>
      b.memory_id === oldId ? { ...b, memory_id: candidate } : b
    );
  };

  return {
    newId: candidate,
    blueprint: {
      ...bp,
      memory_stores: existing.map((m) =>
        m.id === oldId
          ? {
              ...m,
              id: candidate,
              name: m.name === oldId ? candidate : m.name,
            }
          : m
      ),
      orchestrator: {
        ...bp.orchestrator,
        memory_access: rewriteBindings(
          bp.orchestrator.memory_access,
          bp.orchestrator.private_memory
        ),
      },
      subagents: bp.subagents.map((sa) => ({
        ...sa,
        memory_access: rewriteBindings(sa.memory_access, sa.private_memory),
      })),
      visual_layout: { nodes: nextLayout },
    },
  };
}

export function removeSharedMemoryStore(
  bp: AgentArchitecture,
  memoryId: string
): AgentArchitecture {
  const nextLayout = { ...(bp.visual_layout?.nodes || {}) };
  delete nextLayout[`memory:${memoryId}`];
  const usedElsewhere =
    bp.orchestrator.id === memoryId ||
    bp.subagents.some((s) => s.id === memoryId) ||
    bp.skills.some((sk) => sk.id === memoryId) ||
    bp.hooks.some((h) => h.id === memoryId) ||
    (bp.mcp_servers || []).some((m) => m.id === memoryId);
  if (!usedElsewhere) {
    delete nextLayout[memoryId];
  }

  const stripBinding = (
    bindings: AgentMemoryBinding[] | undefined,
    privateList: MemoryStoreSpec[] | undefined
  ): AgentMemoryBinding[] => {
    if ((privateList || []).some((pm) => pm.id === memoryId)) {
      return bindings || [];
    }
    return (bindings || []).filter((b) => b.memory_id !== memoryId);
  };

  return {
    ...bp,
    memory_stores: (bp.memory_stores || []).filter((m) => m.id !== memoryId),
    orchestrator: {
      ...bp.orchestrator,
      memory_access: stripBinding(
        bp.orchestrator.memory_access,
        bp.orchestrator.private_memory
      ),
    },
    subagents: bp.subagents.map((sa) => ({
      ...sa,
      memory_access: stripBinding(sa.memory_access, sa.private_memory),
    })),
    visual_layout: { nodes: nextLayout },
  };
}

export function promotePrivateMemoryToShared(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  memoryId: string
): { blueprint: AgentArchitecture; promotedId: string; collided: boolean } | null {
  const privateList = getAgentPrivateMemories(bp, agentKind, agentId);
  const targetStore = privateList.find((pm) => pm.id === memoryId);
  if (!targetStore) return null;

  const existingSharedIds = new Set((bp.memory_stores || []).map((m) => m.id));
  const collided = existingSharedIds.has(targetStore.id);
  const promotedId = collided
    ? getUniqueMemoryId(existingSharedIds, `${targetStore.id}-${agentId}`)
    : targetStore.id;
  const promotedSpec = cloneMemoryStoreSpec(targetStore, promotedId);

  const existingBinding = getAgentMemoryBinding(bp, agentKind, agentId, memoryId);
  let nextBp = updateAgentPrivateMemoryList(bp, agentKind, agentId, (curr) =>
    curr.filter((pm) => pm.id !== memoryId)
  );
  nextBp = updateAgentMemoryAccessList(nextBp, agentKind, agentId, (curr) => {
    const filtered = curr.filter((b) => b.memory_id !== memoryId && b.memory_id !== promotedId);
    return [
      ...filtered,
      {
        memory_id: promotedId,
        access: existingBinding?.access || "read_write",
        instructions: existingBinding?.instructions || "",
      },
    ];
  });

  const pos = findSharedMemoryPosition(nextBp, agentId);
  return {
    promotedId,
    collided,
    blueprint: {
      ...nextBp,
      memory_stores: [...(nextBp.memory_stores || []), promotedSpec],
      visual_layout: {
        nodes: {
          ...(nextBp.visual_layout?.nodes || {}),
          [`memory:${promotedId}`]: pos,
        },
      },
    },
  };
}

export function demoteSharedMemoryToPrivate(
  bp: AgentArchitecture,
  memoryId: string,
  targetKind: AgentKind,
  targetAgentId: string
): { blueprint: AgentArchitecture; privateId: string; collided: boolean } | null {
  const sourceStore = (bp.memory_stores || []).find((m) => m.id === memoryId);
  if (!sourceStore) return null;

  const targetExisting = getAgentPrivateMemories(bp, targetKind, targetAgentId);
  const targetPrivateIds = new Set(targetExisting.map((pm) => pm.id));
  const collided = targetPrivateIds.has(sourceStore.id);
  const privateId = collided
    ? getUniqueMemoryId(targetPrivateIds, sourceStore.id)
    : sourceStore.id;
  const privateSpec = cloneMemoryStoreSpec(sourceStore, privateId);

  const prevBinding = getAgentMemoryBinding(bp, targetKind, targetAgentId, memoryId);
  const strippedBp = removeSharedMemoryStore(bp, memoryId);

  let nextBp = updateAgentPrivateMemoryList(
    strippedBp,
    targetKind,
    targetAgentId,
    (curr) => [...curr, privateSpec]
  );

  if (prevBinding && (prevBinding.access === "read" || prevBinding.instructions.trim())) {
    nextBp = setAgentMemoryAccess(
      nextBp,
      targetKind,
      targetAgentId,
      privateId,
      prevBinding.access,
      prevBinding.instructions
    );
  }

  return {
    blueprint: nextBp,
    privateId,
    collided,
  };
}

export function upsertPrivateMemoryOnAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  store: MemoryStoreSpec
): AgentArchitecture {
  const cleanSpec = cloneMemoryStoreSpec(store, store.id.trim());
  return updateAgentPrivateMemoryList(bp, agentKind, agentId, (curr) => {
    const idx = curr.findIndex((m) => m.id === cleanSpec.id);
    if (idx >= 0) {
      return curr.map((m, i) => (i === idx ? cleanSpec : m));
    }
    return [...curr, cleanSpec];
  });
}

export function removePrivateMemoryFromAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  memoryId: string
): AgentArchitecture {
  let nextBp = updateAgentPrivateMemoryList(bp, agentKind, agentId, (curr) =>
    curr.filter((m) => m.id !== memoryId)
  );
  const isAlsoShared = (nextBp.memory_stores || []).some((m) => m.id === memoryId);
  if (!isAlsoShared) {
    nextBp = updateAgentMemoryAccessList(nextBp, agentKind, agentId, (curr) =>
      curr.filter((b) => b.memory_id !== memoryId)
    );
  }
  return nextBp;
}

export function renamePrivateMemoryOnAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  oldId: string,
  rawNewId: string
): { blueprint: AgentArchitecture; newId: string; error?: string } {
  const candidate = sanitizeMemorySlug(rawNewId);
  if (!candidate) {
    return {
      blueprint: bp,
      newId: oldId,
      error: "Private memory store ID cannot be empty.",
    };
  }
  if (candidate === oldId) {
    return { blueprint: bp, newId: oldId };
  }
  const currentPrivate = getAgentPrivateMemories(bp, agentKind, agentId);
  if (currentPrivate.some((m) => m.id === candidate && m.id !== oldId)) {
    return {
      blueprint: bp,
      newId: oldId,
      error: `Private memory '${candidate}' already exists on '${agentId}'.`,
    };
  }

  let nextBp = updateAgentPrivateMemoryList(bp, agentKind, agentId, (curr) =>
    curr.map((m) =>
      m.id === oldId
        ? { ...m, id: candidate, name: m.name === oldId ? candidate : m.name }
        : m
    )
  );
  nextBp = updateAgentMemoryAccessList(nextBp, agentKind, agentId, (curr) =>
    curr.map((b) => (b.memory_id === oldId ? { ...b, memory_id: candidate } : b))
  );
  return { blueprint: nextBp, newId: candidate };
}

export function ensureMemoryKgMcpInBlueprint(bp: AgentArchitecture): {
  blueprint: AgentArchitecture;
  added: boolean;
} {
  const existing = bp.mcp_servers || [];
  if (existing.some((m) => m.id === MEMORY_KG_MCP_PRESET.id)) {
    return { blueprint: bp, added: false };
  }
  const nextBp: AgentArchitecture = {
    ...bp,
    mcp_servers: [...existing, { ...MEMORY_KG_MCP_PRESET, args: [...MEMORY_KG_MCP_PRESET.args], env: {}, headers: {} }],
  };
  const layoutKey = getSafeMcpLayoutKey(nextBp, MEMORY_KG_MCP_PRESET.id);
  const pos = findIndependentMcpPositionNearAgent(nextBp, bp.orchestrator.id);
  return {
    added: true,
    blueprint: {
      ...nextBp,
      visual_layout: {
        nodes: {
          ...(nextBp.visual_layout?.nodes || {}),
          [layoutKey]: nextBp.visual_layout?.nodes?.[layoutKey] || pos,
        },
      },
    },
  };
}

export interface UnresolvedMemoryReferenceResult {
  missingStores: Array<{
    memoryId: string;
    referencingAgents: Array<{ kind: AgentKind; id: string; name: string }>;
  }>;
  missingMcpServers: Array<{
    mcpServerId: string;
    isEmptyId: boolean;
    referencingStores: Array<{
      scope: "shared" | "private";
      ownerAgentKind?: AgentKind;
      ownerAgentId?: string;
      storeId: string;
    }>;
  }>;
}

export function findUnresolvedMemoryReferences(
  bp: AgentArchitecture
): UnresolvedMemoryReferenceResult {
  const sharedIds = new Set((bp.memory_stores || []).map((m) => m.id));
  const topMcpIds = new Set((bp.mcp_servers || []).map((m) => m.id));

  const missingStoreMap = new Map<
    string,
    Array<{ kind: AgentKind; id: string; name: string }>
  >();
  const missingMcpMap = new Map<
    string,
    {
      isEmptyId: boolean;
      referencingStores: Array<{
        scope: "shared" | "private";
        ownerAgentKind?: AgentKind;
        ownerAgentId?: string;
        storeId: string;
      }>;
    }
  >();

  const recordMissingStore = (
    memoryId: string,
    agent: { kind: AgentKind; id: string; name: string }
  ) => {
    const list = missingStoreMap.get(memoryId) || [];
    if (!list.some((a) => a.kind === agent.kind && a.id === agent.id)) {
      list.push(agent);
    }
    missingStoreMap.set(memoryId, list);
  };

  const recordMissingMcp = (
    rawMcpId: string | null | undefined,
    ref: {
      scope: "shared" | "private";
      ownerAgentKind?: AgentKind;
      ownerAgentId?: string;
      storeId: string;
    }
  ) => {
    const cleaned = rawMcpId?.trim() || "";
    const key = cleaned || "__EMPTY__";
    const entry = missingMcpMap.get(key) || {
      isEmptyId: !cleaned,
      referencingStores: [],
    };
    entry.referencingStores.push(ref);
    missingMcpMap.set(key, entry);
  };

  const inspectAgent = (
    kind: AgentKind,
    id: string,
    name: string,
    bindings: AgentMemoryBinding[] | undefined,
    privateMemories: MemoryStoreSpec[] | undefined,
    embeddedMcps: MCPServerSpec[] | undefined
  ) => {
    const privIds = new Set((privateMemories || []).map((pm) => pm.id));
    const embIds = new Set((embeddedMcps || []).map((em) => em.id));
    for (const b of bindings || []) {
      if (!sharedIds.has(b.memory_id) && !privIds.has(b.memory_id)) {
        recordMissingStore(b.memory_id, { kind, id, name });
      }
    }
    for (const pm of privateMemories || []) {
      if (pm.backend === "mcp") {
        const mid = pm.mcp_server_id?.trim() || "";
        if (!mid || (!topMcpIds.has(mid) && !embIds.has(mid))) {
          recordMissingMcp(mid, {
            scope: "private",
            ownerAgentKind: kind,
            ownerAgentId: id,
            storeId: pm.id,
          });
        }
      }
    }
  };

  inspectAgent(
    "orchestrator",
    bp.orchestrator.id,
    bp.orchestrator.name,
    bp.orchestrator.memory_access,
    bp.orchestrator.private_memory,
    bp.orchestrator.embedded_mcp_servers
  );
  for (const sa of bp.subagents || []) {
    inspectAgent(
      "subagent",
      sa.id,
      sa.name,
      sa.memory_access,
      sa.private_memory,
      sa.embedded_mcp_servers
    );
  }

  for (const store of bp.memory_stores || []) {
    if (store.backend === "mcp") {
      const mid = store.mcp_server_id?.trim() || "";
      if (!mid || !topMcpIds.has(mid)) {
        recordMissingMcp(mid, { scope: "shared", storeId: store.id });
      }
    }
  }

  return {
    missingStores: Array.from(missingStoreMap.entries()).map(
      ([memoryId, referencingAgents]) => ({ memoryId, referencingAgents })
    ),
    missingMcpServers: Array.from(missingMcpMap.entries()).map(
      ([key, data]) => ({
        mcpServerId: data.isEmptyId ? "" : key,
        isEmptyId: data.isEmptyId,
        referencingStores: data.referencingStores,
      })
    ),
  };
}

export function blueprintHasMemoryConfig(bp: AgentArchitecture | null | undefined): boolean {
  if (!bp) return false;
  if ((bp.memory_stores || []).length > 0 || bp.auto_generate_memory_skills) {
    return true;
  }
  if (
    (bp.orchestrator.memory_access || []).length > 0 ||
    (bp.orchestrator.private_memory || []).length > 0 ||
    Boolean(bp.orchestrator.native_memory_scope)
  ) {
    return true;
  }
  return (bp.subagents || []).some(
    (sa) =>
      (sa.memory_access || []).length > 0 ||
      (sa.private_memory || []).length > 0 ||
      Boolean(sa.native_memory_scope)
  );
}
