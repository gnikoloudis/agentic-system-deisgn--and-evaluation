import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
  RefreshCw,
  Sparkles,
  Unlink,
  UserCheck,
} from "lucide-react";
import type {
  AgentArchitecture,
  HarnessModelsConfig,
  HarnessType,
  RoleSpec,
  SubagentSpec,
} from "../types";
import {
  assignRoleToSubagentInBlueprint,
  createRoleFromMissingIdInBlueprint,
  extractRoleFromSubagentInBlueprint,
  getRoleForSubagent,
  getUniqueRoleId,
  hasRoleDefaults,
  reapplyRoleDefaultsInBlueprint,
  unlinkRoleFromSubagentInBlueprint,
} from "../utils/roles";
import { RoleEditorForm } from "./RoleEditorForm";

interface Props {
  blueprint: AgentArchitecture;
  subagent: SubagentSpec;
  targetHarness: HarnessType;
  harnessModels: HarnessModelsConfig | null;
  onUpdateBlueprint: (updated: AgentArchitecture) => void;
  onOpenRolesTab: () => void;
  onNotify?: (text: string, type?: "ok" | "err") => void;
}

export const AgentRoleConfigPanel: React.FC<Props> = ({
  blueprint,
  subagent,
  targetHarness,
  harnessModels,
  onUpdateBlueprint,
  onOpenRolesTab,
  onNotify,
}) => {
  const [isEditorExpanded, setIsEditorExpanded] = useState<boolean>(false);

  useEffect(() => {
    setIsEditorExpanded(false);
  }, [subagent.id]);

  const blueprintRoles = blueprint.roles || [];
  const rawRoleId = subagent.role_id?.trim() || "";
  const linkedRole = getRoleForSubagent(blueprint, subagent);
  const isLinked = Boolean(rawRoleId);
  const isUnresolved = isLinked && !linkedRole;

  const statusPill = isUnresolved
    ? {
        label: `Unresolved: ${rawRoleId}`,
        cls: "bg-amber-950/90 text-amber-200 border-amber-600/70",
      }
    : linkedRole
      ? {
          label: `Linked: ${linkedRole.id}`,
          cls: "bg-teal-950/90 text-teal-200 border-teal-600/70",
        }
      : {
          label: "Custom",
          cls: "bg-slate-900 text-slate-300 border-slate-700",
        };

  const handleCreateAndAssignRole = () => {
    const newId = getUniqueRoleId(blueprint, `${subagent.id}-role`);
    const newRole: RoleSpec = {
      id: newId,
      name: subagent.name ? `${subagent.name} Role` : `Role ${blueprintRoles.length + 1}`,
      description: subagent.role || "",
      instructions: "",
      default_model: null,
      default_tools: null,
      default_permissions: null,
    };
    onUpdateBlueprint({
      ...blueprint,
      roles: [...blueprintRoles, newRole],
      subagents: blueprint.subagents.map((s) =>
        s.id === subagent.id ? { ...s, role_id: newRole.id } : s
      ),
    });
    setIsEditorExpanded(true);
    onNotify?.(`Created and linked Role '${newRole.id}' to '${subagent.id}'`);
  };

  const handleCreateMissingRole = () => {
    if (!rawRoleId) return;
    const res = createRoleFromMissingIdInBlueprint(
      blueprint,
      rawRoleId,
      subagent.role || ""
    );
    onUpdateBlueprint(res.blueprint);
    setIsEditorExpanded(true);
    onNotify?.(`Created missing Role '${res.role.id}'`);
  };

  const handleExtractRole = () => {
    const extracted = extractRoleFromSubagentInBlueprint(blueprint, subagent.id);
    if (!extracted) return;
    onUpdateBlueprint(extracted.blueprint);
    setIsEditorExpanded(true);
    onNotify?.(
      `Extracted reusable Role '${extracted.role.id}' and linked '${subagent.id}'`
    );
  };

  const handleDropdownChange = (nextRoleId: string) => {
    if (!nextRoleId) {
      onUpdateBlueprint(
        unlinkRoleFromSubagentInBlueprint(blueprint, subagent.id)
      );
      setIsEditorExpanded(false);
      onNotify?.(`Unlinked Role from '${subagent.id}'`);
      return;
    }
    const targetRole = blueprintRoles.find((r) => r.id === nextRoleId);
    onUpdateBlueprint(
      assignRoleToSubagentInBlueprint(blueprint, subagent.id, nextRoleId, true)
    );
    if (targetRole && hasRoleDefaults(targetRole)) {
      onNotify?.(
        `Linked Role '${nextRoleId}' and applied its archetype defaults to '${subagent.id}'`
      );
    } else {
      onNotify?.(`Linked Role '${nextRoleId}' to '${subagent.id}'`);
    }
  };

  return (
    <div className="p-2.5 rounded-xl bg-slate-950 border border-teal-800/50 space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider text-teal-300 flex items-center gap-1">
            <UserCheck className="w-3 h-3" />
            Role
          </span>
          <span
            className={`text-[9px] font-mono px-1.5 py-0.5 rounded border truncate max-w-[165px] ${statusPill.cls}`}
            title={statusPill.label}
          >
            {statusPill.label}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCreateAndAssignRole}
            className="px-2 py-0.5 rounded bg-teal-700 hover:bg-teal-600 text-white text-[10px] font-semibold cursor-pointer inline-flex items-center gap-0.5"
          >
            <Plus className="w-2.5 h-2.5" />
            New Role
          </button>
          <button
            type="button"
            onClick={onOpenRolesTab}
            className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-teal-200 text-[10px] font-semibold cursor-pointer inline-flex items-center gap-1"
            title="Manage all reusable Roles in this blueprint"
          >
            <ExternalLink className="w-2.5 h-2.5" />
            Manage All
          </button>
        </div>
      </div>

      {/* Unresolved Role Warning Banner */}
      {isUnresolved && (
        <div className="p-2 rounded-lg bg-amber-950/50 border border-amber-600/60 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Unresolved role_id{" "}
            <code className="font-mono text-amber-200">{rawRoleId}</code> (falling
            back to inline description)
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCreateMissingRole}
              className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-semibold cursor-pointer"
            >
              Create Role
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateBlueprint(
                  unlinkRoleFromSubagentInBlueprint(blueprint, subagent.id)
                )
              }
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] cursor-pointer"
            >
              Unlink
            </button>
          </div>
        </div>
      )}

      {/* Role Selector Dropdown */}
      <div>
        <label className="block text-[10px] text-slate-400 mb-0.5">
          Assigned Reusable Role
        </label>
        <select
          value={rawRoleId}
          onChange={(e) => handleDropdownChange(e.target.value)}
          className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-[11px] text-teal-200 focus:outline-none focus:border-teal-500"
        >
          <option value="">Custom (Unlinked free-text role)</option>
          {blueprintRoles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.id})
            </option>
          ))}
          {isUnresolved && (
            <option value={rawRoleId}>
              [Unresolved] {rawRoleId}
            </option>
          )}
        </select>
      </div>

      {/* State 1: Unlinked Custom Subagent */}
      {!isLinked && (
        <div className="space-y-2">
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              Role Description (Used by Orchestrator Router)
            </label>
            <input
              value={subagent.role || ""}
              onChange={(e) =>
                onUpdateBlueprint({
                  ...blueprint,
                  subagents: blueprint.subagents.map((s) =>
                    s.id === subagent.id ? { ...s, role: e.target.value } : s
                  ),
                })
              }
              placeholder="Short role description used by orchestrator to route tasks"
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-[11px] focus:outline-none focus:border-teal-500"
            />
          </div>
          <button
            type="button"
            onClick={handleExtractRole}
            className="w-full py-1.5 px-2.5 rounded-lg bg-teal-950/80 hover:bg-teal-900/80 border border-teal-700/60 text-teal-200 text-[10px] font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3 h-3" />
            Extract as Reusable Role
          </button>
        </div>
      )}

      {/* State 2: Linked Resolved Role */}
      {linkedRole && (
        <div className="space-y-2">
          <div className="p-2 rounded-lg bg-slate-900/90 border border-teal-800/40 space-y-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-teal-200 truncate">
                {linkedRole.name}
              </span>
              <span className="text-[9px] font-mono text-teal-400 shrink-0">
                {linkedRole.id}
              </span>
            </div>
            <div className="text-[11px] text-slate-300 leading-relaxed">
              {linkedRole.description?.trim() ? (
                linkedRole.description
              ) : (
                <span className="text-slate-500 italic">
                  No routing description set on this Role yet.
                </span>
              )}
            </div>
            {linkedRole.instructions?.trim() && (
              <div className="pt-1 border-t border-slate-800 text-[10px] font-mono text-slate-400 whitespace-pre-wrap line-clamp-3">
                {linkedRole.instructions.trim()}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-1.5 flex-wrap">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasRoleDefaults(linkedRole)}
                onClick={() => {
                  onUpdateBlueprint(
                    reapplyRoleDefaultsInBlueprint(blueprint, subagent.id)
                  );
                  onNotify?.(
                    `Re-applied defaults from Role '${linkedRole.id}' to '${subagent.id}'`
                  );
                }}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-teal-900/60 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-700 text-teal-200 text-[10px] font-medium cursor-pointer inline-flex items-center gap-1"
                title={
                  hasRoleDefaults(linkedRole)
                    ? "Copy model, tools, and permissions defaults from this Role onto the subagent"
                    : "This Role has no archetype defaults configured"
                }
              >
                <RefreshCw className="w-2.5 h-2.5" />
                Re-apply Role defaults
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateBlueprint(
                    unlinkRoleFromSubagentInBlueprint(blueprint, subagent.id)
                  );
                  setIsEditorExpanded(false);
                  onNotify?.(`Unlinked Role from '${subagent.id}'`);
                }}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[10px] cursor-pointer inline-flex items-center gap-1"
              >
                <Unlink className="w-2.5 h-2.5" />
                Unlink
              </button>
            </div>
            <button
              type="button"
              onClick={() => setIsEditorExpanded((v) => !v)}
              className="px-2 py-1 rounded bg-teal-950/90 hover:bg-teal-900 border border-teal-700/60 text-teal-200 text-[10px] font-semibold cursor-pointer inline-flex items-center gap-0.5"
            >
              {isEditorExpanded ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              {isEditorExpanded ? "Close Editor" : "Edit Role"}
            </button>
          </div>

          {isEditorExpanded && (
            <div className="pt-2 border-t border-slate-800">
              <RoleEditorForm
                role={linkedRole}
                blueprint={blueprint}
                targetHarness={targetHarness}
                harnessModels={harnessModels}
                onUpdateBlueprint={onUpdateBlueprint}
                onDeletedRole={() => setIsEditorExpanded(false)}
                onNotify={onNotify}
              />
            </div>
          )}
        </div>
      )}

      {/* State 3: Linked Unresolved Fallback Input */}
      {isUnresolved && (
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">
            Fallback Role Description (Used while Role ID is unresolved)
          </label>
          <input
            value={subagent.role || ""}
            onChange={(e) =>
              onUpdateBlueprint({
                ...blueprint,
                subagents: blueprint.subagents.map((s) =>
                  s.id === subagent.id ? { ...s, role: e.target.value } : s
                ),
              })
            }
            placeholder="Fallback role description..."
            className="w-full bg-slate-900 border border-amber-700/50 rounded-lg px-2.5 py-1.5 text-[11px] focus:outline-none focus:border-amber-500"
          />
        </div>
      )}
    </div>
  );
};
