import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ChevronDown,
  ChevronRight,
  Database,
  Plus,
  Server,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  AgentArchitecture,
  MCPServerSpec,
  MemoryBackend,
  MemoryFileFormat,
  MemoryKind,
  MemoryLifetime,
  MemoryStoreSpec,
  NativeMemoryScope,
} from "../types";
import {
  MEMORY_KG_MCP_PRESET,
  MEMORY_TEMPLATES,
  type MemoryTemplatePreset,
  cloneMemoryStoreSpec,
  createDefaultMemoryStore,
  defaultResolvedMemoryPath,
  demoteSharedMemoryToPrivate,
  ensureMemoryKgMcpInBlueprint,
  findSharedMemoryPosition,
  findUnresolvedMemoryReferences,
  getAgentMemoryBinding,
  getAgentsBoundToMemory,
  getUniqueMemoryId,
  removeSharedMemoryStore,
  renameSharedMemoryInBlueprint,
  setAgentMemoryAccess,
} from "../utils/memoryScope";
import { findIndependentMcpPositionNearAgent, getSafeMcpLayoutKey, type AgentKind } from "../utils/mcpScope";

export interface MemoryStoreFieldsEditorProps {
  store: MemoryStoreSpec;
  blueprint: AgentArchitecture;
  scope: "shared" | "private";
  ownerAgentKind?: AgentKind;
  ownerAgentId?: string;
  onChangeStore: (updater: (curr: MemoryStoreSpec) => MemoryStoreSpec) => void;
  onRenameStoreId: (oldId: string, rawNewId: string) => { newId: string; error?: string };
  onEnsureMemoryKgMcp?: () => void;
  onNotify?: (text: string, type?: "ok" | "err") => void;
}

