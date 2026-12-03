import type {
  AgentArchitecture,
  EdgeType,
  PatternConfig,
  TopologyEdge,
  TopologyPattern,
} from "../types";

export const CANONICAL_PATTERNS: TopologyPattern[] = [
  "orchestrator-workers",
  "gated-verification",
  "planner-worker",
  "artifact-only-pipeline",
  "swarm-p2p",
  "debate-consensus",
  "neuro-symbolic",
];

export const LEGACY_PATTERNS: TopologyPattern[] = [
  "solo",
  "sequential-pipeline",
  "generator-verifier-loop",
  "parallel-swarm",
  "router-dispatcher",
  "hierarchical-custom",
];

export function isCanonicalPattern(pattern: string): boolean {
  return CANONICAL_PATTERNS.includes(pattern as TopologyPattern);
}

export const PATTERN_META: Record<
  TopologyPattern,
  {
    label: string;
    shortLabel: string;
    accentBadge: string;
    accentBorder: string;
  }
> = {
  "orchestrator-workers": {
    label: "Orchestrator–Workers (Hierarchical)",
    shortLabel: "Orchestrator–Workers",
    accentBadge: "bg-indigo-950/90 text-indigo-200 border-indigo-500/60",
    accentBorder: "border-indigo-500/70",
  },
  "gated-verification": {
    label: "Gated / Continuous Verification",
    shortLabel: "Gated Verification",
    accentBadge: "bg-emerald-950/90 text-emerald-200 border-emerald-500/60",
    accentBorder: "border-emerald-500/70",
  },
  "planner-worker": {
    label: "Planner–Worker (Context-Bounded)",
    shortLabel: "Planner–Worker",
    accentBadge: "bg-cyan-950/90 text-cyan-200 border-cyan-500/60",
    accentBorder: "border-cyan-500/70",
  },
  "artifact-only-pipeline": {
    label: "Artifact-Only Staged Pipeline",
    shortLabel: "Artifact Pipeline",
    accentBadge: "bg-violet-950/90 text-violet-200 border-violet-500/60",
    accentBorder: "border-violet-500/70",
  },
  "swarm-p2p": {
    label: "Swarm / Decentralized (Peer-to-Peer)",
    shortLabel: "Swarm P2P",
    accentBadge: "bg-fuchsia-950/90 text-fuchsia-200 border-fuchsia-500/60",
    accentBorder: "border-fuchsia-500/70",
  },
  "debate-consensus": {
    label: "Debate / Multi-Agent Consensus",
    shortLabel: "Debate Consensus",
    accentBadge: "bg-amber-950/90 text-amber-200 border-amber-500/60",
    accentBorder: "border-amber-500/70",
  },
  "neuro-symbolic": {
    label: "Hybrid Neuro-Symbolic (LLM + Harness)",
    shortLabel: "Neuro-Symbolic",
    accentBadge: "bg-teal-950/90 text-teal-200 border-teal-500/60",
    accentBorder: "border-teal-500/70",
  },
  solo: {
    label: "solo (Single Agent)",
    shortLabel: "Solo",
    accentBadge: "bg-slate-800 text-slate-300 border-slate-700",
    accentBorder: "border-slate-700",
  },
  "sequential-pipeline": {
    label: "sequential-pipeline",
    shortLabel: "Sequential",
    accentBadge: "bg-sky-950/90 text-sky-200 border-sky-700/60",
    accentBorder: "border-sky-700/60",
  },
  "generator-verifier-loop": {
    label: "generator-verifier-loop (Actor-Critic)",
    shortLabel: "Actor-Critic",
    accentBadge: "bg-cyan-950/90 text-cyan-200 border-cyan-700/60",
    accentBorder: "border-cyan-700/60",
  },
  "parallel-swarm": {
    label: "parallel-swarm",
    shortLabel: "Parallel Swarm",
    accentBadge: "bg-indigo-950/90 text-indigo-200 border-indigo-700/60",
    accentBorder: "border-indigo-700/60",
  },
  "router-dispatcher": {
    label: "router-dispatcher",
    shortLabel: "Router",
    accentBadge: "bg-purple-950/90 text-purple-200 border-purple-700/60",
    accentBorder: "border-purple-700/60",
  },
  "hierarchical-custom": {
    label: "hierarchical-custom",
    shortLabel: "Hierarchical",
    accentBadge: "bg-slate-800 text-slate-200 border-slate-600",
    accentBorder: "border-slate-600",
  },
};

