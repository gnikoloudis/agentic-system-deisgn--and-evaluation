import type { AgentArchitecture, MCPServerSpec } from "../types";

export type AgentKind = "orchestrator" | "subagent";

export interface ConnectedAgentRef {
  kind: AgentKind;
  id: string;
  name: string;
}

export function cloneMcpSpec(srv: MCPServerSpec, overrideId?: string): MCPServerSpec {
  return {
    id: overrideId !== undefined ? overrideId : srv.id,
    description: srv.description || "",
    transport: srv.transport,
    command: srv.command ?? null,
    args: [...(srv.args || [])],
    cwd: srv.cwd ?? null,
    url: srv.url ?? null,
    headers: { ...(srv.headers || {}) },
    env: { ...(srv.env || {}) },
  };
}

export function getAgentIdsSet(bp: AgentArchitecture): Set<string> {
  return new Set([bp.orchestrator.id, ...bp.subagents.map((s) => s.id)]);
}

export function getSafeMcpLayoutKey(bp: AgentArchitecture, mcpId: string): string {
  const prefixed = `mcp:${mcpId}`;
  const layout = bp.visual_layout?.nodes || {};
  if (
    Boolean(layout[prefixed]) ||
    getAgentIdsSet(bp).has(mcpId) ||
    (bp.skills || []).some((sk) => sk.id === mcpId) ||
    (bp.hooks || []).some((h) => h.id === mcpId)
  ) {
    return prefixed;
  }
  return mcpId;
}

export function getAgentEmbeddedMcps(
  bp: AgentArchitecture,
  kind: AgentKind,
  agentId: string
): MCPServerSpec[] {
  if (kind === "orchestrator") {
    return bp.orchestrator.embedded_mcp_servers || [];
  }
  const sa = bp.subagents.find((s) => s.id === agentId);
  return sa?.embedded_mcp_servers || [];
}

export function getAgentsConnectedToIndependentMcp(
  bp: AgentArchitecture,
  mcpId: string
): ConnectedAgentRef[] {
  const connected: ConnectedAgentRef[] = [];
  if ((bp.orchestrator.mcp_servers || []).includes(mcpId)) {
    connected.push({
      kind: "orchestrator",
      id: bp.orchestrator.id,
      name: bp.orchestrator.name,
    });
  }
  for (const sa of bp.subagents || []) {
    if ((sa.mcp_servers || []).includes(mcpId)) {
      connected.push({
        kind: "subagent",
        id: sa.id,
        name: sa.name,
      });
    }
  }
  return connected;
}

export function computeUniqueMcpId(existingIds: Set<string>, preferredId: string): string {
  const cleanBase = preferredId.trim().replace(/\s+/g, "-") || "mcp_server";
  if (!existingIds.has(cleanBase)) return cleanBase;
  let suffix = 2;
  while (existingIds.has(`${cleanBase}_${suffix}`)) {
    suffix += 1;
  }
  return `${cleanBase}_${suffix}`;
}

export function findIndependentMcpPositionNearAgent(
  bp: AgentArchitecture,
  agentId: string
): { x: number; y: number } {
  const layout = bp.visual_layout?.nodes || {};
  const agentIds = getAgentIdsSet(bp);

  let agentPos: { x: number; y: number };
  if (agentId === bp.orchestrator.id) {
    agentPos = layout[`orchestrator:${agentId}`] || layout[agentId] || { x: 380, y: 40 };
  } else {
    const idx = bp.subagents.findIndex((s) => s.id === agentId);
    agentPos =
      layout[`subagent:${agentId}`] ||
      layout[agentId] || {
        x: 100 + Math.max(0, idx) * 290,
        y: 230,
      };
  }

  const existingMcpPositions = (bp.mcp_servers || []).map((m, idx) => {
    const pos =
      layout[`mcp:${m.id}`] ||
      (!agentIds.has(m.id) ? layout[m.id] : undefined) || {
        x: 680,
        y: 300 + idx * 130,
      };
    return pos;
  });

  let candidate = {
    x: Math.round(agentPos.x + 310),
    y: Math.round(agentPos.y + 40),
  };

  let guard = 0;
  while (
    guard < 50 &&
    existingMcpPositions.some(
      (p) => Math.abs(p.x - candidate.x) < 180 && Math.abs(p.y - candidate.y) < 95
    )
  ) {
    candidate = { x: candidate.x, y: candidate.y + 120 };
    guard += 1;
  }

  return candidate;
}

function updateAgentEmbeddedList(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  updater: (curr: MCPServerSpec[]) => MCPServerSpec[]
): AgentArchitecture {
  if (agentKind === "orchestrator") {
    return {
      ...bp,
      orchestrator: {
        ...bp.orchestrator,
        embedded_mcp_servers: updater(bp.orchestrator.embedded_mcp_servers || []),
      },
    };
  }
  return {
    ...bp,
    subagents: bp.subagents.map((sa) =>
      sa.id === agentId
        ? { ...sa, embedded_mcp_servers: updater(sa.embedded_mcp_servers || []) }
        : sa
    ),
  };
}

