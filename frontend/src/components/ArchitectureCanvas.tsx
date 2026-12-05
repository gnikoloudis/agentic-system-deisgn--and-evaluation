import React, { useCallback, useEffect, useMemo, useRef } from "react";
import {
  ReactFlow,
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  MiniMap,
  Panel,
  getBezierPath,
  useNodesState,
  useEdgesState,
  MarkerType,
  type Node,
  type Edge,
  type EdgeProps,
  type Connection,
  Handle,
  Position,
} from "@xyflow/react";
import {
  AlertTriangle,
  Bot,
  Cpu,
  Database,
  Globe,
  Layers,
  ShieldAlert,
  Sparkles,
  UserCheck,
  Wrench,
  Lock,
  Terminal,
} from "lucide-react";
import type {
  AgentArchitecture,
  EdgeType,
  HarnessModelsConfig,
  HarnessType,
  MCPServerSpec,
  MemoryBackend,
  MemoryKind,
  MemoryLifetime,
  NativeMemoryScope,
} from "../types";
import { getAgentsConnectedToIndependentMcp } from "../utils/mcpScope";
import {
  defaultResolvedMemoryPath,
  getAgentMemoryBinding,
  getAgentsBoundToMemory,
  removeSharedMemoryStore,
  setAgentMemoryAccess,
} from "../utils/memoryScope";
import {
  PATTERN_META,
  deriveNodePatternBadge,
  formatPatternCapabilitySummary,
  getEdgeVisualConfig,
} from "../utils/patterns";
import { getEffectiveRoleDescription, getRoleForSubagent } from "../utils/roles";

const FIT_VIEW_OPTIONS = { padding: 0.22 } as const;

export type CanvasNodeKind =
  | "orchestrator"
  | "subagent"
  | "skill"
  | "hook"
  | "mcp"
  | "memory";