export const DEFAULT_PATTERN_CONFIGS: Record<TopologyPattern, PatternConfig> = {
  "orchestrator-workers": {
    parallel_dispatch: true,
    aggregation_strategy: "synthesized_merge",
    return_channel: "task_ledger",
  },
  "gated-verification": {
    score_threshold: 0.7,
    max_iterations: 5,
    escalation_target: "human_review",
    deterministic_checks: ["lint", "sast", "unit_tests"],
    verification_commands: [],
    run_deterministic_gate: false,
  },
  "planner-worker": {
    context_bounded_trees: true,
    tree_node_types: ["AND", "OR", "LEAF"],
    max_tree_depth: 3,
    isolated_worker_context: true,
  },
  "artifact-only-pipeline": {
    strict_schema_handoff: true,
    no_shared_history: true,
    artifact_schemas: {
      planner: "WHAT/WHY/HOW Functional Plan Schema",
      security_advisor: "Actionable Security Guidelines",
      code_generator: "Candidate Code Diff",
      reviewer: "Structured Audit Report",
    },
  },
  "swarm-p2p": {
    decentralized_entry: true,
    blackboard_enabled: true,
    blackboard_path: ".harness-eval/blackboard.md",
    max_peer_handoffs: 8,
    deadlock_guard: true,
  },
  "debate-consensus": {
    max_debate_rounds: 3,
    consensus_rule: "judge_verdict",
    require_adversarial_challenge: true,
  },
  "neuro-symbolic": {
    max_repair_cycles: 5,
    signal_types: ["exit_code", "stderr", "ast_diff", "sast_report"],
    verification_commands: ["pytest -q"],
    run_deterministic_gate: true,
  },
  solo: {},
  "sequential-pipeline": {},
  "generator-verifier-loop": {},
  "parallel-swarm": {},
  "router-dispatcher": {},
  "hierarchical-custom": {},
};

export function formatPatternCapabilitySummary(
  pattern: TopologyPattern,
  config?: PatternConfig | null
): string {
  const cfg = { ...DEFAULT_PATTERN_CONFIGS[pattern], ...(config || {}) };
  switch (pattern) {
    case "orchestrator-workers":
      return `${cfg.parallel_dispatch !== false ? "Parallel Fan-Out" : "Sequential"} · ${cfg.return_channel || "task_ledger"}`;
    case "gated-verification":
      return `Score ≥ ${(cfg.score_threshold ?? 0.7).toFixed(2)} · Max ${cfg.max_iterations ?? 5} loops${
        cfg.run_deterministic_gate ? " · Cmd Gate" : ""
      }`;
    case "planner-worker":
      return `${(cfg.tree_node_types || ["AND", "OR", "LEAF"]).join("/")} · Depth ≤ ${cfg.max_tree_depth ?? 3}${
        cfg.isolated_worker_context !== false ? " · Isolated" : ""
      }`;
    case "artifact-only-pipeline":
      return `${cfg.strict_schema_handoff !== false ? "Strict Schema" : "Flexible"} · ${
        cfg.no_shared_history !== false ? "No Shared History" : "Shared History"
      }`;
    case "swarm-p2p":
      return `${cfg.blackboard_enabled !== false ? "Blackboard ON" : "Direct Only"} · Max ${
        cfg.max_peer_handoffs ?? 8
      } handoffs`;
    case "debate-consensus":
      return `Max ${cfg.max_debate_rounds ?? 3} rounds · Rule: ${cfg.consensus_rule || "judge_verdict"}`;
    case "neuro-symbolic":
      return `Max ${cfg.max_repair_cycles ?? 5} repairs · ${
        cfg.run_deterministic_gate !== false ? "Executable Gate" : "Signal Only"
      }`;
    default:
      return "Classic Multi-Agent Topology";
  }
}