function updateAgentSharedIds(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  updater: (curr: string[]) => string[]
): AgentArchitecture {
  if (agentKind === "orchestrator") {
    return {
      ...bp,
      orchestrator: {
        ...bp.orchestrator,
        mcp_servers: updater(bp.orchestrator.mcp_servers || []),
      },
    };
  }
  return {
    ...bp,
    subagents: bp.subagents.map((sa) =>
      sa.id === agentId ? { ...sa, mcp_servers: updater(sa.mcp_servers || []) } : sa
    ),
  };
}

function removeIndependentMcpLayoutKeys(
  bp: AgentArchitecture,
  mcpId: string
): Record<string, { x: number; y: number }> {
  const nextLayout = { ...(bp.visual_layout?.nodes || {}) };
  delete nextLayout[`mcp:${mcpId}`];
  const nonMcpUsesId =
    bp.orchestrator.id === mcpId ||
    bp.subagents.some((s) => s.id === mcpId) ||
    (bp.skills || []).some((sk) => sk.id === mcpId) ||
    (bp.hooks || []).some((h) => h.id === mcpId);
  if (!nonMcpUsesId) {
    delete nextLayout[mcpId];
  }
  return nextLayout;
}

export function promoteEmbeddedMcpToIndependent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  mcpId: string
): { blueprint: AgentArchitecture; promotedId: string; collided: boolean } | null {
  const embeddedList = getAgentEmbeddedMcps(bp, agentKind, agentId);
  const targetSrv = embeddedList.find((m) => m.id === mcpId);
  if (!targetSrv) return null;

  const existingIndepIds = new Set((bp.mcp_servers || []).map((m) => m.id));
  const collided = existingIndepIds.has(targetSrv.id);
  const promotedId = collided
    ? computeUniqueMcpId(existingIndepIds, `${targetSrv.id}_${agentId}`)
    : targetSrv.id;
  const promotedSpec = cloneMcpSpec(targetSrv, promotedId);

  let nextBp = updateAgentEmbeddedList(bp, agentKind, agentId, (curr) =>
    curr.filter((m) => m.id !== mcpId)
  );
  nextBp = updateAgentSharedIds(nextBp, agentKind, agentId, (curr) =>
    curr.includes(promotedId) ? curr : [...curr, promotedId]
  );

  const pos = findIndependentMcpPositionNearAgent(nextBp, agentId);
  const withIndep: AgentArchitecture = {
    ...nextBp,
    mcp_servers: [...(nextBp.mcp_servers || []), promotedSpec],
  };
  const layoutKey = getSafeMcpLayoutKey(withIndep, promotedId);

  return {
    promotedId,
    collided,
    blueprint: {
      ...withIndep,
      visual_layout: {
        nodes: {
          ...(withIndep.visual_layout?.nodes || {}),
          [layoutKey]: pos,
        },
      },
    },
  };
}

export function moveIndependentMcpToEmbedded(
  bp: AgentArchitecture,
  mcpId: string,
  targetKind: AgentKind,
  targetAgentId: string
): { blueprint: AgentArchitecture; embeddedId: string; collided: boolean } {
  const sourceSrv = (bp.mcp_servers || []).find((m) => m.id === mcpId);
  if (!sourceSrv) {
    return { blueprint: bp, embeddedId: mcpId, collided: false };
  }

  const targetExisting = getAgentEmbeddedMcps(bp, targetKind, targetAgentId);
  const targetEmbIds = new Set(targetExisting.map((m) => m.id));
  const collided = targetEmbIds.has(sourceSrv.id);
  const embeddedId = collided ? computeUniqueMcpId(targetEmbIds, sourceSrv.id) : sourceSrv.id;
  const embeddedSpec = cloneMcpSpec(sourceSrv, embeddedId);

  const nextLayout = removeIndependentMcpLayoutKeys(bp, mcpId);
  const strippedBp: AgentArchitecture = {
    ...bp,
    mcp_servers: (bp.mcp_servers || []).filter((m) => m.id !== mcpId),
    orchestrator: {
      ...bp.orchestrator,
      mcp_servers: (bp.orchestrator.mcp_servers || []).filter((m) => m !== mcpId),
    },
    subagents: bp.subagents.map((sa) => ({
      ...sa,
      mcp_servers: (sa.mcp_servers || []).filter((m) => m !== mcpId),
    })),
    visual_layout: { nodes: nextLayout },
  };

  const finalBp = updateAgentEmbeddedList(strippedBp, targetKind, targetAgentId, (curr) => [
    ...curr,
    embeddedSpec,
  ]);

  return {
    blueprint: finalBp,
    embeddedId,
    collided,
  };
}