export function makeCanvasNodeKey(kind: CanvasNodeKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseCanvasNodeKey(key: string): { kind: CanvasNodeKind | null; id: string } {
  const prefixes: CanvasNodeKind[] = [
    "orchestrator",
    "subagent",
    "skill",
    "hook",
    "mcp",
    "memory",
  ];
  for (const kind of prefixes) {
    const prefix = `${kind}:`;
    if (key.startsWith(prefix)) {
      return { kind, id: key.slice(prefix.length) };
    }
  }
  return { kind: null, id: key };
}

interface AgentMcpBindingItem {
  id: string;
  transport: "stdio" | "sse" | "http" | "missing";
  summary: string;
  cwd?: string | null;
}

interface CustomNodeData extends Record<string, unknown> {
  label: string;
  nodeType: CanvasNodeKind;
  nodeTypeLabelOverride?: string | null;
  patternBadge?: string | null;
  subtitle: string;
  roleId?: string | null;
  roleName?: string | null;
  roleMissing?: boolean;
  model?: string;
  resolvedModel?: string;
  allowWrite?: boolean;
  allowShell?: boolean;
  allowNetwork?: boolean;
  toolsCount?: number;
  connectedAgentsCount?: number;
  mcpBindings?: AgentMcpBindingItem[];
  privateMemoryCount?: number;
  nativeMemoryScope?: NativeMemoryScope | null;
  memoryBackend?: MemoryBackend;
  memoryKind?: MemoryKind;
  memoryLifetime?: MemoryLifetime;
  memoryResolvedPath?: string | null;
  memoryMcpServerId?: string | null;
  onSelectAgentMcp?: (agentCanvasKey: string, mcpId: string) => void;
  canvasKey?: string;
  isActive?: boolean;
  isSelected?: boolean;
}

interface PatternEdgeData extends Record<string, unknown> {
  labelText: string;
  edgeType: EdgeType;
  artifactSchema?: string | null;
  badgeText?: string;
  labelColor?: string;
  curveOffset: number;
  stroke: string;
  strokeDasharray?: string;
}

function areMcpBindingsEqual(
  a?: AgentMcpBindingItem[],
  b?: AgentMcpBindingItem[]
): boolean {
  if (a === b) return true;
  const listA = a || [];
  const listB = b || [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    if (
      listA[i].id !== listB[i].id ||
      listA[i].transport !== listB[i].transport ||
      listA[i].summary !== listB[i].summary ||
      (listA[i].cwd || null) !== (listB[i].cwd || null)
    ) {
      return false;
    }
  }
  return true;
}

function areNodeDataEqual(a: CustomNodeData, b: CustomNodeData): boolean {
  return (
    a.label === b.label &&
    a.nodeType === b.nodeType &&
    (a.nodeTypeLabelOverride || null) === (b.nodeTypeLabelOverride || null) &&
    (a.patternBadge || null) === (b.patternBadge || null) &&
    a.subtitle === b.subtitle &&
    (a.roleId || null) === (b.roleId || null) &&
    (a.roleName || null) === (b.roleName || null) &&
    Boolean(a.roleMissing) === Boolean(b.roleMissing) &&
    a.model === b.model &&
    a.resolvedModel === b.resolvedModel &&
    Boolean(a.allowWrite) === Boolean(b.allowWrite) &&
    Boolean(a.allowShell) === Boolean(b.allowShell) &&
    Boolean(a.allowNetwork) === Boolean(b.allowNetwork) &&
    (a.toolsCount ?? 0) === (b.toolsCount ?? 0) &&
    (a.connectedAgentsCount ?? 0) === (b.connectedAgentsCount ?? 0) &&
    (a.privateMemoryCount ?? 0) === (b.privateMemoryCount ?? 0) &&
    (a.nativeMemoryScope || null) === (b.nativeMemoryScope || null) &&
    a.memoryBackend === b.memoryBackend &&
    a.memoryKind === b.memoryKind &&
    a.memoryLifetime === b.memoryLifetime &&
    (a.memoryResolvedPath || null) === (b.memoryResolvedPath || null) &&
    (a.memoryMcpServerId || null) === (b.memoryMcpServerId || null) &&
    a.canvasKey === b.canvasKey &&
    Boolean(a.isActive) === Boolean(b.isActive) &&
    Boolean(a.isSelected) === Boolean(b.isSelected) &&
    a.onSelectAgentMcp === b.onSelectAgentMcp &&
    areMcpBindingsEqual(a.mcpBindings, b.mcpBindings)
  );
}

function ArchitectureNodeCard({ data }: { data: CustomNodeData }) {
  const badgeStyles: Record<CanvasNodeKind, string> = {
    orchestrator:
      "border-indigo-500/80 bg-gradient-to-br from-indigo-950/95 via-slate-900 to-slate-900 shadow-lg shadow-indigo-500/15",
    subagent:
      "border-cyan-500/70 bg-gradient-to-br from-cyan-950/90 via-slate-900 to-slate-900 shadow-lg shadow-cyan-500/10",
    skill:
      "border-emerald-500/70 bg-gradient-to-br from-emerald-950/85 via-slate-900 to-slate-900",
    hook:
      "border-amber-500/75 bg-gradient-to-br from-amber-950/85 via-slate-900 to-slate-900",
    mcp: "border-purple-500/70 bg-gradient-to-br from-purple-950/85 via-slate-900 to-slate-900",
    memory:
      "border-rose-500/75 bg-gradient-to-br from-rose-950/90 via-slate-900 to-slate-900 shadow-lg shadow-rose-500/10",
  };

  const typeLabel: Record<CanvasNodeKind, string> = {
    orchestrator: "ROOT ORCHESTRATOR",
    subagent: "SUBAGENT",
    skill: "SKILL / COMMAND",
    hook: "GUARDRAIL HOOK",
    mcp: "INDEPENDENT MCP",
    memory: "MEMORY STORE",
  };

  const IconComponent =
    data.nodeType === "orchestrator"
      ? Cpu
      : data.nodeType === "subagent"
      ? Bot
      : data.nodeType === "skill"
      ? Sparkles
      : data.nodeType === "hook"
      ? ShieldAlert
      : data.nodeType === "memory"
      ? Database
      : Wrench;

  const mcpBindings = data.mcpBindings || [];
  const hasMcps = mcpBindings.length > 0;
  const privateMemCount = data.privateMemoryCount ?? 0;

  return (
    <div
      className={`${
        hasMcps ? "min-w-[250px] max-w-[300px]" : "min-w-[235px] max-w-[270px]"
      } rounded-xl border-2 px-3.5 py-3 transition-all ${
        badgeStyles[data.nodeType]
      } ${
        data.isActive
          ? "ring-4 ring-emerald-400/80 scale-105 animate-pulse"
          : data.isSelected
          ? "ring-2 ring-white/90"
          : ""
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!h-3 !w-3 !bg-indigo-400 !border-2 !border-slate-950"
      />
      <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-full bg-slate-800/90 text-slate-200 border border-slate-700">
          <IconComponent
            className={`w-3 h-3 ${
              data.nodeType === "memory" ? "text-rose-400" : "text-indigo-400"
            }`}
          />
          {data.nodeTypeLabelOverride || typeLabel[data.nodeType]}
        </span>
        {data.patternBadge && (
          <span className="inline-flex items-center text-[9px] font-bold px-2 py-0.5 rounded-full bg-indigo-950/90 text-indigo-200 border border-indigo-500/60 shrink-0">
            {data.patternBadge}
          </span>
        )}
        {hasMcps && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-950/90 text-purple-200 border border-purple-500/60 shrink-0">
            <Wrench className="w-2.5 h-2.5 text-purple-300" />
            Embedded ×{mcpBindings.length}
          </span>
        )}
        {privateMemCount > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-950/90 text-rose-200 border border-rose-500/60 shrink-0">
            <Database className="w-2.5 h-2.5 text-rose-300" />
            Private Mem ×{privateMemCount}
          </span>
        )}
      </div>

      {data.nodeType === "memory" && (
        <div className="mb-1.5 flex items-center gap-1 flex-wrap">
          {data.memoryBackend && (
            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-950/90 text-rose-200 border border-rose-600/60">
              {data.memoryBackend}
            </span>
          )}
          {data.memoryKind && (
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-200 border border-slate-700">
              {data.memoryKind}
            </span>
          )}
          {data.memoryLifetime && (
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
              {data.memoryLifetime}
            </span>
          )}
          {typeof data.connectedAgentsCount === "number" && (
            <span
              className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                data.connectedAgentsCount >= 2
                  ? "bg-rose-950/80 text-rose-200 border-rose-500/60"
                  : data.connectedAgentsCount === 1
                    ? "bg-cyan-950/80 text-cyan-200 border-cyan-700/60"
                    : "bg-slate-800/90 text-slate-400 border-slate-700"
              }`}
            >
              {data.connectedAgentsCount >= 2
                ? `Shared · ${data.connectedAgentsCount} agents`
                : data.connectedAgentsCount === 1
                  ? "1 agent"
                  : "Unassigned"}
            </span>
          )}
          {data.memoryResolvedPath && (
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-950 text-rose-200/90 border border-rose-900/50 truncate max-w-full">
              {data.memoryResolvedPath}
            </span>
          )}
          {data.memoryBackend === "mcp" && data.memoryMcpServerId && (
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-purple-950/90 text-purple-200 border border-purple-700/60 truncate max-w-full">
              mcp: {data.memoryMcpServerId}
            </span>
          )}
          {data.memoryBackend === "native" && data.nativeMemoryScope && (
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-950 text-rose-200 border border-rose-800/60">
              scope: {data.nativeMemoryScope}
            </span>
          )}
        </div>
      )}

      {data.nodeType === "mcp" && typeof data.connectedAgentsCount === "number" && (
        <div className="mb-1.5 flex items-center gap-1 flex-wrap">
          <span
            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
              data.connectedAgentsCount >= 2
                ? "bg-purple-950/90 text-purple-200 border-purple-500/60"
                : data.connectedAgentsCount === 1
                  ? "bg-cyan-950/80 text-cyan-200 border-cyan-700/60"
                  : "bg-slate-800/90 text-slate-400 border-slate-700"
            }`}
          >
            {data.connectedAgentsCount >= 2
              ? `Shared · ${data.connectedAgentsCount} agents`
              : data.connectedAgentsCount === 1
                ? "Connected · 1 agent"
                : "Unassigned"}
          </span>
        </div>
      )}

      {data.model && (
        <div className="mb-1.5 flex items-center gap-1 flex-wrap">
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950/90 text-cyan-300 border border-cyan-800/60 truncate max-w-full">
            {data.resolvedModel && data.resolvedModel !== data.model
              ? `${data.model} → ${data.resolvedModel}`
              : data.resolvedModel || data.model}
          </span>
        </div>
      )}

      {data.nodeType === "subagent" && data.roleId && (
        <div className="mb-1.5 flex items-center gap-1 flex-wrap">
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border truncate max-w-full ${
              data.roleMissing
                ? "bg-amber-950/90 text-amber-200 border-amber-500/70"
                : "bg-teal-950/90 text-teal-200 border-teal-600/70"
            }`}
            title={
              data.roleMissing
                ? `Unresolved role_id '${data.roleId}'`
                : `Linked Role: ${data.roleName || data.roleId} (${data.roleId})`
            }
          >
            {data.roleMissing ? (
              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
            ) : (
              <UserCheck className="w-2.5 h-2.5 shrink-0" />
            )}
            {data.roleMissing
              ? `Role missing: ${data.roleId}`
              : data.roleName
                ? `${data.roleName} (${data.roleId})`
                : data.roleId}
          </span>
        </div>
      )}

      <div className="font-semibold text-sm text-white truncate">{data.label}</div>
      <div className="text-xs text-slate-300/90 line-clamp-2 mt-0.5 leading-relaxed">
        {data.subtitle}
      </div>

      {(data.nodeType === "orchestrator" || data.nodeType === "subagent") && (
        <>
          <div className="flex items-center flex-wrap gap-1.5 mt-2.5 pt-2 border-t border-slate-800/80 text-[10px] text-slate-300">
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded ${
                data.allowWrite
                  ? "bg-emerald-950/80 text-emerald-300 border border-emerald-700/50"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              <Lock className="w-2.5 h-2.5" />
              {data.allowWrite ? "Write: ON" : "Read-Only"}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded ${
                data.allowShell
                  ? "bg-indigo-950/80 text-indigo-300 border border-indigo-700/50"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              <Terminal className="w-2.5 h-2.5" />
              {data.allowShell ? "Shell: ON" : "No Shell"}
            </span>
            {data.allowNetwork && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/80 text-sky-300 border border-sky-700/50">
                <Globe className="w-2.5 h-2.5" />
                Net: ON
              </span>
            )}
            {typeof data.toolsCount === "number" && data.toolsCount > 0 && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-700/80">
                {data.toolsCount} tools
              </span>
            )}
            {data.nativeMemoryScope && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-950/80 text-rose-300 border border-rose-700/50">
                <Database className="w-2.5 h-2.5" />
                Native: {data.nativeMemoryScope}
              </span>
            )}
          </div>

          {hasMcps && (
            <div className="rounded-lg border border-purple-500/45 bg-purple-950/35 px-2 py-1.5 mt-2 space-y-1">
              <div className="text-[9px] font-bold uppercase tracking-wider text-purple-300/90">
                Embedded MCPs (Private)
              </div>
              {mcpBindings.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (data.canvasKey && data.onSelectAgentMcp) {
                      data.onSelectAgentMcp(data.canvasKey, b.id);
                    }
                  }}
                  title={`Click to configure private embedded MCP '${b.id}'`}
                  className="nodrag nopan w-full text-left rounded bg-slate-950/75 hover:bg-purple-950/70 border border-purple-800/50 hover:border-purple-400/70 px-1.5 py-1 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[10px] font-semibold text-purple-200 truncate">
                      {b.id}
                    </span>
                    <span
                      className={`text-[8px] font-bold uppercase px-1 py-0.2 rounded shrink-0 ${
                        b.transport === "missing"
                          ? "bg-amber-950 text-amber-300 border border-amber-600/60"
                          : "bg-purple-900/80 text-purple-200 border border-purple-600/60"
                      }`}
                    >
                      {b.transport === "missing" ? "MISSING" : b.transport.toUpperCase()}
                    </span>
                  </div>
                  <div className="font-mono text-[9px] text-slate-400 truncate mt-0.5">
                    {b.summary}
                    {b.cwd ? ` · cwd: ${b.cwd}` : ""}
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-3 !w-3 !bg-cyan-400 !border-2 !border-slate-950"
      />
    </div>
  );
}

function ArchitectureFlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerStart,
  markerEnd,
  data,
}: EdgeProps<Edge<PatternEdgeData>>) {
  const curveOffset = data?.curveOffset ?? 0;
  let edgePath = "";
  let labelX = (sourceX + targetX) / 2;
  let labelY = (sourceY + targetY) / 2;

  if (Math.abs(curveOffset) > 0.5) {
    const dx = targetX - sourceX;
    const dy = targetY - sourceY;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const cx = labelX + nx * curveOffset;
    const cy = labelY + ny * curveOffset;
    edgePath = `M ${sourceX} ${sourceY} Q ${cx} ${cy} ${targetX} ${targetY}`;
    labelX = 0.25 * sourceX + 0.5 * cx + 0.25 * targetX;
    labelY = 0.25 * sourceY + 0.5 * cy + 0.25 * targetY;
  } else {
    const [bezierPath, bx, by] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
    edgePath = bezierPath;
    labelX = bx;
    labelY = by;
  }

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={style}
        markerStart={markerStart}
        markerEnd={markerEnd}
      />
      {(data?.labelText || data?.artifactSchema) && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: "all",
            }}
            className="nodrag nopan flex flex-col items-center gap-0.5 max-w-[230px]"
          >
            {data?.artifactSchema && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-950/95 border border-indigo-500/70 text-[9px] font-mono font-semibold text-indigo-200 shadow-sm truncate max-w-full">
                Schema: {data.artifactSchema}
              </span>
            )}
            <div
              style={{ color: data?.labelColor || "#e2e8f0" }}
              className="px-2 py-0.5 rounded-md bg-slate-900/95 border border-slate-700/80 text-[10px] font-semibold shadow-sm flex items-center gap-1 max-w-full"
            >
              {data?.badgeText && (
                <span className="text-[8px] font-bold uppercase px-1 py-0.2 rounded bg-slate-800 border border-slate-600/80 shrink-0">
                  {data.badgeText}
                </span>
              )}
              <span className="truncate">{data?.labelText}</span>
            </div>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = {
  architectureNode: ArchitectureNodeCard,
};

const edgeTypes = {
  patternEdge: ArchitectureFlowEdge,
};

interface Props {
  blueprint: AgentArchitecture;
  targetHarness: HarnessType;
  harnessModels?: HarnessModelsConfig | null;
  activeAgentId?: string | null;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  onSelectAgentMcp?: (agentCanvasKey: string, mcpId: string) => void;
  onUpdateBlueprint: (updated: AgentArchitecture) => void;
}