export const MemoryStoreFieldsEditor: React.FC<MemoryStoreFieldsEditorProps> = ({
  store,
  blueprint,
  scope,
  ownerAgentKind,
  ownerAgentId,
  onChangeStore,
  onRenameStoreId,
  onEnsureMemoryKgMcp,
  onNotify,
}) => {
  const sharedMcps = blueprint.mcp_servers || [];
  const embeddedMcpsByAgent = useMemo(() => {
    const entries: Array<{ agentId: string; server: MCPServerSpec }> = [];
    for (const srv of blueprint.orchestrator.embedded_mcp_servers || []) {
      entries.push({ agentId: blueprint.orchestrator.id, server: srv });
    }
    for (const sa of blueprint.subagents || []) {
      for (const srv of sa.embedded_mcp_servers || []) {
        entries.push({ agentId: sa.id, server: srv });
      }
    }
    if (scope === "private" && ownerAgentId) {
      entries.sort((a, b) =>
        a.agentId === ownerAgentId ? -1 : b.agentId === ownerAgentId ? 1 : 0
      );
    }
    return entries;
  }, [blueprint, scope, ownerAgentId]);

  const ownerEmbeddedMcps = useMemo(() => {
    if (scope !== "private" || !ownerAgentId) return [];
    if (ownerAgentKind === "orchestrator") {
      return blueprint.orchestrator.embedded_mcp_servers || [];
    }
    return (
      blueprint.subagents.find((s) => s.id === ownerAgentId)
        ?.embedded_mcp_servers || []
    );
  }, [blueprint, scope, ownerAgentKind, ownerAgentId]);

  const hasMemoryKg = sharedMcps.some((m) => m.id === MEMORY_KG_MCP_PRESET.id);
  const currentMcpId = store.mcp_server_id?.trim() || "";
  const isSelectedMcpResolved =
    Boolean(currentMcpId) &&
    (sharedMcps.some((m) => m.id === currentMcpId) ||
      (scope === "private" && ownerEmbeddedMcps.some((m) => m.id === currentMcpId)));

  const resolvedDefaultPath = defaultResolvedMemoryPath(
    { ...store, path: null },
    scope === "private" ? ownerAgentId : null
  );
  const effectivePath = defaultResolvedMemoryPath(
    store,
    scope === "private" ? ownerAgentId : null
  );

  const handleIdCommit = (rawValue: string, inputEl: HTMLInputElement) => {
    const trimmed = rawValue.trim();
    if (!trimmed || trimmed === store.id) {
      inputEl.value = store.id;
      return;
    }
    const res = onRenameStoreId(store.id, rawValue);
    if (res.error) {
      inputEl.value = store.id;
      onNotify?.(res.error, "err");
    }
  };

  return (
    <div className="space-y-2.5 text-[11px]">
      {/* ID & Name */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">
            Memory Store ID <span className="text-[9px] text-slate-500">(Enter/blur)</span>
          </label>
          <input
            key={`mem-id-${scope}-${ownerAgentId || "shared"}-${store.id}`}
            defaultValue={store.id}
            onBlur={(e) => handleIdCommit(e.target.value, e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleIdCommit(e.currentTarget.value, e.currentTarget);
              }
            }}
            placeholder="e.g. project-knowledge"
            className="w-full bg-slate-950 border border-rose-700/60 rounded px-2 py-1 font-mono text-[11px] text-rose-200 focus:outline-none focus:border-rose-400"
          />
        </div>
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">
            Display Name
          </label>
          <input
            value={store.name}
            onChange={(e) =>
              onChangeStore((m) => ({ ...m, name: e.target.value }))
            }
            placeholder="Project Knowledge Base"
            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-rose-500"
          />
        </div>
      </div>

      {/* Description */}
      <div>
        <label className="block text-[10px] text-slate-400 mb-0.5">
          Description (Purpose &amp; Contents)
        </label>
        <input
          value={store.description || ""}
          onChange={(e) =>
            onChangeStore((m) => ({ ...m, description: e.target.value }))
          }
          placeholder="What facts, lessons, or state agents store here..."
          className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-rose-500"
        />
      </div>

      {/* Backend, Kind, Lifetime */}
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">
            Backend
          </label>
          <select
            value={store.backend}
            onChange={(e) => {
              const nextBackend = e.target.value as MemoryBackend;
              onChangeStore((m) => ({
                ...m,
                backend: nextBackend,
                mcp_server_id:
                  nextBackend === "mcp"
                    ? m.mcp_server_id ||
                      sharedMcps.find((s) => s.id === "memory-kg")?.id ||
                      sharedMcps[0]?.id ||
                      null
                    : m.mcp_server_id ?? null,
              }));
            }}
            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-rose-200 focus:outline-none focus:border-rose-500"
          >
            <option value="file">file</option>
            <option value="native">native</option>
            <option value="mcp">mcp</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">
            Kind
          </label>
          <select
            value={store.kind}
            onChange={(e) =>
              onChangeStore((m) => ({
                ...m,
                kind: e.target.value as MemoryKind,
              }))
            }
            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-slate-200 focus:outline-none focus:border-rose-500"
          >
            <option value="semantic">semantic</option>
            <option value="episodic">episodic</option>
            <option value="working">working</option>
            <option value="procedural">procedural</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">
            Lifetime
          </label>
          <select
            value={store.lifetime}
            onChange={(e) =>
              onChangeStore((m) => ({
                ...m,
                lifetime: e.target.value as MemoryLifetime,
              }))
            }
            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-slate-200 focus:outline-none focus:border-rose-500"
          >
            <option value="persistent">persistent</option>
            <option value="session">session</option>
          </select>
        </div>
      </div>

      {/* Conditional Backend-Specific Options */}
      {store.backend === "file" && (
        <div className="p-2 rounded-lg bg-slate-950/90 border border-rose-900/40 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
            File-Backed Store Options
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="block text-[10px] text-slate-400 mb-0.5">
                Relative File Path (Optional)
              </label>
              <input
                value={store.path || ""}
                onChange={(e) =>
                  onChangeStore((m) => ({
                    ...m,
                    path: e.target.value ? e.target.value : null,
                  }))
                }
                placeholder={resolvedDefaultPath || ".harness-eval/memory/store.md"}
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-slate-200 focus:outline-none focus:border-rose-500"
              />
              {effectivePath && (
                <div className="text-[9px] font-mono text-slate-400 mt-0.5 truncate">
                  Resolved: <span className="text-rose-200">{effectivePath}</span>
                </div>
              )}
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">
                Format
              </label>
              <select
                value={store.format}
                onChange={(e) =>
                  onChangeStore((m) => ({
                    ...m,
                    format: e.target.value as MemoryFileFormat,
                  }))
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-slate-200"
              >
                <option value="markdown">markdown</option>
                <option value="json">json</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(store.track_in_git)}
              onChange={(e) =>
                onChangeStore((m) => ({ ...m, track_in_git: e.target.checked }))
              }
              className="accent-rose-500"
            />
            <span>
              Track in Git (if unchecked, non-<code>.harness-eval</code> files are
              excluded from benchmark diff scoring)
            </span>
          </label>

          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              Seed Content (Deployed if file does not exist)
            </label>
            <textarea
              rows={3}
              value={store.seed_content || ""}
              onChange={(e) =>
                onChangeStore((m) => ({ ...m, seed_content: e.target.value }))
              }
              placeholder={
                store.format === "json"
                  ? '{"notes": []}'
                  : "# Memory Store\n\nInitial seed guidance..."
              }
              className="w-full bg-slate-900 border border-slate-800 rounded p-2 font-mono text-[10px] text-emerald-200 leading-relaxed focus:outline-none focus:border-rose-500"
            />
          </div>
        </div>
      )}

      {store.backend === "native" && (
        <div className="p-2 rounded-lg bg-slate-950/90 border border-rose-900/40 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
            Native Harness Memory Options
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">
                Native Scope
              </label>
              <select
                value={store.native_scope || ""}
                onChange={(e) =>
                  onChangeStore((m) => ({
                    ...m,
                    native_scope: (e.target.value || null) as NativeMemoryScope | null,
                  }))
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-slate-200"
              >
                <option value="">unset (harness default)</option>
                <option value="project">project</option>
                <option value="user">user</option>
                <option value="local">local</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">
                Auto Memory Enabled
              </label>
              <select
                value={
                  store.auto_memory_enabled === true
                    ? "true"
                    : store.auto_memory_enabled === false
                    ? "false"
                    : "unset"
                }
                onChange={(e) => {
                  const val = e.target.value;
                  onChangeStore((m) => ({
                    ...m,
                    auto_memory_enabled:
                      val === "true" ? true : val === "false" ? false : null,
                  }));
                }}
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-slate-200"
              >
                <option value="unset">unset</option>
                <option value="true">true</option>
                <option value="false">false</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              Optional Native File Path (e.g. <code>MEMORY.md</code>)
            </label>
            <input
              value={store.path || ""}
              onChange={(e) =>
                onChangeStore((m) => ({
                  ...m,
                  path: e.target.value ? e.target.value : null,
                }))
              }
              placeholder="MEMORY.md (optional)"
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-slate-200"
            />
          </div>
        </div>
      )}

      {store.backend === "mcp" && (
        <div className="p-2 rounded-lg bg-slate-950/90 border border-rose-900/40 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
              MCP-Backed Memory Options
            </span>
            {!hasMemoryKg && onEnsureMemoryKgMcp && (
              <button
                type="button"
                onClick={onEnsureMemoryKgMcp}
                className="px-2 py-0.5 rounded bg-purple-700 hover:bg-purple-600 text-white text-[10px] font-semibold cursor-pointer inline-flex items-center gap-1"
              >
                <Server className="w-2.5 h-2.5" />
                + Add memory-kg MCP
              </button>
            )}
          </div>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              MCP Server ID
            </label>
            <select
              value={store.mcp_server_id || ""}
              onChange={(e) =>
                onChangeStore((m) => ({
                  ...m,
                  mcp_server_id: e.target.value || null,
                }))
              }
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-purple-200"
            >
              <option value="">-- Select MCP server --</option>
              {sharedMcps.length > 0 && (
                <optgroup label="Shared Blueprint MCP Servers">
                  {sharedMcps.map((srv) => (
                    <option key={`shared-${srv.id}`} value={srv.id}>
                      {srv.id} ({srv.transport})
                    </option>
                  ))}
                </optgroup>
              )}
              {embeddedMcpsByAgent.length > 0 && (
                <optgroup label="Agent Embedded MCP Servers">
                  {embeddedMcpsByAgent.map(({ agentId: agId, server }) => (
                    <option key={`emb-${agId}-${server.id}`} value={server.id}>
                      {server.id} (embedded in {agId})
                    </option>
                  ))}
                </optgroup>
              )}
              {currentMcpId && !isSelectedMcpResolved && (
                <option value={currentMcpId}>
                  [Unresolved] {currentMcpId}
                </option>
              )}
            </select>
          </div>
          {(!currentMcpId || !isSelectedMcpResolved) && (
            <div className="p-1.5 rounded bg-amber-950/50 border border-amber-700/60 text-amber-200 text-[10px] flex items-center justify-between gap-2">
              <span className="flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                {!currentMcpId
                  ? "Select an MCP server ID for this memory store."
                  : `MCP server '${currentMcpId}' is not defined in blueprint.mcp_servers${
                      scope === "private" ? " or this agent's embedded MCPs" : ""
                    }.`}
              </span>
              {!hasMemoryKg && onEnsureMemoryKgMcp && (
                <button
                  type="button"
                  onClick={onEnsureMemoryKgMcp}
                  className="px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold shrink-0 cursor-pointer"
                >
                  Use memory-kg
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Retention & Lifecycle */}
      <div className="p-2 rounded-lg bg-slate-950/90 border border-slate-800 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
          Retention &amp; Lifecycle Flags
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              Max Entries (1–10000)
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={store.max_entries ?? ""}
              onChange={(e) => {
                const raw = e.target.value.trim();
                const parsed = raw ? Math.max(1, Math.min(10000, Number(raw))) : null;
                onChangeStore((m) => ({
                  ...m,
                  max_entries: Number.isFinite(parsed) ? parsed : null,
                }));
              }}
              placeholder="Unlimited"
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px]"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              Retention Policy
            </label>
            <input
              value={store.retention_policy || ""}
              onChange={(e) =>
                onChangeStore((m) => ({
                  ...m,
                  retention_policy: e.target.value.trim() ? e.target.value : null,
                }))
              }
              placeholder="e.g. lru, fifo, summarize"
              className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px]"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[10px] text-slate-300">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(store.flush_on_compact)}
              onChange={(e) =>
                onChangeStore((m) => ({ ...m, flush_on_compact: e.target.checked }))
              }
              className="accent-rose-500"
            />
            <span>Flush on Compact (PreCompact)</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(store.flush_on_stop)}
              onChange={(e) =>
                onChangeStore((m) => ({ ...m, flush_on_stop: e.target.checked }))
              }
              className="accent-rose-500"
            />
            <span>Flush on Stop</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(store.auto_generate_skills)}
              onChange={(e) =>
                onChangeStore((m) => ({
                  ...m,
                  auto_generate_skills: e.target.checked,
                }))
              }
              className="accent-rose-500"
            />
            <span>Auto-Generate /remember &amp; /recall</span>
          </label>
        </div>
      </div>
    </div>
  );
};

