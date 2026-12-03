import React, { useState } from "react";
import { Plus, Sliders, Trash2 } from "lucide-react";
import type { AgentArchitecture, PatternConfig } from "../types";
import {
  DEFAULT_PATTERN_CONFIGS,
  PATTERN_META,
  isCanonicalPattern,
} from "../utils/patterns";

interface Props {
  blueprint: AgentArchitecture;
  onUpdateBlueprint: (updated: AgentArchitecture) => void;
}

export const PatternConfigPanel: React.FC<Props> = ({ blueprint, onUpdateBlueprint }) => {
  const pattern = blueprint.topology.pattern;
  const cfg: PatternConfig = {
    ...DEFAULT_PATTERN_CONFIGS[pattern],
    ...(blueprint.topology.pattern_config || {}),
  };
  const [newSchemaStage, setNewSchemaStage] = useState<string>("");
  const [newSchemaName, setNewSchemaName] = useState<string>("");

  const patchConfig = (patch: Partial<PatternConfig>) => {
    onUpdateBlueprint({
      ...blueprint,
      topology: {
        ...blueprint.topology,
        pattern_config: {
          ...cfg,
          ...patch,
        },
      },
    });
  };

  if (!isCanonicalPattern(pattern)) {
    return null;
  }

  const meta = PATTERN_META[pattern];

  return (
    <div className="p-3 rounded-xl bg-slate-950 border border-indigo-800/50 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-300">
          <Sliders className="w-3.5 h-3.5 text-indigo-400" />
          Pattern Capabilities
        </span>
        <span
          className={`text-[9px] font-semibold px-2 py-0.5 rounded-full border ${
            meta?.accentBadge || "bg-slate-800 text-slate-300 border-slate-700"
          }`}
        >
          {meta?.shortLabel || pattern}
        </span>
      </div>

      {pattern === "orchestrator-workers" && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
            <input
              type="checkbox"
              checked={cfg.parallel_dispatch ?? true}
              onChange={(e) => patchConfig({ parallel_dispatch: e.target.checked })}
            />
            <span>Parallel Dispatch (`parallel_dispatch`)</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Aggregation Strategy</label>
              <input
                value={cfg.aggregation_strategy || "synthesized_merge"}
                onChange={(e) => patchConfig({ aggregation_strategy: e.target.value })}
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Return Channel</label>
              <input
                value={cfg.return_channel || "task_ledger"}
                onChange={(e) => patchConfig({ return_channel: e.target.value })}
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
          </div>
        </div>
      )}

      {pattern === "gated-verification" && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="flex items-center justify-between text-[10px] text-slate-400 mb-0.5">
                <span>Score Threshold</span>
                <span className="font-mono text-emerald-300">
                  {(cfg.score_threshold ?? 0.7).toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={cfg.score_threshold ?? 0.7}
                onChange={(e) => patchConfig({ score_threshold: Number(e.target.value) })}
                className="w-full accent-emerald-500"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Max Iterations Cap</label>
              <input
                type="number"
                min="1"
                max="50"
                value={cfg.max_iterations ?? 5}
                onChange={(e) =>
                  patchConfig({ max_iterations: Math.max(1, Number(e.target.value) || 5) })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Escalation Target</label>
              <input
                value={cfg.escalation_target || "human_review"}
                onChange={(e) => patchConfig({ escalation_target: e.target.value })}
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">
                Deterministic Checks (comma-sep)
              </label>
              <input
                value={(cfg.deterministic_checks || []).join(", ")}
                onChange={(e) =>
                  patchConfig({
                    deterministic_checks: e.target.value
                      .split(",")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="lint, sast, unit_tests"
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200 pt-1">
            <input
              type="checkbox"
              checked={Boolean(cfg.run_deterministic_gate)}
              onChange={(e) => patchConfig({ run_deterministic_gate: e.target.checked })}
            />
            <span>Run Executable Deterministic Gate on Stop</span>
          </label>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              Verification Commands (one per line)
            </label>
            <textarea
              rows={2}
              value={(cfg.verification_commands || []).join("\n")}
              onChange={(e) =>
                patchConfig({
                  verification_commands: e.target.value
                    .split("\n")
                    .map((line) => line.trim())
                    .filter(Boolean),
                })
              }
              placeholder="pytest -q"
              className="w-full bg-slate-900 border border-slate-800 rounded p-1.5 font-mono text-[11px]"
            />
          </div>
        </div>
      )}

      {pattern === "planner-worker" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={cfg.context_bounded_trees ?? true}
                onChange={(e) => patchConfig({ context_bounded_trees: e.target.checked })}
              />
              Context-Bounded Trees
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={cfg.isolated_worker_context ?? true}
                onChange={(e) => patchConfig({ isolated_worker_context: e.target.checked })}
              />
              Isolated Worker Context
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Max Tree Depth</label>
              <input
                type="number"
                min="1"
                max="20"
                value={cfg.max_tree_depth ?? 3}
                onChange={(e) =>
                  patchConfig({ max_tree_depth: Math.max(1, Number(e.target.value) || 3) })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">
                Tree Node Types (comma-sep)
              </label>
              <input
                value={(cfg.tree_node_types || ["AND", "OR", "LEAF"]).join(", ")}
                onChange={(e) =>
                  patchConfig({
                    tree_node_types: e.target.value
                      .split(",")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
          </div>
        </div>
      )}

      {pattern === "artifact-only-pipeline" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={cfg.strict_schema_handoff ?? true}
                onChange={(e) => patchConfig({ strict_schema_handoff: e.target.checked })}
              />
              Strict Schema Handoff
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={cfg.no_shared_history ?? true}
                onChange={(e) => patchConfig({ no_shared_history: e.target.checked })}
              />
              No Shared Chat History
            </label>
          </div>
          <div className="space-y-1.5">
            <div className="text-[10px] text-slate-400 font-semibold">Stage Artifact Schemas</div>
            {Object.entries(cfg.artifact_schemas || {}).map(([stage, schemaName]) => (
              <div key={stage} className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-indigo-300 w-28 truncate">{stage}</span>
                <input
                  value={schemaName}
                  onChange={(e) =>
                    patchConfig({
                      artifact_schemas: {
                        ...(cfg.artifact_schemas || {}),
                        [stage]: e.target.value,
                      },
                    })
                  }
                  className="flex-1 bg-slate-900 border border-slate-800 rounded px-2 py-0.5 text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const nextMap = { ...(cfg.artifact_schemas || {}) };
                    delete nextMap[stage];
                    patchConfig({ artifact_schemas: nextMap });
                  }}
                  className="text-slate-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
            <div className="flex items-center gap-1.5 pt-1">
              <input
                value={newSchemaStage}
                onChange={(e) => setNewSchemaStage(e.target.value)}
                placeholder="stage_id"
                className="w-28 bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[10px]"
              />
              <input
                value={newSchemaName}
                onChange={(e) => setNewSchemaName(e.target.value)}
                placeholder="Schema Contract Name"
                className="flex-1 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[10px]"
              />
              <button
                type="button"
                onClick={() => {
                  const s = newSchemaStage.trim();
                  const v = newSchemaName.trim();
                  if (!s || !v) return;
                  patchConfig({
                    artifact_schemas: { ...(cfg.artifact_schemas || {}), [s]: v },
                  });
                  setNewSchemaStage("");
                  setNewSchemaName("");
                }}
                className="p-1 rounded bg-indigo-700 hover:bg-indigo-600 text-white cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      {pattern === "swarm-p2p" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={cfg.decentralized_entry ?? true}
                onChange={(e) => patchConfig({ decentralized_entry: e.target.checked })}
              />
              Decentralized Entry
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={cfg.blackboard_enabled ?? true}
                onChange={(e) => patchConfig({ blackboard_enabled: e.target.checked })}
              />
              Shared Blackboard
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={cfg.deadlock_guard ?? true}
                onChange={(e) => patchConfig({ deadlock_guard: e.target.checked })}
              />
              Deadlock Guard
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="block text-[10px] text-slate-400 mb-0.5">Blackboard Path</label>
              <input
                value={cfg.blackboard_path || ".harness-eval/blackboard.md"}
                onChange={(e) => patchConfig({ blackboard_path: e.target.value })}
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Max Handoffs</label>
              <input
                type="number"
                min="1"
                max="100"
                value={cfg.max_peer_handoffs ?? 8}
                onChange={(e) =>
                  patchConfig({ max_peer_handoffs: Math.max(1, Number(e.target.value) || 8) })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
          </div>
        </div>
      )}

      {pattern === "debate-consensus" && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Max Debate Rounds</label>
              <input
                type="number"
                min="1"
                max="20"
                value={cfg.max_debate_rounds ?? 3}
                onChange={(e) =>
                  patchConfig({ max_debate_rounds: Math.max(1, Number(e.target.value) || 3) })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Consensus Rule</label>
              <select
                value={cfg.consensus_rule || "judge_verdict"}
                onChange={(e) =>
                  patchConfig({
                    consensus_rule: e.target.value as PatternConfig["consensus_rule"],
                  })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              >
                <option value="judge_verdict">judge_verdict</option>
                <option value="majority">majority</option>
                <option value="unanimous">unanimous</option>
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
            <input
              type="checkbox"
              checked={cfg.require_adversarial_challenge ?? true}
              onChange={(e) => patchConfig({ require_adversarial_challenge: e.target.checked })}
            />
            Require Adversarial Challenge Before Judge
          </label>
        </div>
      )}

      {pattern === "neuro-symbolic" && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Max Repair Cycles</label>
              <input
                type="number"
                min="1"
                max="50"
                value={cfg.max_repair_cycles ?? 5}
                onChange={(e) =>
                  patchConfig({ max_repair_cycles: Math.max(1, Number(e.target.value) || 5) })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">
                Signal Types (comma-sep)
              </label>
              <input
                value={(cfg.signal_types || ["exit_code", "stderr", "ast_diff", "sast_report"]).join(", ")}
                onChange={(e) =>
                  patchConfig({
                    signal_types: e.target.value
                      .split(",")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
                className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
            <input
              type="checkbox"
              checked={cfg.run_deterministic_gate ?? true}
              onChange={(e) => patchConfig({ run_deterministic_gate: e.target.checked })}
            />
            Run Executable Deterministic Harness on Stop
          </label>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              Verification Commands (one per line)
            </label>
            <textarea
              rows={2}
              value={(cfg.verification_commands || []).join("\n")}
              onChange={(e) =>
                patchConfig({
                  verification_commands: e.target.value
                    .split("\n")
                    .map((line) => line.trim())
                    .filter(Boolean),
                })
              }
              placeholder="pytest -q"
              className="w-full bg-slate-900 border border-slate-800 rounded p-1.5 font-mono text-[11px]"
            />
          </div>
        </div>
      )}
    </div>
  );
};