export function deriveNodePatternBadge(
  blueprint: AgentArchitecture,
  nodeKind: "orchestrator" | "subagent" | "skill" | "hook" | "mcp",
  agentId: string
): string | null {
  if (nodeKind !== "orchestrator" && nodeKind !== "subagent") return null;
  const pattern = blueprint.topology.pattern;
  const lower = agentId.toLowerCase();

  switch (pattern) {
    case "gated-verification":
      if (lower.includes("gate") && nodeKind === "subagent") return "Decision Gate";
      if (lower.includes("deploy")) return "Release Phase";
      return null;
    case "debate-consensus":
      if (lower.includes("judge")) return "Consensus Judge";
      if (lower.includes("critic") || lower.includes("blue")) return "Adversarial Critic";
      if (lower.includes("proposer") || lower.includes("red")) return "Proposer";
      return null;
    case "neuro-symbolic":
      if (lower.includes("harness") || lower.includes("compiler")) return "Deterministic Harness";
      if (lower.includes("reasoner") || lower.includes("llm")) return "LLM Brain";
      return null;
    case "artifact-only-pipeline":
      if (nodeKind === "subagent") return "Artifact Stage";
      return null;
    case "swarm-p2p":
      return "Peer Agent";
    case "planner-worker":
      if (lower.includes("worker")) return "Bounded Tree";
      if (lower.includes("synth")) return "Tree Synthesizer";
      return null;
    case "orchestrator-workers":
      if (nodeKind === "subagent") return "Worker";
      return null;
    default:
      return null;
  }
}

export interface EdgeVisualConfig {
  stroke: string;
  strokeDasharray?: string;
  labelColor: string;
  badgeText?: string;
  bidirectional?: boolean;
  animated: boolean;
  defaultCurveOffset: number;
}

export const EDGE_TYPE_LABELS: Record<EdgeType, string> = {
  handoff: "Handoff",
  return: "Return",
  loopback: "Loopback",
  peer: "Peer P2P",
  gate_pass: "Gate Pass",
  gate_escalate: "Gate Escalate",
  artifact: "Artifact Schema",
  tool_signal: "Tool Signal",
};

export function getEdgeVisualConfig(
  edge: Pick<TopologyEdge, "edge_type" | "required" | "max_loops">,
  isSkillEdge = false,
  isHookEdge = false,
  isMcpEdge = false
): EdgeVisualConfig {
  if (isSkillEdge) {
    return {
      stroke: "#10b981",
      strokeDasharray: "6 4",
      labelColor: "#a7f3d0",
      animated: false,
      defaultCurveOffset: 0,
    };
  }
  if (isHookEdge) {
    return {
      stroke: "#f59e0b",
      strokeDasharray: "4 4",
      labelColor: "#fcd34d",
      animated: false,
      defaultCurveOffset: 0,
    };
  }
  if (isMcpEdge) {
    return {
      stroke: "#a855f7",
      strokeDasharray: "5 4",
      labelColor: "#d8b4fe",
      animated: false,
      defaultCurveOffset: 0,
    };
  }

  const effectiveType: EdgeType =
    edge.edge_type || (edge.max_loops > 1 && !edge.required ? "loopback" : "handoff");

  switch (effectiveType) {
    case "return":
      return {
        stroke: "#14b8a6",
        strokeDasharray: "5 4",
        labelColor: "#99f6e4",
        badgeText: "RETURN",
        animated: true,
        defaultCurveOffset: 42,
      };
    case "loopback":
      return {
        stroke: "#f59e0b",
        strokeDasharray: "6 4",
        labelColor: "#fde68a",
        badgeText: "REMEDIATE",
        animated: true,
        defaultCurveOffset: 54,
      };
    case "peer":
      return {
        stroke: "#c084fc",
        labelColor: "#e9d5ff",
        badgeText: "P2P",
        bidirectional: true,
        animated: true,
        defaultCurveOffset: 34,
      };
    case "gate_pass":
      return {
        stroke: "#10b981",
        labelColor: "#a7f3d0",
        badgeText: "PASS",
        animated: true,
        defaultCurveOffset: 0,
      };
    case "gate_escalate":
      return {
        stroke: "#f43f5e",
        strokeDasharray: "5 4",
        labelColor: "#fecdd3",
        badgeText: "ESCALATE",
        animated: true,
        defaultCurveOffset: 56,
      };
    case "artifact":
      return {
        stroke: "#818cf8",
        labelColor: "#c7d2fe",
        badgeText: "SCHEMA",
        animated: true,
        defaultCurveOffset: 0,
      };
    case "tool_signal":
      return {
        stroke: "#22d3ee",
        strokeDasharray: "5 3",
        labelColor: "#a5f3fc",
        badgeText: "SIGNAL",
        animated: true,
        defaultCurveOffset: 54,
      };
    default:
      return {
        stroke: edge.required ? "#38bdf8" : "#94a3b8",
        labelColor: "#e2e8f0",
        animated: true,
        defaultCurveOffset: 0,
      };
  }
}