export interface MemoryStoreEditorCardProps {
  store: MemoryStoreSpec;
  blueprint: AgentArchitecture;
  isExpanded?: boolean;
  alwaysExpanded?: boolean;
  onToggleExpand?: () => void;
  onUpdateBlueprint: (updated: AgentArchitecture) => void;
  onRenamedMemoryId?: (oldId: string, newId: string) => void;
  onDeletedMemory?: (memoryId: string) => void;
  onDemotedToPrivate?: (
    agentKind: AgentKind,
    agentId: string,
    privateId: string
  ) => void;
  onSelectAgent?: (agentKind: AgentKind, agentId: string) => void;
  onNotify?: (text: string, type?: "ok" | "err") => void;
}

export const MemoryStoreEditorCard: React.FC<MemoryStoreEditorCardProps> = ({
  store,
  blueprint,
  isExpanded = false,
  alwaysExpanded = false,
  onToggleExpand,
  onUpdateBlueprint,
  onRenamedMemoryId,
  onDeletedMemory,
  onDemotedToPrivate,
  onSelectAgent,
  onNotify,
}) => {
  const allAgents: Array<{ kind: AgentKind; id: string; name: string }> = useMemo(
    () => [
      {
        kind: "orchestrator",
        id: blueprint.orchestrator.id,
        name: blueprint.orchestrator.name,
      },
      ...(blueprint.subagents || []).map((sa) => ({
        kind: "subagent" as const,
        id: sa.id,
        name: sa.name,
      })),
    ],
    [blueprint.orchestrator.id, blueprint.orchestrator.name, blueprint.subagents]
  );

  const [demoteAgentId, setDemoteAgentId] = useState<string>(
    () => allAgents[0]?.id || blueprint.orchestrator.id
  );

  useEffect(() => {
    if (!allAgents.some((a) => a.id === demoteAgentId)) {
      setDemoteAgentId(allAgents[0]?.id || blueprint.orchestrator.id);
    }
  }, [allAgents, demoteAgentId, blueprint.orchestrator.id]);

  const boundAgents = useMemo(
    () => getAgentsBoundToMemory(blueprint, store.id),
    [blueprint, store.id]
  );

  const updateSharedStore = (
    updater: (curr: MemoryStoreSpec) => MemoryStoreSpec
  ) => {
    onUpdateBlueprint({
      ...blueprint,
      memory_stores: (blueprint.memory_stores || []).map((m) =>
        m.id === store.id ? updater(m) : m
      ),
    });
  };

  const handleRenameSharedId = (oldId: string, rawNewId: string) => {
    const res = renameSharedMemoryInBlueprint(blueprint, oldId, rawNewId);
    if (!res.error && res.newId !== oldId) {
      onUpdateBlueprint(res.blueprint);
      onRenamedMemoryId?.(oldId, res.newId);
      onNotify?.(`Renamed memory store '${oldId}' -> '${res.newId}'`);
    }
    return { newId: res.newId, error: res.error };
  };

  const handleEnsureMemoryKg = () => {
    const res = ensureMemoryKgMcpInBlueprint(blueprint);
    const updatedBp: AgentArchitecture = {
      ...res.blueprint,
      memory_stores: (res.blueprint.memory_stores || []).map((m) =>
        m.id === store.id ? { ...m, mcp_server_id: MEMORY_KG_MCP_PRESET.id } : m
      ),
    };
    onUpdateBlueprint(updatedBp);
    onNotify?.(
      res.added
        ? `Added 'memory-kg' MCP server and linked it to '${store.id}'`
        : `Linked '${store.id}' to 'memory-kg' MCP server`
    );
  };

  const handleDelete = () => {
    onUpdateBlueprint(removeSharedMemoryStore(blueprint, store.id));
    onDeletedMemory?.(store.id);
    onNotify?.(`Deleted shared memory store '${store.id}'`);
  };

  const handleDemote = () => {
    const target =
      allAgents.find((a) => a.id === demoteAgentId) || allAgents[0];
    if (!target) return;
    const res = demoteSharedMemoryToPrivate(
      blueprint,
      store.id,
      target.kind,
      target.id
    );
    if (!res) return;
    onUpdateBlueprint(res.blueprint);
    onDemotedToPrivate?.(target.kind, target.id, res.privateId);
    onNotify?.(
      res.collided
        ? `Demoted '${store.id}' to private memory '${res.privateId}' on '${target.id}' (disambiguated on collision)`
        : `Demoted shared memory '${store.id}' into private memory on '${target.id}'`
    );
  };

  const resolvedPath = defaultResolvedMemoryPath(store, null);
  const showBody = alwaysExpanded || isExpanded;

  return (
    <div
      className={`rounded-xl border transition-colors ${
        showBody
          ? "bg-slate-900 border-rose-500/70"
          : "bg-slate-950 border-slate-800 hover:border-rose-800/70"
      }`}
    >
      {!alwaysExpanded && (
        <div className="p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold text-xs text-white truncate">
                  {store.name || store.id}
                </span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-950/90 text-rose-200 border border-rose-700/60">
                  {store.id}
                </span>
                <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-800 text-rose-300 border border-slate-700">
                  {store.backend}
                </span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700">
                  {store.kind}
                </span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
                  {store.lifetime}
                </span>
              </div>
              {store.description?.trim() && (
                <div className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                  {store.description}
                </div>
              )}
              <div className="flex items-center flex-wrap gap-1.5 mt-1.5 text-[10px]">
                {resolvedPath && (
                  <span className="font-mono text-slate-400 bg-slate-900/90 px-1.5 py-0.5 rounded border border-slate-800 truncate max-w-full">
                    {resolvedPath}
                  </span>
                )}
                {store.backend === "mcp" && store.mcp_server_id && (
                  <span className="font-mono text-purple-200 bg-purple-950/70 px-1.5 py-0.5 rounded border border-purple-700/50">
                    mcp: {store.mcp_server_id}
                  </span>
                )}
                <span
                  className={`px-1.5 py-0.5 rounded border ${
                    boundAgents.length >= 2
                      ? "bg-rose-950/80 text-rose-200 border-rose-600/60"
                      : boundAgents.length === 1
                      ? "bg-cyan-950/70 text-cyan-200 border-cyan-700/60"
                      : "bg-slate-800 text-slate-400 border-slate-700"
                  }`}
                >
                  {boundAgents.length >= 2
                    ? `Shared · ${boundAgents.length} agents`
                    : boundAgents.length === 1
                    ? `1 agent (${boundAgents[0].access === "read" ? "R" : "RW"})`
                    : "Unassigned"}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onToggleExpand}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-900/70 text-slate-200 text-[10px] font-medium cursor-pointer inline-flex items-center gap-0.5"
              >
                {isExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                {isExpanded ? "Close" : "Edit"}
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                title={`Delete shared memory store '${store.id}'`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {showBody && (
        <div
          className={`space-y-3 ${
            alwaysExpanded ? "p-3" : "px-3 pb-3 pt-2.5 border-t border-slate-800"
          }`}
        >
          <MemoryStoreFieldsEditor
            store={store}
            blueprint={blueprint}
            scope="shared"
            onChangeStore={updateSharedStore}
            onRenameStoreId={handleRenameSharedId}
            onEnsureMemoryKgMcp={handleEnsureMemoryKg}
            onNotify={onNotify}
          />

          {/* Per-Agent Access Matrix (None | R | RW) */}
          <div className="p-2.5 rounded-xl bg-slate-950 border border-rose-800/50 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
                Per-Agent Access Matrix (None | R | RW)
              </span>
              <span className="text-[10px] text-slate-500">
                Least-privilege read/write guard
              </span>
            </div>
            <div className="space-y-1.5">
              {allAgents.map((ag) => {
                const binding = getAgentMemoryBinding(
                  blueprint,
                  ag.kind,
                  ag.id,
                  store.id
                );
                const currentMode = binding ? binding.access : "none";
                return (
                  <div
                    key={`${ag.kind}-${ag.id}`}
                    className="rounded-lg bg-slate-900/90 border border-slate-800 px-2 py-1.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectAgent?.(ag.kind, ag.id)}
                        className="text-left min-w-0 flex items-center gap-1.5 cursor-pointer hover:underline"
                        title={`Inspect ${ag.id}`}
                      >
                        <span
                          className={`font-mono text-[10px] font-semibold truncate ${
                            ag.kind === "orchestrator"
                              ? "text-indigo-300"
                              : "text-cyan-300"
                          }`}
                        >
                          {ag.id}
                        </span>
                        <span className="text-[10px] text-slate-500 truncate">
                          ({ag.name})
                        </span>
                      </button>

                      <div
                        className="inline-flex rounded-md bg-slate-950 border border-slate-800 p-0.5 text-[10px] shrink-0"
                        role="group"
                        aria-label={`Memory access for ${ag.id}`}
                      >
                        {(
                          [
                            { id: "none", label: "None" },
                            { id: "read", label: "R" },
                            { id: "read_write", label: "RW" },
                          ] as const
                        ).map((opt) => {
                          const active = currentMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                onUpdateBlueprint(
                                  setAgentMemoryAccess(
                                    blueprint,
                                    ag.kind,
                                    ag.id,
                                    store.id,
                                    opt.id
                                  )
                                )
                              }
                              className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                                active
                                  ? opt.id === "none"
                                    ? "bg-slate-700 text-white"
                                    : opt.id === "read"
                                    ? "bg-amber-600/80 text-white"
                                    : "bg-rose-600 text-white"
                                  : "text-slate-400 hover:text-slate-200"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {binding && (
                      <input
                        value={binding.instructions || ""}
                        onChange={(e) =>
                          onUpdateBlueprint(
                            setAgentMemoryAccess(
                              blueprint,
                              ag.kind,
                              ag.id,
                              store.id,
                              binding.access,
                              e.target.value
                            )
                          )
                        }
                        placeholder={`Optional instructions for ${ag.id} when using '${store.id}'...`}
                        className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-rose-500"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Demote to Agent Private & Delete */}
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
              Scope Conversion (Demote to Private)
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={demoteAgentId}
                onChange={(e) => setDemoteAgentId(e.target.value)}
                className="flex-1 bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px] text-cyan-200"
              >
                {allAgents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.id} ({ag.kind})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleDemote}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-rose-950/90 border border-slate-700 hover:border-rose-500/70 text-rose-200 text-[10px] font-semibold cursor-pointer inline-flex items-center gap-1 shrink-0"
                title="Move this shared memory store inside a single agent as private memory"
              >
                <ArrowDownLeft className="w-3 h-3" />
                Demote to Agent Private
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={handleDelete}
              className="px-2.5 py-1 rounded bg-rose-950/70 hover:bg-rose-900/80 border border-rose-700/60 text-rose-200 text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              Delete Memory Store
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

interface MemoryManagerPanelProps {
  blueprint: AgentArchitecture;
  onUpdateBlueprint: (updated: AgentArchitecture) => void;
  onSelectAgent: (agentKind: AgentKind, agentId: string) => void;
  onFocusMemoryNode?: (memoryId: string) => void;
  onNotify?: (text: string, type?: "ok" | "err") => void;
}

export const MemoryManagerPanel: React.FC<MemoryManagerPanelProps> = ({
  blueprint,
  onUpdateBlueprint,
  onSelectAgent,
  onFocusMemoryNode,
  onNotify,
}) => {
  const [expandedStoreId, setExpandedStoreId] = useState<string | null>(null);
  const memoryStores = blueprint.memory_stores || [];
  const unresolved = useMemo(
    () => findUnresolvedMemoryReferences(blueprint),
    [blueprint]
  );

  useEffect(() => {
    if (
      expandedStoreId &&
      !memoryStores.some((m) => m.id === expandedStoreId)
    ) {
      setExpandedStoreId(null);
    }
  }, [expandedStoreId, memoryStores]);

  const handleAddBlankStore = () => {
    const newId = getUniqueMemoryId(
      blueprint,
      `memory-store-${memoryStores.length + 1}`
    );
    const newStore = createDefaultMemoryStore(newId, {
      name: `Memory Store ${memoryStores.length + 1}`,
      description: "Shared memory store accessible by authorized agents",
      backend: "file",
      kind: "semantic",
      lifetime: "persistent",
      format: "markdown",
      seed_content: `# ${newId}\n\nStore shared notes and findings here.\n`,
    });
    const pos = findSharedMemoryPosition(blueprint);
    onUpdateBlueprint({
      ...blueprint,
      memory_stores: [...memoryStores, newStore],
      visual_layout: {
        nodes: {
          ...(blueprint.visual_layout?.nodes || {}),
          [`memory:${newId}`]: pos,
        },
      },
    });
    setExpandedStoreId(newId);
    onNotify?.(`Created shared memory store '${newId}'`);
  };

  const handleAddTemplate = (preset: MemoryTemplatePreset) => {
    const newId = getUniqueMemoryId(blueprint, preset.spec.id);
    const created = cloneMemoryStoreSpec(preset.spec, newId);
    let nextBp: AgentArchitecture = blueprint;
    let addedKg = false;

    if (preset.requiresMemoryKgMcp) {
      const kgRes = ensureMemoryKgMcpInBlueprint(nextBp);
      nextBp = kgRes.blueprint;
      addedKg = kgRes.added;
    }

    const pos = findSharedMemoryPosition(nextBp);
    nextBp = {
      ...nextBp,
      memory_stores: [...(nextBp.memory_stores || []), created],
      visual_layout: {
        nodes: {
          ...(nextBp.visual_layout?.nodes || {}),
          [`memory:${newId}`]: pos,
        },
      },
    };
    onUpdateBlueprint(nextBp);
    setExpandedStoreId(newId);
    onNotify?.(
      addedKg
        ? `Added '${newId}' memory store and auto-registered 'memory-kg' MCP server`
        : `Added '${newId}' from ${preset.label} template`
    );
  };

  const handleCreateMissingStore = (missingId: string) => {
    const newStore = createDefaultMemoryStore(missingId, {
      name: missingId
        .split(/[-_]+/)
        .filter(Boolean)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
        .join(" "),
      description: `Shared memory store scaffolded for '${missingId}'`,
      backend: "file",
      kind: "semantic",
      lifetime: "persistent",
      format: "markdown",
    });
    const pos = findSharedMemoryPosition(blueprint);
    onUpdateBlueprint({
      ...blueprint,
      memory_stores: [...memoryStores, newStore],
      visual_layout: {
        nodes: {
          ...(blueprint.visual_layout?.nodes || {}),
          [`memory:${missingId}`]: pos,
        },
      },
    });
    setExpandedStoreId(missingId);
    onNotify?.(`Created missing shared memory store '${missingId}'`);
  };

  const handleRemoveStaleBindings = (missingId: string) => {
    let nextBp = blueprint;
    nextBp = setAgentMemoryAccess(
      nextBp,
      "orchestrator",
      nextBp.orchestrator.id,
      missingId,
      "none"
    );
    for (const sa of nextBp.subagents || []) {
      nextBp = setAgentMemoryAccess(nextBp, "subagent", sa.id, missingId, "none");
    }
    onUpdateBlueprint(nextBp);
    onNotify?.(`Removed stale bindings referencing '${missingId}'`);
  };

  const handleQuickAddMemoryKg = (targetMcpId?: string) => {
    const res = ensureMemoryKgMcpInBlueprint(blueprint);
    let nextBp = res.blueprint;
    const linkTargets = new Set(
      unresolved.missingMcpServers
        .filter((m) => m.isEmptyId || m.mcpServerId === (targetMcpId || "memory-kg"))
        .flatMap((m) => m.referencingStores.map((r) => `${r.scope}:${r.ownerAgentId || ""}:${r.storeId}`))
    );
    nextBp = {
      ...nextBp,
      memory_stores: (nextBp.memory_stores || []).map((s) =>
        linkTargets.has(`shared::${s.id}`) || (!s.mcp_server_id && s.backend === "mcp")
          ? { ...s, mcp_server_id: MEMORY_KG_MCP_PRESET.id }
          : s
      ),
      orchestrator: {
        ...nextBp.orchestrator,
        private_memory: (nextBp.orchestrator.private_memory || []).map((pm) =>
          linkTargets.has(`private:${nextBp.orchestrator.id}:${pm.id}`) ||
          (!pm.mcp_server_id && pm.backend === "mcp")
            ? { ...pm, mcp_server_id: MEMORY_KG_MCP_PRESET.id }
            : pm
        ),
      },
      subagents: nextBp.subagents.map((sa) => ({
        ...sa,
        private_memory: (sa.private_memory || []).map((pm) =>
          linkTargets.has(`private:${sa.id}:${pm.id}`) ||
          (!pm.mcp_server_id && pm.backend === "mcp")
            ? { ...pm, mcp_server_id: MEMORY_KG_MCP_PRESET.id }
            : pm
        ),
      })),
    };
    onUpdateBlueprint(nextBp);
    onNotify?.(`Added 'memory-kg' MCP server to blueprint and linked MCP memory store(s)`);
  };

  const handleCreateCustomMissingMcp = (mcpId: string) => {
    const cleanId = mcpId.trim();
    if (!cleanId) return;
    const existing = blueprint.mcp_servers || [];
    if (existing.some((m) => m.id === cleanId)) return;
    const stub: MCPServerSpec = {
      id: cleanId,
      description: `Memory MCP server (${cleanId})`,
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-memory"],
      cwd: null,
      url: null,
      headers: {},
      env: {},
    };
    const nextBp: AgentArchitecture = {
      ...blueprint,
      mcp_servers: [...existing, stub],
    };
    const layoutKey = getSafeMcpLayoutKey(nextBp, cleanId);
    const pos = findIndependentMcpPositionNearAgent(nextBp, blueprint.orchestrator.id);
    onUpdateBlueprint({
      ...nextBp,
      visual_layout: {
        nodes: {
          ...(nextBp.visual_layout?.nodes || {}),
          [layoutKey]: pos,
        },
      },
    });
    onNotify?.(`Created Independent MCP server '${cleanId}'`);
  };

  const compactionPct =
    blueprint.orchestrator.budgets?.context_compaction_threshold_pct ?? 80;

  return (
    <div className="flex-1 flex flex-col p-4 overflow-y-auto space-y-4 text-xs">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-bold text-white text-sm flex items-center gap-1.5">
            <Database className="w-4 h-4 text-rose-400" />
            Blueprint Memory Stores ({memoryStores.length})
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Configure shared persistent/session memory stores, least-privilege{" "}
            <code className="text-rose-300">R / RW</code> access, compaction flush,
            and auto-generated <code className="text-rose-300">/remember</code>{" "}
            &amp; <code className="text-rose-300">/recall</code> skills.
          </div>
        </div>
        <button
          type="button"
          onClick={handleAddBlankStore}
          className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          New Store
        </button>
      </div>

      {/* Global Memory Skills & Compaction Threshold Controls */}
      <div className="p-3 rounded-xl bg-slate-950 border border-rose-800/50 space-y-2.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
          Global Memory &amp; Context Compaction Settings
        </div>
        <label className="flex items-center justify-between gap-3 cursor-pointer text-[11px] text-slate-200">
          <span>
            Auto-generate <code>/remember</code> &amp; <code>/recall</code>{" "}
            skills for agents with memory bindings
          </span>
          <input
            type="checkbox"
            checked={Boolean(blueprint.auto_generate_memory_skills)}
            onChange={(e) =>
              onUpdateBlueprint({
                ...blueprint,
                auto_generate_memory_skills: e.target.checked,
              })
            }
            className="accent-rose-500"
          />
        </label>
        <div className="flex items-center justify-between gap-3 pt-1 border-t border-slate-800/80">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-200">
              Context Compaction Threshold (%)
            </div>
            <div className="text-[10px] text-slate-400">
              Triggers <code>PreCompact</code> &amp; <code>flush_on_compact</code>{" "}
              memory saves (20–99%)
            </div>
          </div>
          <input
            type="number"
            min={20}
            max={99}
            value={compactionPct}
            onChange={(e) => {
              const raw = Number(e.target.value);
              const clamped = Number.isFinite(raw)
                ? Math.max(20, Math.min(99, Math.round(raw)))
                : 80;
              onUpdateBlueprint({
                ...blueprint,
                orchestrator: {
                  ...blueprint.orchestrator,
                  budgets: {
                    ...blueprint.orchestrator.budgets,
                    context_compaction_threshold_pct: clamped,
                  },
                },
              });
            }}
            className="w-20 bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px] text-rose-200 text-right focus:outline-none focus:border-rose-500"
          />
        </div>
      </div>

      {/* Unresolved Reference Quick-Fix Banner */}
      {(unresolved.missingStores.length > 0 ||
        unresolved.missingMcpServers.length > 0) && (
        <div className="p-2.5 rounded-xl bg-amber-950/50 border border-amber-600/60 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Unresolved Memory References Detected
          </div>

          {unresolved.missingStores.map((item) => (
            <div
              key={`missing-store-${item.memoryId}`}
              className="flex items-center justify-between gap-2 bg-slate-950/85 border border-amber-800/50 rounded-lg px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="font-mono text-[11px] text-amber-200 truncate">
                  Missing Store: {item.memoryId}
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  Referenced by:{" "}
                  {item.referencingAgents.map((a) => `@${a.id}`).join(", ")}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCreateMissingStore(item.memoryId)}
                  className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-semibold cursor-pointer"
                >
                  Create Missing Store
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveStaleBindings(item.memoryId)}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] cursor-pointer"
                >
                  Remove Stale Binding
                </button>
              </div>
            </div>
          ))}

          {unresolved.missingMcpServers.map((item) => (
            <div
              key={`missing-mcp-${item.mcpServerId || "empty"}`}
              className="flex items-center justify-between gap-2 bg-slate-950/85 border border-amber-800/50 rounded-lg px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="font-mono text-[11px] text-amber-200 truncate">
                  {item.isEmptyId
                    ? "MCP memory store missing mcp_server_id"
                    : `Missing MCP Server: ${item.mcpServerId}`}
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  Used by:{" "}
                  {item.referencingStores
                    .map((s) =>
                      s.scope === "private"
                        ? `${s.ownerAgentId}:${s.storeId}`
                        : s.storeId
                    )
                    .join(", ")}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {!item.isEmptyId && item.mcpServerId !== "memory-kg" && (
                  <button
                    type="button"
                    onClick={() => handleCreateCustomMissingMcp(item.mcpServerId)}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-purple-200 text-[10px] cursor-pointer"
                  >
                    Create {item.mcpServerId}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleQuickAddMemoryKg(item.mcpServerId)}
                  className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-semibold cursor-pointer"
                >
                  Add memory-kg MCP
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 4 One-Click Presets */}
      <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1">
          <Sparkles className="w-3 h-3" />
          One-Click Memory Presets
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {MEMORY_TEMPLATES.map((preset) => (
            <button
              key={preset.templateId}
              type="button"
              onClick={() => handleAddTemplate(preset)}
              className="text-left p-2 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-800 hover:border-rose-500/60 transition-colors cursor-pointer space-y-0.5"
            >
              <div className="font-semibold text-[11px] text-rose-200 flex items-center justify-between gap-1">
                <span>+ {preset.label}</span>
                <span className="font-mono text-[9px] text-slate-400 uppercase">
                  {preset.spec.backend}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 leading-snug">
                {preset.shortDesc}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Shared Memory Store Cards */}
      {memoryStores.length === 0 ? (
        <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 text-[11px] leading-relaxed">
          No shared Blueprint Memory Stores defined yet. Click one of the{" "}
          <strong className="text-rose-300">One-Click Presets</strong> above or{" "}
          <strong className="text-rose-300">+ New Store</strong> to add a shared
          memory node on the canvas.
        </div>
      ) : (
        <div className="space-y-2.5">
          {memoryStores.map((store) => (
            <MemoryStoreEditorCard
              key={store.id}
              store={store}
              blueprint={blueprint}
              isExpanded={expandedStoreId === store.id}
              onToggleExpand={() =>
                setExpandedStoreId((curr) =>
                  curr === store.id ? null : store.id
                )
              }
              onUpdateBlueprint={onUpdateBlueprint}
              onRenamedMemoryId={(_, newId) => setExpandedStoreId(newId)}
              onDeletedMemory={() => setExpandedStoreId(null)}
              onSelectAgent={(kind, id) => onSelectAgent(kind, id)}
              onNotify={onNotify}
            />
          ))}
        </div>
      )}

      {memoryStores.length > 0 && onFocusMemoryNode && (
        <div className="text-[10px] text-slate-500 text-center">
          Tip: Click any{" "}
          <button
            type="button"
            onClick={() => onFocusMemoryNode(memoryStores[0].id)}
            className="text-rose-300 hover:underline cursor-pointer"
          >
            Rose Memory Store node
          </button>{" "}
          on the canvas or drag edges from agents to grant Read/Write access.
        </div>
      )}
    </div>
  );
};
