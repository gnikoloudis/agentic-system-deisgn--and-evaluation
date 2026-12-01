import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Code2,
  Crosshair,
  Database,
  Plus,
  Search,
  Trash2,
  Wrench,
} from "lucide-react";
import type { AgentArchitecture, MCPCatalogItem, MCPServerSpec } from "../types";
import { formatMcpServersJson, parseMcpServersPayload } from "../utils/mcpJson";
import { makeCanvasNodeKey } from "./ArchitectureCanvas";

interface Props {
  blueprint: AgentArchitecture;
  agentKind: "orchestrator" | "subagent";
  agentId: string;
  assignedMcpIds: string[];
  catalogMcps: MCPCatalogItem[];
  focusedMcpId?: string | null;
  onClearFocusedMcp?: () => void;
  onUpdateBlueprint: (updated: AgentArchitecture) => void;
  onFocusMcpNode: (mcpId: string) => void;
  onOpenJsonModalForAgent: (agentId: string) => void;
  onNotify?: (text: string, type?: "ok" | "err") => void;
}

export const AgentMcpConfigPanel: React.FC<Props> = ({
  blueprint,
  agentKind,
  agentId,
  assignedMcpIds,
  catalogMcps,
  focusedMcpId,
  onClearFocusedMcp,
  onUpdateBlueprint,
  onFocusMcpNode,
  onOpenJsonModalForAgent,
  onNotify,
}) => {
  const [expandedMcpId, setExpandedMcpId] = useState<string | null>(null);
  const [editTab, setEditTab] = useState<"form" | "json">("form");
  const [showCatalogPicker, setShowCatalogPicker] = useState<boolean>(false);
  const [catalogSearch, setCatalogSearch] = useState<string>("");

  const [envDraft, setEnvDraft] = useState<string>("");
  const [headersDraft, setHeadersDraft] = useState<string>("");
  const [jsonDraft, setJsonDraft] = useState<string>("");
  const [jsonDirty, setJsonDirty] = useState<boolean>(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const jsonDirtyRef = useRef<boolean>(false);

  const blueprintMcps = blueprint.mcp_servers || [];
  const blueprintMcpIds = useMemo(
    () => new Set(blueprintMcps.map((m) => m.id)),
    [blueprintMcps]
  );
  const unresolvedIds = useMemo(
    () => assignedMcpIds.filter((id) => !blueprintMcpIds.has(id)),
    [assignedMcpIds, blueprintMcpIds]
  );

  const expandedMcp = useMemo(
    () => blueprintMcps.find((m) => m.id === expandedMcpId) || null,
    [blueprintMcps, expandedMcpId]
  );

  useEffect(() => {
    if (focusedMcpId) {
      setExpandedMcpId(focusedMcpId);
      setEditTab("form");
      onClearFocusedMcp?.();
    }
  }, [focusedMcpId, onClearFocusedMcp]);

  useEffect(() => {
    if (expandedMcpId && !blueprintMcpIds.has(expandedMcpId)) {
      setExpandedMcpId(null);
    }
  }, [expandedMcpId, blueprintMcpIds]);

  const expandedEnvKey = JSON.stringify(expandedMcp?.env || {});
  const expandedHeadersKey = JSON.stringify(expandedMcp?.headers || {});
  const computedJson = useMemo(
    () => (expandedMcp ? formatMcpServersJson([expandedMcp]) : ""),
    [expandedMcp]
  );

  useEffect(() => {
    setEnvDraft(
      Object.entries(expandedMcp?.env || {})
        .map(([k, v]) => `${k}=${v}`)
        .join("\n")
    );
  }, [expandedMcp?.id, expandedEnvKey]);

  useEffect(() => {
    setHeadersDraft(
      Object.entries(expandedMcp?.headers || {})
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n")
    );
  }, [expandedMcp?.id, expandedHeadersKey]);

  useEffect(() => {
    jsonDirtyRef.current = false;
    setJsonDirty(false);
    setJsonError(null);
    setJsonDraft(computedJson);
  }, [expandedMcp?.id]);

  useEffect(() => {
    if (!jsonDirtyRef.current) {
      setJsonDraft(computedJson);
    }
  }, [computedJson]);

  const agentIdsSet = useMemo(
    () => new Set([blueprint.orchestrator.id, ...blueprint.subagents.map((s) => s.id)]),
    [blueprint.orchestrator.id, blueprint.subagents]
  );

  const getSafeMcpLayoutKey = (mcpId: string) =>
    agentIdsSet.has(mcpId) ? makeCanvasNodeKey("mcp", mcpId) : mcpId;

  const updateAgentMcps = (
    bp: AgentArchitecture,
    updater: (curr: string[]) => string[]
  ): AgentArchitecture => {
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
  };

  const toggleAssign = (mcpId: string) => {
    onUpdateBlueprint(
      updateAgentMcps(blueprint, (curr) =>
        curr.includes(mcpId) ? curr.filter((m) => m !== mcpId) : [...curr, mcpId]
      )
    );
  };

  const updateMcpSpec = (mcpId: string, updater: (srv: MCPServerSpec) => MCPServerSpec) => {
    onUpdateBlueprint({
      ...blueprint,
      mcp_servers: blueprintMcps.map((m) => (m.id === mcpId ? updater(m) : m)),
    });
  };

  const handleDeleteMcp = (mcpId: string) => {
    const nextLayout = { ...(blueprint.visual_layout?.nodes || {}) };
    delete nextLayout[makeCanvasNodeKey("mcp", mcpId)];
    if (!agentIdsSet.has(mcpId)) {
      delete nextLayout[mcpId];
    }
    onUpdateBlueprint({
      ...blueprint,
      mcp_servers: blueprintMcps.filter((m) => m.id !== mcpId),
      orchestrator: {
        ...blueprint.orchestrator,
        mcp_servers: (blueprint.orchestrator.mcp_servers || []).filter((m) => m !== mcpId),
      },
      subagents: blueprint.subagents.map((sa) => ({
        ...sa,
        mcp_servers: (sa.mcp_servers || []).filter((m) => m !== mcpId),
      })),
      visual_layout: { nodes: nextLayout },
    });
    if (expandedMcpId === mcpId) {
      setExpandedMcpId(null);
    }
    onNotify?.(`Deleted MCP server '${mcpId}'`);
  };

  const handleDefineMissingMcp = (missingId: string) => {
    const matched = catalogMcps.find((c) => c.id === missingId);
    const newSpec: MCPServerSpec = matched
      ? {
          id: matched.id,
          description: matched.description || `Catalog MCP server: ${matched.id}`,
          transport: matched.transport,
          command: matched.command ?? null,
          args: [...(matched.args || [])],
          cwd: matched.cwd ?? null,
          url: matched.url ?? null,
          headers: { ...(matched.headers || {}) },
          env: { ...(matched.env || {}) },
        }
      : {
          id: missingId,
          description: `Custom MCP server (${missingId})`,
          transport: "stdio",
          command: "npx",
          args: [],
          cwd: null,
          url: null,
          headers: {},
          env: {},
        };

    const layoutKey = getSafeMcpLayoutKey(missingId);
    const nextLayout = { ...(blueprint.visual_layout?.nodes || {}) };
    if (!nextLayout[layoutKey]) {
      nextLayout[layoutKey] = { x: 680, y: 300 + blueprintMcps.length * 130 };
    }
    onUpdateBlueprint({
      ...blueprint,
      mcp_servers: [...blueprintMcps, newSpec],
      visual_layout: { nodes: nextLayout },
    });
    setExpandedMcpId(missingId);
    setEditTab("form");
    onNotify?.(
      matched
        ? `Defined '${missingId}' from MCP catalog`
        : `Defined '${missingId}' — configure command/args below`
    );
  };

  const handleAddCustomMcp = () => {
    let nextIdx = blueprintMcps.length + 1;
    while (blueprintMcpIds.has(`mcp_server_${nextIdx}`)) {
      nextIdx += 1;
    }
    const newId = `mcp_server_${nextIdx}`;
    const newSpec: MCPServerSpec = {
      id: newId,
      description: "Custom MCP server exposing external tools or data",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
      cwd: null,
      url: null,
      headers: {},
      env: {},
    };
    const layoutKey = getSafeMcpLayoutKey(newId);
    const updatedBp = updateAgentMcps(
      {
        ...blueprint,
        mcp_servers: [...blueprintMcps, newSpec],
        visual_layout: {
          nodes: {
            ...(blueprint.visual_layout?.nodes || {}),
            [layoutKey]: { x: 680, y: 300 + blueprintMcps.length * 130 },
          },
        },
      },
      (curr) => Array.from(new Set([...curr, newId]))
    );
    onUpdateBlueprint(updatedBp);
    setExpandedMcpId(newId);
    setEditTab("form");
    onNotify?.(`Added and assigned MCP server '${newId}' to '${agentId}'`);
  };

  const handlePickCatalogItem = (item: MCPCatalogItem) => {
    const cleanSpec: MCPServerSpec = {
      id: item.id,
      description: item.description || `Catalog MCP server: ${item.id}`,
      transport: item.transport,
      command: item.command ?? null,
      args: [...(item.args || [])],
      cwd: item.cwd ?? null,
      url: item.url ?? null,
      headers: { ...(item.headers || {}) },
      env: { ...(item.env || {}) },
    };
    const exists = blueprintMcpIds.has(item.id);
    const nextMcps = exists
      ? blueprintMcps.map((m) => (m.id === item.id ? cleanSpec : m))
      : [...blueprintMcps, cleanSpec];
    const nextLayout = { ...(blueprint.visual_layout?.nodes || {}) };
    const layoutKey = getSafeMcpLayoutKey(item.id);
    if (!nextLayout[layoutKey]) {
      nextLayout[layoutKey] = { x: 680, y: 300 + blueprintMcps.length * 130 };
    }
    const updatedBp = updateAgentMcps(
      {
        ...blueprint,
        mcp_servers: nextMcps,
        visual_layout: { nodes: nextLayout },
      },
      (curr) => Array.from(new Set([...curr, item.id]))
    );
    onUpdateBlueprint(updatedBp);
    setExpandedMcpId(item.id);
    setEditTab("form");
    setShowCatalogPicker(false);
    onNotify?.(`Connected catalog MCP '${item.id}' to '${agentId}'`);
  };

  const handleApplyInlineJson = (sourceMcp: MCPServerSpec) => {
    setJsonError(null);
    try {
      const parsed = parseMcpServersPayload(jsonDraft, {
        autoReplacePathPlaceholder: false,
        fallbackServerId: sourceMcp.id,
      });
      const incoming = parsed.map(({ _hasExplicitDescription, ...rest }) => {
        if (!_hasExplicitDescription && rest.id === sourceMcp.id && sourceMcp.description) {
          return { ...rest, description: sourceMcp.description };
        }
        return rest;
      });
      const incomingIds = incoming.map((s) => s.id);
      const incomingIdSet = new Set(incomingIds);
      const sourceInIncoming = incomingIdSet.has(sourceMcp.id);

      const sourceIdx = blueprintMcps.findIndex((m) => m.id === sourceMcp.id);
      const before = blueprintMcps
        .slice(0, Math.max(0, sourceIdx))
        .filter((m) => !incomingIdSet.has(m.id));
      const after = blueprintMcps
        .slice(Math.max(0, sourceIdx) + 1)
        .filter((m) => !incomingIdSet.has(m.id));
      const nextMcps = [...before, ...incoming, ...after];

      const nextLayout = { ...(blueprint.visual_layout?.nodes || {}) };
      const oldPrefixed = makeCanvasNodeKey("mcp", sourceMcp.id);
      const oldPos =
        nextLayout[oldPrefixed] ||
        (!agentIdsSet.has(sourceMcp.id) ? nextLayout[sourceMcp.id] : undefined);
      if (!sourceInIncoming) {
        delete nextLayout[oldPrefixed];
        if (!agentIdsSet.has(sourceMcp.id)) {
          delete nextLayout[sourceMcp.id];
        }
      }
      incoming.forEach((srv, idx) => {
        const key = getSafeMcpLayoutKey(srv.id);
        if (!nextLayout[key]) {
          nextLayout[key] =
            idx === 0 && oldPos
              ? oldPos
              : { x: oldPos?.x ?? 680, y: (oldPos?.y ?? 300) + idx * 130 };
        }
      });

      const remapAgentList = (curr: string[]): string[] => {
        if (!curr.includes(sourceMcp.id)) return curr;
        const base = sourceInIncoming ? [...curr] : curr.filter((id) => id !== sourceMcp.id);
        return Array.from(new Set([...base, ...incomingIds]));
      };

      onUpdateBlueprint({
        ...blueprint,
        mcp_servers: nextMcps,
        orchestrator: {
          ...blueprint.orchestrator,
          mcp_servers: remapAgentList(blueprint.orchestrator.mcp_servers || []),
        },
        subagents: blueprint.subagents.map((sa) => ({
          ...sa,
          mcp_servers: remapAgentList(sa.mcp_servers || []),
        })),
        visual_layout: { nodes: nextLayout },
      });

      jsonDirtyRef.current = false;
      setJsonDirty(false);
      setJsonError(null);
      setExpandedMcpId(incomingIds[0]);
      onNotify?.(`Updated MCP config inline (${incomingIds.join(", ")})`);
    } catch (err: unknown) {
      setJsonError(err instanceof Error ? err.message : "Invalid MCP JSON");
    }
  };

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalogMcps;
    return catalogMcps.filter(
      (c) =>
        c.id.toLowerCase().includes(q) ||
        (c.description || "").toLowerCase().includes(q) ||
        (c.command || "").toLowerCase().includes(q)
    );
  }, [catalogMcps, catalogSearch]);

  return (
    <div className="p-2.5 rounded-xl bg-slate-950 border border-purple-800/50 space-y-2.5">
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <span className="text-[10px] font-bold uppercase tracking-wider text-purple-300 flex items-center gap-1">
          <Wrench className="w-3 h-3" />
          {agentKind === "orchestrator" ? "Connected MCP Servers" : "Assigned MCP Servers"} (
          {assignedMcpIds.length}/{blueprintMcps.length})
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowCatalogPicker((v) => !v)}
            className="px-1.5 py-0.5 rounded bg-indigo-950/90 hover:bg-indigo-900 border border-indigo-700/60 text-indigo-200 text-[10px] font-semibold cursor-pointer inline-flex items-center gap-1"
            title="Browse built-in presets and host-detected MCP servers"
          >
            <Database className="w-2.5 h-2.5" />
            Catalog ({catalogMcps.length})
          </button>
          <button
            type="button"
            onClick={() => onOpenJsonModalForAgent(agentId)}
            className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-purple-200 text-[10px] font-semibold cursor-pointer inline-flex items-center gap-1"
            title="Paste standard mcpServers JSON and assign to this agent"
          >
            <Code2 className="w-2.5 h-2.5" />
            + Paste JSON
          </button>
          <button
            type="button"
            onClick={handleAddCustomMcp}
            className="px-2 py-0.5 rounded bg-purple-700 hover:bg-purple-600 text-white text-[10px] font-semibold cursor-pointer inline-flex items-center gap-0.5"
          >
            <Plus className="w-2.5 h-2.5" />
            Custom MCP
          </button>
        </div>
      </div>

      {/* Unresolved MCP Warning Banner */}
      {unresolvedIds.length > 0 && (
        <div className="p-2 rounded-lg bg-amber-950/50 border border-amber-600/60 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Unresolved MCP reference{unresolvedIds.length > 1 ? "s" : ""} (not defined in blueprint):
          </div>
          {unresolvedIds.map((uid) => (
            <div
              key={uid}
              className="flex items-center justify-between gap-2 bg-slate-950/80 border border-amber-800/50 rounded px-2 py-1"
            >
              <span className="font-mono text-[11px] text-amber-200 truncate">{uid}</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDefineMissingMcp(uid)}
                  className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-semibold cursor-pointer"
                >
                  Define `{uid}`
                </button>
                <button
                  type="button"
                  onClick={() => toggleAssign(uid)}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] cursor-pointer"
                >
                  Unassign
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Inline Catalog / Host Picker Drawer */}
      {showCatalogPicker && (
        <div className="p-2 rounded-lg bg-slate-900 border border-indigo-700/50 space-y-2">
          <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded px-2 py-1">
            <Search className="w-3 h-3 text-slate-400 shrink-0" />
            <input
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Filter presets & host-detected MCPs..."
              className="w-full bg-transparent text-[11px] text-slate-200 focus:outline-none"
            />
          </div>
          <div className="max-h-40 overflow-y-auto space-y-1">
            {filteredCatalog.length === 0 ? (
              <div className="text-[10px] text-slate-400 px-1 py-2 text-center">
                No catalog MCPs match &ldquo;{catalogSearch}&rdquo;.
              </div>
            ) : (
              filteredCatalog.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handlePickCatalogItem(item)}
                  className="w-full text-left px-2 py-1.5 rounded bg-slate-950/90 hover:bg-indigo-950/60 border border-slate-800 hover:border-indigo-500/60 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-purple-200">
                      {item.id}
                    </span>
                    <div className="flex items-center gap-1">
                      <span
                        className={`text-[9px] font-bold uppercase px-1.5 py-0.2 rounded ${
                          item.source === "host"
                            ? "bg-emerald-950 text-emerald-300 border border-emerald-700/60"
                            : "bg-indigo-950 text-indigo-300 border border-indigo-700/60"
                        }`}
                      >
                        {item.source === "host" ? "HOST" : "PRESET"}
                      </span>
                      <span className="text-[9px] font-mono text-slate-400 uppercase">
                        {item.transport}
                      </span>
                    </div>
                  </div>
                  {item.description && (
                    <div className="text-[10px] text-slate-400 truncate mt-0.5">
                      {item.description}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* Assigned & Available Blueprint MCP List */}
      {blueprintMcps.length === 0 ? (
        <div className="text-[10px] text-slate-400">
          No MCP servers in this blueprint yet. Use <strong>Catalog</strong>,{" "}
          <strong>+ Paste JSON</strong>, or <strong>+ Custom MCP</strong> above.
        </div>
      ) : (
        <div className="space-y-1.5">
          {blueprintMcps.map((srv) => {
            const assigned = assignedMcpIds.includes(srv.id);
            const isExpanded = expandedMcpId === srv.id;
            return (
              <div
                key={srv.id}
                className={`rounded-lg border transition-colors ${
                  isExpanded
                    ? "bg-slate-900 border-purple-500/70"
                    : assigned
                      ? "bg-slate-900/90 border-purple-800/50"
                      : "bg-slate-900/60 border-slate-800"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 px-2 py-1.5">
                  <label className="flex items-center gap-2 cursor-pointer min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={assigned}
                      onChange={() => toggleAssign(srv.id)}
                      className="accent-purple-500"
                    />
                    <span className="font-mono text-[11px] text-purple-200 truncate">
                      {srv.id}
                    </span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-950 text-purple-300 border border-purple-700/50 uppercase shrink-0">
                      {srv.transport}
                    </span>
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setExpandedMcpId(isExpanded ? null : srv.id)}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-purple-900/70 text-slate-200 text-[10px] font-medium cursor-pointer inline-flex items-center gap-0.5"
                      title={
                        isExpanded
                          ? "Collapse inline MCP configuration"
                          : `Configure '${srv.id}' inline without leaving ${agentId}`
                      }
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                      {isExpanded ? "Close" : "Configure"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onFocusMcpNode(srv.id)}
                      className="p-1 text-slate-400 hover:text-purple-300 cursor-pointer"
                      title={`Focus standalone MCP node '${srv.id}'`}
                    >
                      <Crosshair className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMcp(srv.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                      title={`Delete MCP server '${srv.id}'`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Inline Configurator inside Agent Inspector */}
                {isExpanded && expandedMcp && (
                  <div className="px-2.5 pb-2.5 pt-2 border-t border-slate-800 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-purple-300">
                        Inline MCP Config: <code className="text-white">{expandedMcp.id}</code>
                      </span>
                      <div className="inline-flex rounded bg-slate-950 border border-slate-800 p-0.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => setEditTab("form")}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            editTab === "form"
                              ? "bg-purple-600 text-white font-semibold"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          Form
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditTab("json")}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            editTab === "json"
                              ? "bg-purple-600 text-white font-semibold"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          Standard JSON
                        </button>
                      </div>
                    </div>

                    {editTab === "form" ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5">
                              Transport
                            </label>
                            <select
                              value={expandedMcp.transport}
                              onChange={(e) =>
                                updateMcpSpec(expandedMcp.id, (m) => ({
                                  ...m,
                                  transport: e.target.value as "stdio" | "sse" | "http",
                                }))
                              }
                              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-[10px]"
                            >
                              <option value="stdio">stdio</option>
                              <option value="http">http</option>
                              <option value="sse">sse</option>
                            </select>
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[10px] text-slate-400 mb-0.5">
                              Description
                            </label>
                            <input
                              value={expandedMcp.description || ""}
                              onChange={(e) =>
                                updateMcpSpec(expandedMcp.id, (m) => ({
                                  ...m,
                                  description: e.target.value,
                                }))
                              }
                              placeholder="Tools exposed by this MCP"
                              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[10px]"
                            />
                          </div>
                        </div>

                        {expandedMcp.transport === "stdio" ? (
                          <>
                            <div className="grid grid-cols-3 gap-2">
                              <div>
                                <label className="block text-[10px] text-slate-400 mb-0.5">
                                  Command
                                </label>
                                <input
                                  value={expandedMcp.command || ""}
                                  onChange={(e) =>
                                    updateMcpSpec(expandedMcp.id, (m) => ({
                                      ...m,
                                      command: e.target.value,
                                    }))
                                  }
                                  placeholder="python"
                                  className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-[10px]"
                                />
                              </div>
                              <div className="col-span-2">
                                <div className="flex items-center justify-between mb-0.5">
                                  <label className="text-[10px] text-slate-400">
                                    Working Dir (<code>cwd</code>)
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateMcpSpec(expandedMcp.id, (m) => ({
                                        ...m,
                                        cwd: "${WORKSPACE}",
                                      }))
                                    }
                                    className="px-1 py-0.2 rounded bg-purple-950 hover:bg-purple-900 border border-purple-700/60 text-purple-200 text-[9px] font-mono cursor-pointer"
                                  >
                                    + {"${WORKSPACE}"}
                                  </button>
                                </div>
                                <input
                                  value={expandedMcp.cwd || ""}
                                  onChange={(e) =>
                                    updateMcpSpec(expandedMcp.id, (m) => ({
                                      ...m,
                                      cwd: e.target.value.trim() ? e.target.value : undefined,
                                    }))
                                  }
                                  onBlur={(e) => {
                                    const trimmed = e.target.value.trim();
                                    if ((expandedMcp.cwd || "") !== trimmed) {
                                      updateMcpSpec(expandedMcp.id, (m) => ({
                                        ...m,
                                        cwd: trimmed || undefined,
                                      }));
                                    }
                                  }}
                                  placeholder={"D:\\Projects\\App or ${WORKSPACE}"}
                                  className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-[10px]"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                Arguments (one per line)
                              </label>
                              <textarea
                                rows={3}
                                value={(expandedMcp.args || []).join("\n")}
                                onChange={(e) =>
                                  updateMcpSpec(expandedMcp.id, (m) => ({
                                    ...m,
                                    args: e.target.value
                                      .split("\n")
                                      .map((l) => l.trim())
                                      .filter((l) => l.length > 0),
                                  }))
                                }
                                placeholder={"-y\n@modelcontextprotocol/server-filesystem\n${WORKSPACE}"}
                                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 font-mono text-[10px]"
                              />
                            </div>
                          </>
                        ) : (
                          <>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                Endpoint URL
                              </label>
                              <input
                                value={expandedMcp.url || ""}
                                onChange={(e) =>
                                  updateMcpSpec(expandedMcp.id, (m) => ({
                                    ...m,
                                    url: e.target.value,
                                  }))
                                }
                                placeholder="https://mcp.internal.company.com/sse"
                                className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-purple-200"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                HTTP Headers (<code>Header-Name: value</code>)
                              </label>
                              <textarea
                                rows={2}
                                value={headersDraft}
                                onChange={(e) => setHeadersDraft(e.target.value)}
                                onBlur={(e) => {
                                  const nextHeaders: Record<string, string> = {};
                                  e.target.value.split("\n").forEach((line) => {
                                    const colonIdx = line.indexOf(":");
                                    const eqIdx = line.indexOf("=");
                                    const idx =
                                      colonIdx > 0 && (eqIdx < 0 || colonIdx < eqIdx)
                                        ? colonIdx
                                        : eqIdx;
                                    if (idx > 0) {
                                      const k = line.slice(0, idx).trim();
                                      const v = line.slice(idx + 1).trim();
                                      if (k) nextHeaders[k] = v;
                                    }
                                  });
                                  updateMcpSpec(expandedMcp.id, (m) => ({
                                    ...m,
                                    headers: nextHeaders,
                                  }));
                                }}
                                placeholder={"Authorization: Bearer ${API_TOKEN}"}
                                className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 font-mono text-[10px]"
                              />
                            </div>
                          </>
                        )}

                        <div>
                          <label className="block text-[10px] text-slate-400 mb-0.5">
                            Environment Variables (<code>KEY=VALUE</code>)
                          </label>
                          <textarea
                            rows={2}
                            value={envDraft}
                            onChange={(e) => setEnvDraft(e.target.value)}
                            onBlur={(e) => {
                              const nextEnv: Record<string, string> = {};
                              e.target.value.split("\n").forEach((line) => {
                                const idx = line.indexOf("=");
                                if (idx > 0) {
                                  const k = line.slice(0, idx).trim();
                                  const v = line.slice(idx + 1).trim();
                                  if (k) nextEnv[k] = v;
                                }
                              });
                              updateMcpSpec(expandedMcp.id, (m) => ({
                                ...m,
                                env: nextEnv,
                              }));
                            }}
                            placeholder={"PYTHONUNBUFFERED=1"}
                            className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 font-mono text-[10px]"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <textarea
                          rows={8}
                          spellCheck={false}
                          value={jsonDraft}
                          onChange={(e) => {
                            jsonDirtyRef.current = true;
                            setJsonDraft(e.target.value);
                            setJsonDirty(true);
                            setJsonError(null);
                          }}
                          className="w-full bg-slate-950 border border-slate-800 focus:border-purple-500 rounded p-2 font-mono text-[10px] text-emerald-300 leading-relaxed focus:outline-none"
                        />
                        {jsonError && (
                          <div className="p-1.5 rounded bg-rose-950/70 border border-rose-700/70 text-rose-200 text-[10px]">
                            {jsonError}
                          </div>
                        )}
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              jsonDirtyRef.current = false;
                              setJsonDraft(computedJson);
                              setJsonDirty(false);
                              setJsonError(null);
                            }}
                            disabled={!jsonDirty && !jsonError}
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 text-[10px] cursor-pointer"
                          >
                            Revert
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApplyInlineJson(expandedMcp)}
                            className="px-2.5 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-semibold cursor-pointer"
                          >
                            Apply JSON
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