export const ArchitectureCanvas: React.FC<Props> = ({
  blueprint,
  targetHarness,
  harnessModels,
  activeAgentId,
  selectedNodeId,
  onSelectNode,
  onSelectAgentMcp,
  onUpdateBlueprint,
}) => {
  const onSelectAgentMcpRef = useRef(onSelectAgentMcp);
  useEffect(() => {
    onSelectAgentMcpRef.current = onSelectAgentMcp;
  }, [onSelectAgentMcp]);

  const stableOnSelectAgentMcp = useCallback(
    (agentCanvasKey: string, mcpId: string) => {
      onSelectAgentMcpRef.current?.(agentCanvasKey, mcpId);
    },
    []
  );

  const resolveNodeModel = useCallback(
    (tierOrId: string, overrides?: Record<string, string>) => {
      if (overrides && overrides[targetHarness]?.trim()) {
        return overrides[targetHarness].trim();
      }
      const tierMap = harnessModels?.tier_map?.[targetHarness] || {};
      return tierMap[tierOrId] || tierOrId;
    },
    [targetHarness, harnessModels]
  );

  const initialNodesAndEdges = useMemo(() => {
    const layout = blueprint.visual_layout?.nodes || {};
    const flowNodes: Node[] = [];

    const agentIds = new Set([
      blueprint.orchestrator.id,
      ...blueprint.subagents.map((s) => s.id),
    ]);
    const skillIds = new Set(blueprint.skills.map((s) => s.id));
    const hookIds = new Set(blueprint.hooks.map((h) => h.id));
    const mcpIds = new Set((blueprint.mcp_servers || []).map((m) => m.id));
    const memoryIds = new Set((blueprint.memory_stores || []).map((m) => m.id));

    const parsedSelected = selectedNodeId ? parseCanvasNodeKey(selectedNodeId) : null;
    const isNodeSelected = (kind: CanvasNodeKind, id: string): boolean => {
      if (!parsedSelected) return false;
      if (parsedSelected.kind) {
        return parsedSelected.kind === kind && parsedSelected.id === id;
      }
      return parsedSelected.id === id;
    };

    const agentPositions = new Map<string, { x: number; y: number }>();

    const getNodePosition = (
      kind: CanvasNodeKind,
      id: string,
      defaultPos: { x: number; y: number }
    ): { x: number; y: number } => {
      const prefixed = layout[makeCanvasNodeKey(kind, id)];
      if (prefixed) return prefixed;
      if (kind === "memory") {
        const collidesWithOther =
          agentIds.has(id) || skillIds.has(id) || hookIds.has(id) || mcpIds.has(id);
        return (!collidesWithOther && layout[id]) || defaultPos;
      }
      if (kind === "mcp" && agentIds.has(id)) {
        const agentPos = agentPositions.get(id);
        if (agentPos) {
          return { x: agentPos.x + 310, y: agentPos.y + 80 };
        }
      }
      return layout[id] || defaultPos;
    };

    const buildEmbeddedMcpBindings = (
      embeddedList: MCPServerSpec[] = []
    ): AgentMcpBindingItem[] =>
      embeddedList.map((srv) => {
        const summary =
          srv.transport === "stdio"
            ? `${srv.command || "npx"} ${(srv.args || []).slice(0, 2).join(" ")}`.trim()
            : srv.url || srv.transport;
        return {
          id: srv.id,
          transport: srv.transport,
          summary,
          cwd: srv.cwd || null,
        };
      });

    // 1. Root Orchestrator
    const orchCanvasKey = makeCanvasNodeKey("orchestrator", blueprint.orchestrator.id);
    const orchPos = getNodePosition("orchestrator", blueprint.orchestrator.id, { x: 380, y: 40 });
    agentPositions.set(blueprint.orchestrator.id, orchPos);
    flowNodes.push({
      id: orchCanvasKey,
      type: "architectureNode",
      position: orchPos,
      data: {
        label: blueprint.orchestrator.name,
        nodeType: "orchestrator",
        nodeTypeLabelOverride:
          blueprint.topology.pattern === "swarm-p2p" ? "ENTRY PEER (P2P)" : null,
        patternBadge: deriveNodePatternBadge(
          blueprint,
          "orchestrator",
          blueprint.orchestrator.id
        ),
        subtitle: blueprint.orchestrator.role,
        model: blueprint.orchestrator.model,
        resolvedModel: resolveNodeModel(
          blueprint.orchestrator.model,
          blueprint.orchestrator.harness_models
        ),
        allowWrite: blueprint.orchestrator.permissions.allow_write,
        allowShell: blueprint.orchestrator.permissions.allow_shell,
        allowNetwork: blueprint.orchestrator.permissions.allow_network,
        toolsCount: (blueprint.orchestrator.tools || []).length,
        privateMemoryCount: (blueprint.orchestrator.private_memory || []).length,
        nativeMemoryScope: blueprint.orchestrator.native_memory_scope ?? null,
        mcpBindings: buildEmbeddedMcpBindings(
          blueprint.orchestrator.embedded_mcp_servers || []
        ),
        onSelectAgentMcp: stableOnSelectAgentMcp,
        canvasKey: orchCanvasKey,
        isActive: activeAgentId === blueprint.orchestrator.id,
        isSelected: isNodeSelected("orchestrator", blueprint.orchestrator.id),
      },
    });

    // 2. Subagents
    blueprint.subagents.forEach((sa, idx) => {
      const saCanvasKey = makeCanvasNodeKey("subagent", sa.id);
      const pos = getNodePosition("subagent", sa.id, { x: 100 + idx * 290, y: 230 });
      agentPositions.set(sa.id, pos);
      const linkedRole = getRoleForSubagent(blueprint, sa);
      const roleId = sa.role_id?.trim() || null;
      const roleMissing = Boolean(roleId) && !linkedRole;
      flowNodes.push({
        id: saCanvasKey,
        type: "architectureNode",
        position: pos,
        data: {
          label: `${sa.name} (${sa.id})`,
          nodeType: "subagent",
          patternBadge: deriveNodePatternBadge(blueprint, "subagent", sa.id),
          subtitle: getEffectiveRoleDescription(blueprint, sa),
          roleId,
          roleName: linkedRole?.name || null,
          roleMissing,
          model: sa.model,
          resolvedModel: resolveNodeModel(sa.model, sa.harness_models),
          allowWrite: sa.permissions.allow_write,
          allowShell: sa.permissions.allow_shell,
          allowNetwork: sa.permissions.allow_network,
          toolsCount: (sa.tools || []).length,
          privateMemoryCount: (sa.private_memory || []).length,
          nativeMemoryScope: sa.native_memory_scope ?? null,
          mcpBindings: buildEmbeddedMcpBindings(sa.embedded_mcp_servers || []),
          onSelectAgentMcp: stableOnSelectAgentMcp,
          canvasKey: saCanvasKey,
          isActive: activeAgentId === sa.id,
          isSelected: isNodeSelected("subagent", sa.id),
        },
      });
    });

    // 3. Skills
    blueprint.skills.forEach((sk, idx) => {
      const pos = getNodePosition("skill", sk.id, { x: 140 + idx * 280, y: 430 });
      flowNodes.push({
        id: makeCanvasNodeKey("skill", sk.id),
        type: "architectureNode",
        position: pos,
        data: {
          label: `${sk.name} (/${sk.id})`,
          nodeType: "skill",
          subtitle: sk.description,
          isActive: false,
          isSelected: isNodeSelected("skill", sk.id),
        },
      });
    });

    // 4. Hooks
    blueprint.hooks.forEach((hk, idx) => {
      const pos = getNodePosition("hook", hk.id, { x: 680, y: 40 + idx * 140 });
      flowNodes.push({
        id: makeCanvasNodeKey("hook", hk.id),
        type: "architectureNode",
        position: pos,
        data: {
          label: hk.id,
          nodeType: "hook",
          subtitle: `[${hk.event}] ${hk.matcher} -> ${hk.action.toUpperCase()}`,
          isActive: false,
          isSelected: isNodeSelected("hook", hk.id),
        },
      });
    });

    // 5. Standalone Independent MCP Servers
    (blueprint.mcp_servers || []).forEach((srv, idx) => {
      const pos = getNodePosition("mcp", srv.id, { x: 680, y: 300 + idx * 130 });
      const endpointLabel =
        srv.transport === "stdio"
          ? `${srv.command || "npx"} ${(srv.args || []).slice(0, 2).join(" ")}`.trim()
          : srv.url || srv.transport;
      const connectedAgentsCount = getAgentsConnectedToIndependentMcp(blueprint, srv.id).length;
      flowNodes.push({
        id: makeCanvasNodeKey("mcp", srv.id),
        type: "architectureNode",
        position: pos,
        data: {
          label: srv.id,
          nodeType: "mcp",
          subtitle: srv.description || `[${srv.transport.toUpperCase()}] ${endpointLabel}`,
          connectedAgentsCount,
          isActive: false,
          isSelected: isNodeSelected("mcp", srv.id),
        },
      });
    });

    // 6. Shared Blueprint Memory Stores
    const memStartY =
      300 +
      (blueprint.mcp_servers || []).length * 140 +
      ((blueprint.mcp_servers || []).length > 0 ? 40 : 0);
    (blueprint.memory_stores || []).forEach((mem, idx) => {
      const pos = getNodePosition("memory", mem.id, {
        x: 680,
        y: memStartY + idx * 140,
      });
      const resolvedPath = defaultResolvedMemoryPath(mem, null);
      const connectedAgentsCount = getAgentsBoundToMemory(blueprint, mem.id).length;
      const fallbackSubtitle =
        mem.backend === "mcp"
          ? `MCP Graph: ${mem.mcp_server_id || "(unlinked)"}`
          : mem.backend === "native"
          ? `Native Scope: ${mem.native_scope || "default"}`
          : resolvedPath || "File-backed memory store";
      flowNodes.push({
        id: makeCanvasNodeKey("memory", mem.id),
        type: "architectureNode",
        position: pos,
        data: {
          label: mem.name ? `${mem.name} (${mem.id})` : mem.id,
          nodeType: "memory",
          subtitle: mem.description || fallbackSubtitle,
          memoryBackend: mem.backend,
          memoryKind: mem.kind,
          memoryLifetime: mem.lifetime,
          memoryResolvedPath: resolvedPath,
          memoryMcpServerId: mem.mcp_server_id ?? null,
          nativeMemoryScope: mem.native_scope ?? null,
          connectedAgentsCount,
          isActive: false,
          isSelected: isNodeSelected("memory", mem.id),
        },
      });
    });

    const agentCanvasKey = (id: string) =>
      id === blueprint.orchestrator.id
        ? makeCanvasNodeKey("orchestrator", id)
        : makeCanvasNodeKey("subagent", id);

    const workflowEdges = blueprint.topology.edges
      .filter((e) => agentIds.has(e.source) && agentIds.has(e.target))
      .sort((a, b) => a.order - b.order);

    const skillBindingEdges = blueprint.topology.edges.filter(
      (e) =>
        (agentIds.has(e.source) && skillIds.has(e.target)) ||
        (skillIds.has(e.source) && agentIds.has(e.target))
    );

    const workflowPairCounts = new Set(workflowEdges.map((e) => `${e.source}->${e.target}`));

    const flowEdges: Edge[] = [
      ...workflowEdges.map((e, idx) => {
        const stepNum = idx + 1;
        const vis = getEdgeVisualConfig(e);
        const hasOpposite = workflowPairCounts.has(`${e.target}->${e.source}`);
        const effectiveType: EdgeType =
          e.edge_type || (e.max_loops > 1 && !e.required ? "loopback" : "handoff");
        const curveOffset =
          vis.defaultCurveOffset !== 0
            ? vis.defaultCurveOffset
            : hasOpposite
            ? e.source < e.target
              ? 28
              : -28
            : 0;
        const labelText = `#${stepNum} ${e.condition}${e.max_loops > 1 ? ` (≤${e.max_loops}x)` : ""}`;

        return {
          id: e.id,
          type: "patternEdge",
          source: agentCanvasKey(e.source),
          target: agentCanvasKey(e.target),
          animated: vis.animated,
          style: {
            stroke: vis.stroke,
            strokeWidth: 2.2,
            ...(vis.strokeDasharray ? { strokeDasharray: vis.strokeDasharray } : {}),
          },
          ...(vis.bidirectional
            ? {
                markerStart: {
                  type: MarkerType.ArrowClosed,
                  color: vis.stroke,
                },
              }
            : {}),
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: vis.stroke,
          },
          data: {
            labelText,
            edgeType: effectiveType,
            artifactSchema: e.artifact_schema || null,
            badgeText: vis.badgeText,
            labelColor: vis.labelColor,
            curveOffset,
            stroke: vis.stroke,
            strokeDasharray: vis.strokeDasharray,
          },
        };
      }),
      ...skillBindingEdges.map((e) => {
        const isReversed = skillIds.has(e.source) && agentIds.has(e.target);
        const agentId = isReversed ? e.target : e.source;
        const skillId = isReversed ? e.source : e.target;
        return {
          id: e.id,
          source: agentCanvasKey(agentId),
          target: makeCanvasNodeKey("skill", skillId),
          label: `Uses Skill: /${skillId}`,
          animated: false,
          style: {
            stroke: "#10b981",
            strokeWidth: 2.0,
            strokeDasharray: "6 4",
          },
          labelStyle: { fill: "#a7f3d0", fontSize: 10, fontWeight: 600 },
          labelBgStyle: { fill: "#0f172a", fillOpacity: 0.9 },
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 6,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: "#10b981",
          },
        };
      }),
    ];

    // Automatically render Guardrail Hook -> Target Agent binding edges
    blueprint.hooks.forEach((hk) => {
      const targetAgentId =
        hk.target_agent && hk.target_agent !== "*" && agentIds.has(hk.target_agent)
          ? hk.target_agent
          : blueprint.orchestrator.id;
      const hookKey = makeCanvasNodeKey("hook", hk.id);
      const targetKey = agentCanvasKey(targetAgentId);
      const alreadyHasEdge = flowEdges.some(
        (fe) =>
          (fe.source === hookKey && fe.target === targetKey) ||
          (fe.source === targetKey && fe.target === hookKey)
      );
      if (!alreadyHasEdge && hookIds.has(hk.id)) {
        flowEdges.push({
          id: `hook_bind_${hk.id}_${targetAgentId}`,
          source: hookKey,
          target: targetKey,
          label: `Guards [${hk.event}] (${hk.target_agent === "*" ? "All Agents" : hk.target_agent})`,
          animated: false,
          style: {
            stroke: "#f59e0b",
            strokeWidth: 2,
            strokeDasharray: "4 4",
          },
          labelStyle: { fill: "#fcd34d", fontSize: 10, fontWeight: 600 },
          labelBgStyle: { fill: "#0f172a", fillOpacity: 0.9 },
          labelBgPadding: [5, 2] as [number, number],
          labelBgBorderRadius: 5,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: "#f59e0b",
          },
        });
      }
    });

    // Automatically render Agent / Subagent -> Assigned MCP Server binding edges
    const addMcpEdge = (agentId: string, mcpId: string) => {
      if (!mcpIds.has(mcpId)) return;
      const srcKey = agentCanvasKey(agentId);
      const tgtKey = makeCanvasNodeKey("mcp", mcpId);
      const alreadyHas = flowEdges.some(
        (fe) =>
          (fe.source === srcKey && fe.target === tgtKey) ||
          (fe.source === tgtKey && fe.target === srcKey)
      );
      if (!alreadyHas) {
        flowEdges.push({
          id: `mcp_bind_${srcKey}_${tgtKey}`,
          source: srcKey,
          target: tgtKey,
          label: `MCP: ${mcpId}`,
          animated: false,
          style: {
            stroke: "#a855f7",
            strokeWidth: 2,
            strokeDasharray: "5 4",
          },
          labelStyle: { fill: "#d8b4fe", fontSize: 10, fontWeight: 600 },
          labelBgStyle: { fill: "#0f172a", fillOpacity: 0.9 },
          labelBgPadding: [5, 2] as [number, number],
          labelBgBorderRadius: 5,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: "#a855f7",
          },
        });
      }
    };
    (blueprint.orchestrator.mcp_servers || []).forEach((mid) =>
      addMcpEdge(blueprint.orchestrator.id, mid)
    );
    blueprint.subagents.forEach((sa) => {
      (sa.mcp_servers || []).forEach((mid) => addMcpEdge(sa.id, mid));
    });

    // Automatically render dashed Rose Agent -> Shared Memory binding edges (never stored in topology.edges)
    const addMemoryEdgesForAgent = (
      agentId: string,
      bindings: typeof blueprint.orchestrator.memory_access,
      privateList: typeof blueprint.orchestrator.private_memory
    ) => {
      const privateIds = new Set((privateList || []).map((pm) => pm.id));
      for (const b of bindings || []) {
        if (privateIds.has(b.memory_id) || !memoryIds.has(b.memory_id)) continue;
        const srcKey = agentCanvasKey(agentId);
        const tgtKey = makeCanvasNodeKey("memory", b.memory_id);
        const edgeId = `mem-edge::${agentId}::${b.memory_id}`;
        if (!flowEdges.some((fe) => fe.id === edgeId)) {
          flowEdges.push({
            id: edgeId,
            source: srcKey,
            target: tgtKey,
            label: b.access === "read" ? "R" : "RW",
            animated: false,
            style: {
              stroke: "#f43f5e",
              strokeWidth: 2,
              strokeDasharray: "5 4",
            },
            labelStyle: { fill: "#fda4af", fontSize: 10, fontWeight: 700 },
            labelBgStyle: { fill: "#0f172a", fillOpacity: 0.92 },
            labelBgPadding: [6, 2] as [number, number],
            labelBgBorderRadius: 6,
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: "#f43f5e",
            },
          });
        }
      }
    };
    addMemoryEdgesForAgent(
      blueprint.orchestrator.id,
      blueprint.orchestrator.memory_access,
      blueprint.orchestrator.private_memory
    );
    blueprint.subagents.forEach((sa) => {
      addMemoryEdgesForAgent(sa.id, sa.memory_access, sa.private_memory);
    });

    return { flowNodes, flowEdges };
  }, [blueprint, activeAgentId, selectedNodeId, resolveNodeModel, stableOnSelectAgentMcp]);

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodesAndEdges.flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialNodesAndEdges.flowEdges);

  useEffect(() => {
    setNodes((prevNodes) => {
      const prevById = new Map(prevNodes.map((n) => [n.id, n]));
      return initialNodesAndEdges.flowNodes.map((nextNode) => {
        const prev = prevById.get(nextNode.id);
        if (!prev) return nextNode;
        const unchanged =
          prev.type === nextNode.type &&
          prev.position.x === nextNode.position.x &&
          prev.position.y === nextNode.position.y &&
          areNodeDataEqual(prev.data as CustomNodeData, nextNode.data as CustomNodeData);
        if (unchanged) return prev;
        return {
          ...nextNode,
          ...(prev.measured !== undefined ? { measured: prev.measured } : {}),
          ...(prev.width !== undefined ? { width: prev.width } : {}),
          ...(prev.height !== undefined ? { height: prev.height } : {}),
          ...(prev.selected !== undefined ? { selected: prev.selected } : {}),
        };
      });
    });
    setEdges((prevEdges) => {
      const prevById = new Map(prevEdges.map((e) => [e.id, e]));
      return initialNodesAndEdges.flowEdges.map((nextEdge) => {
        const prev = prevById.get(nextEdge.id);
        if (!prev) return nextEdge;
        const prevData = (prev.data || {}) as Partial<PatternEdgeData>;
        const nextData = (nextEdge.data || {}) as Partial<PatternEdgeData>;
        const unchanged =
          prev.type === nextEdge.type &&
          prev.source === nextEdge.source &&
          prev.target === nextEdge.target &&
          prev.label === nextEdge.label &&
          prev.animated === nextEdge.animated &&
          prev.style?.stroke === nextEdge.style?.stroke &&
          prev.style?.strokeDasharray === nextEdge.style?.strokeDasharray &&
          Boolean(prev.markerStart) === Boolean(nextEdge.markerStart) &&
          prevData.labelText === nextData.labelText &&
          prevData.edgeType === nextData.edgeType &&
          (prevData.artifactSchema || null) === (nextData.artifactSchema || null) &&
          (prevData.curveOffset ?? 0) === (nextData.curveOffset ?? 0);
        if (unchanged) return prev;
        return {
          ...nextEdge,
          ...(prev.selected !== undefined ? { selected: prev.selected } : {}),
        };
      });
    });
  }, [initialNodesAndEdges, setNodes, setEdges]);

  const onNodeDragStop = useCallback(
    (_: unknown, draggedNode: Node) => {
      const parsed = parseCanvasNodeKey(draggedNode.id);
      const existingLayout = blueprint.visual_layout?.nodes || {};
      const allRawIds = [
        blueprint.orchestrator.id,
        ...blueprint.subagents.map((s) => s.id),
        ...blueprint.skills.map((sk) => sk.id),
        ...blueprint.hooks.map((h) => h.id),
        ...(blueprint.mcp_servers || []).map((m) => m.id),
        ...(blueprint.memory_stores || []).map((m) => m.id),
      ];
      const hasCollision = allRawIds.filter((x) => x === parsed.id).length > 1;
      const prefixedKey = parsed.kind ? makeCanvasNodeKey(parsed.kind, parsed.id) : parsed.id;
      const layoutKey =
        parsed.kind === "memory"
          ? makeCanvasNodeKey("memory", parsed.id)
          : parsed.kind && (hasCollision || Boolean(existingLayout[prefixedKey]))
          ? prefixedKey
          : parsed.id;

      const nextLayout = {
        ...existingLayout,
        [layoutKey]: {
          x: Math.round(draggedNode.position.x),
          y: Math.round(draggedNode.position.y),
        },
      };
      onUpdateBlueprint({
        ...blueprint,
        visual_layout: { nodes: nextLayout },
      });
    },
    [blueprint, onUpdateBlueprint]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const src = parseCanvasNodeKey(connection.source);
      const tgt = parseCanvasNodeKey(connection.target);

      const agentIds = new Set([
        blueprint.orchestrator.id,
        ...blueprint.subagents.map((s) => s.id),
      ]);
      const skillIds = new Set(blueprint.skills.map((s) => s.id));
      const mcpIds = new Set((blueprint.mcp_servers || []).map((m) => m.id));
      const hookIds = new Set(blueprint.hooks.map((h) => h.id));
      const memoryIds = new Set((blueprint.memory_stores || []).map((m) => m.id));

      const isAgentParsed = (p: { kind: CanvasNodeKind | null; id: string }) =>
        p.kind === "orchestrator" ||
        p.kind === "subagent" ||
        (p.kind === null && agentIds.has(p.id));
      const isHookParsed = (p: { kind: CanvasNodeKind | null; id: string }) =>
        p.kind === "hook" || (p.kind === null && hookIds.has(p.id));
      const isMcpParsed = (p: { kind: CanvasNodeKind | null; id: string }) =>
        p.kind === "mcp" || (p.kind === null && mcpIds.has(p.id));
      const isSkillParsed = (p: { kind: CanvasNodeKind | null; id: string }) =>
        p.kind === "skill" || (p.kind === null && skillIds.has(p.id));
      const isMemoryParsed = (p: { kind: CanvasNodeKind | null; id: string }) =>
        p.kind === "memory" || (p.kind === null && memoryIds.has(p.id));

      // 1. Guardrail Hook -> Agent node
      if (isHookParsed(src) && isAgentParsed(tgt)) {
        const updatedHooks = blueprint.hooks.map((h) =>
          h.id === src.id ? { ...h, target_agent: tgt.id } : h
        );
        onUpdateBlueprint({
          ...blueprint,
          hooks: updatedHooks,
        });
        return;
      }

      // 2. Agent/Subagent <-> MCP Server node
      if (
        (isAgentParsed(src) && isMcpParsed(tgt)) ||
        (isMcpParsed(src) && isAgentParsed(tgt))
      ) {
        const mcpId = isMcpParsed(tgt) ? tgt.id : src.id;
        const agentId = isMcpParsed(tgt) ? src.id : tgt.id;
        if (agentId === blueprint.orchestrator.id) {
          const curr = blueprint.orchestrator.mcp_servers || [];
          if (!curr.includes(mcpId)) {
            onUpdateBlueprint({
              ...blueprint,
              orchestrator: { ...blueprint.orchestrator, mcp_servers: [...curr, mcpId] },
            });
          }
          return;
        }
        const targetSa = blueprint.subagents.find((s) => s.id === agentId);
        if (targetSa) {
          const curr = targetSa.mcp_servers || [];
          if (!curr.includes(mcpId)) {
            onUpdateBlueprint({
              ...blueprint,
              subagents: blueprint.subagents.map((s) =>
                s.id === targetSa.id ? { ...s, mcp_servers: [...curr, mcpId] } : s
              ),
            });
          }
          return;
        }
      }

      // 2b. Agent/Subagent <-> Shared Memory Store (never written to topology.edges)
      if (isMemoryParsed(src) || isMemoryParsed(tgt)) {
        if (isMemoryParsed(src) && isMemoryParsed(tgt)) return;
        const memoryParsed = isMemoryParsed(tgt) ? tgt : src;
        const agentParsed = isMemoryParsed(tgt) ? src : tgt;
        if (!isAgentParsed(agentParsed)) return;
        const agentKind =
          agentParsed.id === blueprint.orchestrator.id ? "orchestrator" : "subagent";
        onUpdateBlueprint(
          setAgentMemoryAccess(
            blueprint,
            agentKind,
            agentParsed.id,
            memoryParsed.id,
            "read_write"
          )
        );
        return;
      }

      // 3. Skill <-> Agent binding (always normalize direction to Agent -> Skill, required: false)
      const srcIsSkill = isSkillParsed(src);
      const tgtIsSkill = isSkillParsed(tgt);
      if (srcIsSkill || tgtIsSkill) {
        if (srcIsSkill && tgtIsSkill) return;
        const agentParsed = srcIsSkill ? tgt : src;
        const skillParsed = srcIsSkill ? src : tgt;
        if (!isAgentParsed(agentParsed)) return;
        const agentId = agentParsed.id;
        const skillId = skillParsed.id;

        const alreadyBound = blueprint.topology.edges.some(
          (e) =>
            (e.source === agentId && e.target === skillId) ||
            (e.source === skillId && e.target === agentId)
        );
        if (alreadyBound) return;

        const existingWorkflow = blueprint.topology.edges
          .filter((e) => agentIds.has(e.source) && agentIds.has(e.target))
          .sort((a, b) => a.order - b.order)
          .map((e, i) => ({ ...e, order: i + 1 }));
        const existingSkills = blueprint.topology.edges
          .filter(
            (e) =>
              (agentIds.has(e.source) && skillIds.has(e.target)) ||
              (skillIds.has(e.source) && agentIds.has(e.target))
          )
          .map((e) =>
            skillIds.has(e.source)
              ? { ...e, source: e.target, target: e.source, required: false, max_loops: 1 }
              : { ...e, required: false, max_loops: 1 }
          );

        const newSkillEdge = {
          id: `e_${agentId}_${skillId}_${Date.now().toString().slice(-3)}`,
          source: agentId,
          target: skillId,
          condition: `Applies /${skillId}`,
          order: existingWorkflow.length + existingSkills.length + 1,
          required: false,
          max_loops: 1,
        };
        const reorderedSkills = [...existingSkills, newSkillEdge]
          .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
          .map((e, i) => ({
            ...e,
            order: existingWorkflow.length + i + 1,
          }));
        onUpdateBlueprint({
          ...blueprint,
          topology: {
            ...blueprint.topology,
            edges: [...existingWorkflow, ...reorderedSkills],
          },
        });
        return;
      }

      // 4. Agent -> Agent workflow handoff edge
      if (!isAgentParsed(src) || !isAgentParsed(tgt)) return;
      if (src.id === tgt.id) return;
      const alreadyExists = blueprint.topology.edges.some(
        (e) => e.source === src.id && e.target === tgt.id
      );
      if (alreadyExists) return;

      const existingWorkflow = blueprint.topology.edges
        .filter((e) => agentIds.has(e.source) && agentIds.has(e.target))
        .sort((a, b) => a.order - b.order);
      const existingSkills = blueprint.topology.edges.filter(
        (e) =>
          (agentIds.has(e.source) && skillIds.has(e.target)) ||
          (skillIds.has(e.source) && agentIds.has(e.target))
      );

      const nextOrder = existingWorkflow.length + 1;
      const newEdgeId = `e_${src.id}_${tgt.id}_${Date.now().toString().slice(-3)}`;
      const nextWorkflow = [
        ...existingWorkflow,
        {
          id: newEdgeId,
          source: src.id,
          target: tgt.id,
          condition: `Step ${nextOrder}: Delegate to ${tgt.id}`,
          order: nextOrder,
          required: true,
          max_loops: 1,
        },
      ].map((e, i) => ({ ...e, order: i + 1 }));
      const nextSkills = existingSkills.map((e, i) => ({
        ...e,
        order: nextWorkflow.length + i + 1,
      }));

      onUpdateBlueprint({
        ...blueprint,
        topology: {
          ...blueprint.topology,
          edges: [...nextWorkflow, ...nextSkills],
        },
      });
    },
    [blueprint, onUpdateBlueprint]
  );

  const onNodesDelete = useCallback(
    (deletedNodes: Node[]) => {
      const deletedSubagents = new Set<string>();
      const deletedSkills = new Set<string>();
      const deletedHooks = new Set<string>();
      const deletedMcps = new Set<string>();
      const deletedMemories = new Set<string>();
      const deletedCanvasKeys = new Set<string>();

      for (const node of deletedNodes) {
        const parsed = parseCanvasNodeKey(node.id);
        if (
          parsed.kind === "orchestrator" ||
          (parsed.kind === null && parsed.id === blueprint.orchestrator.id)
        ) {
          continue;
        }
        if (parsed.kind === "subagent") {
          deletedSubagents.add(parsed.id);
          deletedCanvasKeys.add(makeCanvasNodeKey("subagent", parsed.id));
        } else if (parsed.kind === "skill") {
          deletedSkills.add(parsed.id);
          deletedCanvasKeys.add(makeCanvasNodeKey("skill", parsed.id));
        } else if (parsed.kind === "hook") {
          deletedHooks.add(parsed.id);
          deletedCanvasKeys.add(makeCanvasNodeKey("hook", parsed.id));
        } else if (parsed.kind === "mcp") {
          deletedMcps.add(parsed.id);
          deletedCanvasKeys.add(makeCanvasNodeKey("mcp", parsed.id));
        } else if (parsed.kind === "memory") {
          deletedMemories.add(parsed.id);
          deletedCanvasKeys.add(makeCanvasNodeKey("memory", parsed.id));
        } else {
          deletedSubagents.add(parsed.id);
          deletedSkills.add(parsed.id);
          deletedHooks.add(parsed.id);
          deletedMcps.add(parsed.id);
          deletedMemories.add(parsed.id);
          deletedCanvasKeys.add(parsed.id);
        }
      }

      if (
        deletedSubagents.size === 0 &&
        deletedSkills.size === 0 &&
        deletedHooks.size === 0 &&
        deletedMcps.size === 0 &&
        deletedMemories.size === 0
      ) {
        return;
      }

      let workingBp = blueprint;
      deletedMemories.forEach((memId) => {
        workingBp = removeSharedMemoryStore(workingBp, memId);
      });

      const remainingSubagents = workingBp.subagents.filter(
        (s) => !deletedSubagents.has(s.id)
      );
      const remainingSkills = workingBp.skills.filter((sk) => !deletedSkills.has(sk.id));
      const remainingHooks = workingBp.hooks.filter((h) => !deletedHooks.has(h.id));
      const remainingMcps = (workingBp.mcp_servers || []).filter(
        (m) => !deletedMcps.has(m.id)
      );
      const remainingMemories = workingBp.memory_stores || [];

      const remainingRawIds = new Set<string>([
        workingBp.orchestrator.id,
        ...remainingSubagents.map((s) => s.id),
        ...remainingSkills.map((sk) => sk.id),
        ...remainingHooks.map((h) => h.id),
        ...remainingMcps.map((m) => m.id),
        ...remainingMemories.map((m) => m.id),
      ]);

      const nextLayoutNodes = { ...(workingBp.visual_layout?.nodes || {}) };
      deletedCanvasKeys.forEach((k) => {
        delete nextLayoutNodes[k];
      });
      new Set([
        ...deletedSubagents,
        ...deletedSkills,
        ...deletedHooks,
        ...deletedMcps,
        ...deletedMemories,
      ]).forEach((rawId) => {
        if (!remainingRawIds.has(rawId)) {
          delete nextLayoutNodes[rawId];
        }
      });

      const deletedAgentOrSkill = new Set<string>([
        ...deletedSubagents,
        ...deletedSkills,
      ]);

      onUpdateBlueprint({
        ...workingBp,
        orchestrator: {
          ...workingBp.orchestrator,
          mcp_servers: (workingBp.orchestrator.mcp_servers || []).filter(
            (m) => !deletedMcps.has(m)
          ),
        },
        subagents: remainingSubagents.map((s) => ({
          ...s,
          mcp_servers: (s.mcp_servers || []).filter((m) => !deletedMcps.has(m)),
        })),
        skills: remainingSkills,
        hooks: remainingHooks.map((h) =>
          deletedSubagents.has(h.target_agent) ? { ...h, target_agent: "*" } : h
        ),
        commands: (workingBp.commands || []).map((c) =>
          c.agent && deletedSubagents.has(c.agent) ? { ...c, agent: null } : c
        ),
        mcp_servers: remainingMcps,
        topology: {
          ...workingBp.topology,
          edges: workingBp.topology.edges.filter(
            (e) =>
              !deletedAgentOrSkill.has(e.source) && !deletedAgentOrSkill.has(e.target)
          ),
        },
        visual_layout: { nodes: nextLayoutNodes },
      });
      onSelectNode(makeCanvasNodeKey("orchestrator", blueprint.orchestrator.id));
    },
    [blueprint, onUpdateBlueprint, onSelectNode]
  );

  const onEdgeClick = useCallback(
    (_: unknown, edge: Edge) => {
      if (!edge.id.startsWith("mem-edge::")) return;
      const src = parseCanvasNodeKey(edge.source);
      const tgt = parseCanvasNodeKey(edge.target);
      const agentId = src.kind === "memory" ? tgt.id : src.id;
      const memoryId = src.kind === "memory" ? src.id : tgt.id;
      const agentKind =
        agentId === blueprint.orchestrator.id ? "orchestrator" : "subagent";
      const current = getAgentMemoryBinding(blueprint, agentKind, agentId, memoryId);
      const nextAccess = current?.access === "read" ? "read_write" : "read";
      onUpdateBlueprint(
        setAgentMemoryAccess(blueprint, agentKind, agentId, memoryId, nextAccess)
      );
    },
    [blueprint, onUpdateBlueprint]
  );

  const onEdgesDelete = useCallback(
    (deletedEdges: Edge[]) => {
      const deletedTopologyEdgeIds = new Set<string>();
      const unboundMcpsByAgent = new Map<string, Set<string>>();
      const unboundMemories: Array<{ agentId: string; memoryId: string }> = [];
      const unboundHookIds = new Set<string>();

      for (const edge of deletedEdges) {
        if (edge.id.startsWith("mem-edge::")) {
          const src = parseCanvasNodeKey(edge.source);
          const tgt = parseCanvasNodeKey(edge.target);
          const agentId = src.kind === "memory" ? tgt.id : src.id;
          const memoryId = src.kind === "memory" ? src.id : tgt.id;
          unboundMemories.push({ agentId, memoryId });
        } else if (edge.id.startsWith("mcp_bind_")) {
          const src = parseCanvasNodeKey(edge.source);
          const tgt = parseCanvasNodeKey(edge.target);
          const agentId =
            src.kind === "mcp" ? tgt.id : src.id;
          const mcpId =
            src.kind === "mcp" ? src.id : tgt.id;
          if (!unboundMcpsByAgent.has(agentId)) {
            unboundMcpsByAgent.set(agentId, new Set());
          }
          unboundMcpsByAgent.get(agentId)!.add(mcpId);
        } else if (edge.id.startsWith("hook_bind_")) {
          const src = parseCanvasNodeKey(edge.source);
          unboundHookIds.add(src.id);
        } else {
          deletedTopologyEdgeIds.add(edge.id);
        }
      }

      const remainingEdges = blueprint.topology.edges.filter(
        (e) => !deletedTopologyEdgeIds.has(e.id)
      );
      const topologyChanged = remainingEdges.length !== blueprint.topology.edges.length;
      const mcpBindingsChanged = unboundMcpsByAgent.size > 0;
      const hookBindingsChanged = unboundHookIds.size > 0;
      const memoryBindingsChanged = unboundMemories.length > 0;

      if (
        !topologyChanged &&
        !mcpBindingsChanged &&
        !hookBindingsChanged &&
        !memoryBindingsChanged
      ) {
        return;
      }

      let nextBp = blueprint;

      if (topologyChanged || mcpBindingsChanged || hookBindingsChanged) {
        const agentIds = new Set([
          blueprint.orchestrator.id,
          ...blueprint.subagents.map((s) => s.id),
        ]);
        const skillIds = new Set(blueprint.skills.map((s) => s.id));
        const workflowEdges = remainingEdges
          .filter((e) => agentIds.has(e.source) && agentIds.has(e.target))
          .sort((a, b) => a.order - b.order)
          .map((e, i) => ({ ...e, order: i + 1 }));
        const skillEdges = remainingEdges
          .filter(
            (e) =>
              (agentIds.has(e.source) && skillIds.has(e.target)) ||
              (skillIds.has(e.source) && agentIds.has(e.target))
          )
          .map((e) =>
            skillIds.has(e.source)
              ? { ...e, source: e.target, target: e.source, required: false, max_loops: 1 }
              : e
          )
          .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
          .map((e, i) => ({ ...e, order: workflowEdges.length + i + 1 }));

        const orchRemovedMcps = unboundMcpsByAgent.get(blueprint.orchestrator.id);

        nextBp = {
          ...nextBp,
          orchestrator: orchRemovedMcps
            ? {
                ...nextBp.orchestrator,
                mcp_servers: (nextBp.orchestrator.mcp_servers || []).filter(
                  (m) => !orchRemovedMcps.has(m)
                ),
              }
            : nextBp.orchestrator,
          subagents: mcpBindingsChanged
            ? nextBp.subagents.map((sa) => {
                const removedSet = unboundMcpsByAgent.get(sa.id);
                if (!removedSet) return sa;
                return {
                  ...sa,
                  mcp_servers: (sa.mcp_servers || []).filter((m) => !removedSet.has(m)),
                };
              })
            : nextBp.subagents,
          hooks: hookBindingsChanged
            ? nextBp.hooks.map((hk) =>
                unboundHookIds.has(hk.id) ? { ...hk, target_agent: "*" } : hk
              )
            : nextBp.hooks,
          topology: {
            ...nextBp.topology,
            edges: [...workflowEdges, ...skillEdges],
          },
        };
      }

      for (const { agentId, memoryId } of unboundMemories) {
        const agentKind =
          agentId === nextBp.orchestrator.id ? "orchestrator" : "subagent";
        nextBp = setAgentMemoryAccess(nextBp, agentKind, agentId, memoryId, "none");
      }

      onUpdateBlueprint(nextBp);
    },
    [blueprint, onUpdateBlueprint]
  );

  return (
    <div className="w-full h-full bg-slate-950 relative">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodesDelete={onNodesDelete}
        onEdgesDelete={onEdgesDelete}
        onEdgeClick={onEdgeClick}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        onNodeClick={(_, node) => onSelectNode(node.id)}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
      >
        <Panel position="top-left">
          {(() => {
            const pMeta = PATTERN_META[blueprint.topology.pattern];
            const capSummary = formatPatternCapabilitySummary(
              blueprint.topology.pattern,
              blueprint.topology.pattern_config
            );
            return (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/90 backdrop-blur-sm border border-slate-700/80 shadow-lg text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-full border ${
                    pMeta?.accentBadge || "bg-slate-800 text-slate-200 border-slate-700"
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  {pMeta?.shortLabel || blueprint.topology.pattern}
                </span>
                <span className="text-slate-300 font-mono text-[10px]">{capSummary}</span>
              </div>
            );
          })()}
        </Panel>
        <Background color="#1e293b" gap={22} size={1.5} />
        <Controls className="!bg-slate-900 !border-slate-700 !rounded-lg" />
        <MiniMap
          nodeColor={(n) =>
            n.data?.nodeType === "orchestrator"
              ? "#6366f1"
              : n.data?.nodeType === "subagent"
              ? "#06b6d4"
              : n.data?.nodeType === "mcp"
              ? "#a855f7"
              : n.data?.nodeType === "memory"
              ? "#f43f5e"
              : n.data?.nodeType === "hook"
              ? "#f59e0b"
              : "#10b981"
          }
          maskColor="rgba(2, 6, 23, 0.75)"
          className="!bg-slate-900 !border !border-slate-800 !rounded-lg"
        />
      </ReactFlow>
    </div>
  );
};