export function cloneIndependentMcpToEmbedded(
  bp: AgentArchitecture,
  mcpId: string,
  targetKind: AgentKind,
  targetAgentId: string
): { blueprint: AgentArchitecture; embeddedId: string; collided: boolean } {
  const sourceSrv = (bp.mcp_servers || []).find((m) => m.id === mcpId);
  if (!sourceSrv) {
    return { blueprint: bp, embeddedId: mcpId, collided: false };
  }

  const targetExisting = getAgentEmbeddedMcps(bp, targetKind, targetAgentId);
  const targetEmbIds = new Set(targetExisting.map((m) => m.id));
  const collided = targetEmbIds.has(sourceSrv.id);
  const embeddedId = collided ? computeUniqueMcpId(targetEmbIds, sourceSrv.id) : sourceSrv.id;
  const clonedSpec = cloneMcpSpec(sourceSrv, embeddedId);

  let nextBp = updateAgentEmbeddedList(bp, targetKind, targetAgentId, (curr) => [
    ...curr,
    clonedSpec,
  ]);
  nextBp = updateAgentSharedIds(nextBp, targetKind, targetAgentId, (curr) =>
    curr.filter((m) => m !== mcpId)
  );

  return {
    blueprint: nextBp,
    embeddedId,
    collided,
  };
}

export function createIndependentMcpNearAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  spec?: Partial<MCPServerSpec>
): { blueprint: AgentArchitecture; createdId: string } {
  const existing = bp.mcp_servers || [];
  const existingIds = new Set(existing.map((m) => m.id));
  const preferred =
    spec?.id && spec.id.trim()
      ? spec.id.trim()
      : `mcp_server_${existing.length + 1}`;
  const createdId = computeUniqueMcpId(existingIds, preferred);

  const newSpec: MCPServerSpec = {
    id: createdId,
    description:
      spec?.description ?? "Custom MCP server exposing external tools or data",
    transport: spec?.transport || "stdio",
    command:
      (spec?.transport || "stdio") === "stdio" ? (spec?.command ?? "npx") : null,
    args:
      (spec?.transport || "stdio") === "stdio"
        ? [...(spec?.args || ["-y", "@modelcontextprotocol/server-filesystem", "."])]
        : [],
    cwd: spec?.cwd ?? null,
    url: spec?.url ?? null,
    headers: { ...(spec?.headers || {}) },
    env: { ...(spec?.env || {}) },
  };

  const pos = findIndependentMcpPositionNearAgent(bp, agentId);
  let nextBp = updateAgentSharedIds(
    {
      ...bp,
      mcp_servers: [...existing, newSpec],
    },
    agentKind,
    agentId,
    (curr) => (curr.includes(createdId) ? curr : [...curr, createdId])
  );

  const layoutKey = getSafeMcpLayoutKey(nextBp, createdId);
  nextBp = {
    ...nextBp,
    visual_layout: {
      nodes: {
        ...(nextBp.visual_layout?.nodes || {}),
        [layoutKey]: pos,
      },
    },
  };

  return { blueprint: nextBp, createdId };
}

export function upsertEmbeddedMcpOnAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  spec: MCPServerSpec
): AgentArchitecture {
  const cleanSpec = cloneMcpSpec(spec, spec.id.trim());
  return updateAgentEmbeddedList(bp, agentKind, agentId, (curr) => {
    const idx = curr.findIndex((m) => m.id === cleanSpec.id);
    if (idx >= 0) {
      return curr.map((m, i) => (i === idx ? cleanSpec : m));
    }
    return [...curr, cleanSpec];
  });
}

export function removeEmbeddedMcpFromAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  mcpId: string
): AgentArchitecture {
  return updateAgentEmbeddedList(bp, agentKind, agentId, (curr) =>
    curr.filter((m) => m.id !== mcpId)
  );
}

export function renameEmbeddedMcpOnAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  oldId: string,
  rawNewId: string
): { blueprint: AgentArchitecture; newId: string; error?: string } {
  const candidate = rawNewId.trim().replace(/\s+/g, "-");
  if (!candidate) {
    return {
      blueprint: bp,
      newId: oldId,
      error: "Embedded MCP server ID cannot be empty.",
    };
  }
  if (candidate === oldId) {
    return { blueprint: bp, newId: oldId };
  }
  const currentEmbedded = getAgentEmbeddedMcps(bp, agentKind, agentId);
  if (currentEmbedded.some((m) => m.id === candidate && m.id !== oldId)) {
    return {
      blueprint: bp,
      newId: oldId,
      error: `Embedded MCP '${candidate}' already exists on '${agentId}'.`,
    };
  }
  return {
    newId: candidate,
    blueprint: updateAgentEmbeddedList(bp, agentKind, agentId, (curr) =>
      curr.map((m) => (m.id === oldId ? { ...m, id: candidate } : m))
    ),
  };
}

export function toggleIndependentMcpForAgent(
  bp: AgentArchitecture,
  agentKind: AgentKind,
  agentId: string,
  mcpId: string
): AgentArchitecture {
  return updateAgentSharedIds(bp, agentKind, agentId, (curr) =>
    curr.includes(mcpId) ? curr.filter((m) => m !== mcpId) : [...curr, mcpId]
  );
}
