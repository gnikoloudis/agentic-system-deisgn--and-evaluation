import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FilePlus2,
  GitBranch,
  Layers,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  AgentArchitecture,
  HarnessType,
  PatternConfig,
  PatternDefinition,
  TopologyPattern,
} from "../types";
import { DEFAULT_PATTERN_CONFIGS, PATTERN_META } from "../utils/patterns";

interface Props {
  isOpen: boolean;
  initialPatternId?: TopologyPattern;
  existingBlueprintIds: string[];
  currentBlueprint: AgentArchitecture | null;
  targetHarness: HarnessType;
  onClose: () => void;
  onCreatedBlueprint: (res: {
    blueprint: AgentArchitecture;
    raw_yaml: string;
    file_path: string;
  }) => void;
  onCloneCurrentBlueprint: () => void;
}

const FALLBACK_CANONICAL_PATTERNS: PatternDefinition[] = [
  {
    id: "orchestrator-workers",
    name: "Orchestrator–Workers (Hierarchical)",
    category: "canonical",
    tagline: "Centralised top-down dispatch and task-ledger aggregation across parallel workers.",
    summary:
      "Lead Orchestrator partitions tasks to parallel workers and synthesizes results via a shared task ledger.",
    control_topology: "Centralised Top-Down",
    communication_mechanism: "Vertical dispatch & aggregation (task ledger / MCP / A2A)",
    core_strength: "Central state and deterministic milestone tracking",
    key_tradeoff: "Orchestrator represents a single point of failure and bottleneck",
    mermaid_diagram: "",
    capability_pills: ["Parallel Fan-Out", "Task Ledger", "Synthesized Merge"],
    default_pattern_config: DEFAULT_PATTERN_CONFIGS["orchestrator-workers"],
  },
  {
    id: "gated-verification",
    name: "Gated / Continuous Verification",
    category: "canonical",
    tagline: "Conditional validation loop with objective threshold gating and hard iteration cap.",
    summary:
      "Generator submits draft artifacts to a Decision Gate; passing artifacts deploy while failures loop up to max iterations or escalate.",
    control_topology: "Conditional Loop",
    communication_mechanism: "Objective scoring formulas (rule + LLM + trend)",
    core_strength: "Halts code degradation and blocks regressions",
    key_tradeoff: "Latency overhead; requires careful metric calibration",
    mermaid_diagram: "",
    capability_pills: ["Score >= 0.70 Gate", "Max 5 Loops", "Human Escalation"],
    default_pattern_config: DEFAULT_PATTERN_CONFIGS["gated-verification"],
  },
  {
    id: "planner-worker",
    name: "Planner–Worker (Context-Bounded)",
    category: "canonical",
    tagline: "Two-phase hierarchical decomposition into isolated AND/OR/LEAF search subtrees.",
    summary:
      "Read-only Planner partitions root goals to isolated workers expanding bounded AND/OR/LEAF subtrees before final synthesis.",
    control_topology: "Two-phase Hierarchy",
    communication_mechanism: "Partitioned root objectives to parallel isolated workers",
    core_strength: "Deep search without context saturation",
    key_tradeoff: "Additional coordination cost for simple tasks",
    mermaid_diagram: "",
    capability_pills: ["AND / OR / LEAF Trees", "Context Isolation", "Depth Cap"],
    default_pattern_config: DEFAULT_PATTERN_CONFIGS["planner-worker"],
  },
  {
    id: "artifact-only-pipeline",
    name: "Artifact-Only Staged Pipeline",
    category: "canonical",
    tagline: "Role-bounded sequential stages exchanging strict compact schemas with zero shared chat history.",
    summary:
      "Stages exchange only compact structured schemas (WHAT/WHY/HOW, Guidelines, Code Diff, Audit Report) without shared dialogue history.",
    control_topology: "Staged Sequential",
    communication_mechanism: "Structured schemas (WHAT/WHY/HOW) — no shared chat history",
    core_strength: "~84% token savings; preserves role boundaries",
    key_tradeoff: "Inflexible schemas; less room for open-ended conversation",
    mermaid_diagram: "",
    capability_pills: ["Strict Schemas", "No Shared History", "~84% Token Savings"],
    default_pattern_config: DEFAULT_PATTERN_CONFIGS["artifact-only-pipeline"],
  },
  {
    id: "swarm-p2p",
    name: "Swarm / Decentralized (Peer-to-Peer)",
    category: "canonical",
    tagline: "Decentralized peer handoffs and shared pub/sub blackboard without a master bottleneck.",
    summary:
      "Autonomous peers coordinate via direct control handoffs and a shared blackboard with a runtime deadlock cap.",
    control_topology: "Decentralised",
    communication_mechanism: "Direct control handoffs & pub/sub blackboard",
    core_strength: "Adapts dynamically to open-ended, fluid tasks",
    key_tradeoff: "Susceptible to runaway loops, deadlocks, and drifting",
    mermaid_diagram: "",
    capability_pills: ["Decentralized P2P", "Shared Blackboard", "Deadlock Guard"],
    default_pattern_config: DEFAULT_PATTERN_CONFIGS["swarm-p2p"],
  },
  {
    id: "debate-consensus",
    name: "Debate / Multi-Agent Consensus",
    category: "canonical",
    tagline: "Adversarial proposer/critic deliberation adjudicated by a Consensus Judge.",
    summary:
      "Red Team Proposer and Blue Team Critic challenge hypotheses across bounded rounds before Consensus Judge emits a verdict.",
    control_topology: "Competitive / Deliberative",
    communication_mechanism: "Multi-turn debate rounds and consensus scoring",
    core_strength: "Drastically filters false alarms and hallucinations",
    key_tradeoff: "Multiplies inference cost and execution latency per task",
    mermaid_diagram: "",
    capability_pills: ["Adversarial Challenge", "Consensus Judge", "Max 3 Rounds"],
    default_pattern_config: DEFAULT_PATTERN_CONFIGS["debate-consensus"],
  },
  {
    id: "neuro-symbolic",
    name: "Hybrid Neuro-Symbolic (LLM + Harness)",
    category: "canonical",
    tagline: "Tightly coupled LLM synthesis and deterministic compiler/test/SAST repair loop.",
    summary:
      "LLM Brain synthesizes code/policies and iterates on exact exit codes, stderr, and AST diff signals from a Deterministic Harness.",
    control_topology: "Tool-Execution Loop",
    communication_mechanism: "Standard I/O, exit codes, AST diffs, and stack traces",
    core_strength: "Guarantees syntax validity and grounded correctness",
    key_tradeoff: "Completely dependent on external tool harnesses and compilers",
    mermaid_diagram: "",
    capability_pills: ["Deterministic Gate", "Exit/Stderr Signals", "Repair Cycles"],
    default_pattern_config: DEFAULT_PATTERN_CONFIGS["neuro-symbolic"],
  },
];

const slugify = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "custom-architecture";

function PatternSvgPreview({ patternId }: { patternId: TopologyPattern }) {
  return (
    <svg
      viewBox="0 0 560 176"
      className="w-full h-44 rounded-xl bg-slate-950/90 border border-slate-800/90 p-2"
      role="img"
      aria-label={`${patternId} architecture diagram`}
    >
      <defs>
        <marker id="svg-arrow-sky" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 8 3.5, 0 7" fill="#38bdf8" />
        </marker>
        <marker id="svg-arrow-teal" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 8 3.5, 0 7" fill="#14b8a6" />
        </marker>
        <marker id="svg-arrow-emerald" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 8 3.5, 0 7" fill="#10b981" />
        </marker>
        <marker id="svg-arrow-amber" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 8 3.5, 0 7" fill="#f59e0b" />
        </marker>
        <marker id="svg-arrow-rose" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 8 3.5, 0 7" fill="#f43f5e" />
        </marker>
        <marker id="svg-arrow-purple" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 8 3.5, 0 7" fill="#c084fc" />
        </marker>
        <marker id="svg-arrow-cyan" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 8 3.5, 0 7" fill="#22d3ee" />
        </marker>
      </defs>

      {patternId === "orchestrator-workers" && (
        <>
          <rect x="200" y="14" width="160" height="36" rx="8" fill="#1e1b4b" stroke="#6366f1" strokeWidth="1.8" />
          <text x="280" y="36" textAnchor="middle" fill="#e0e7ff" fontSize="12" fontWeight="700">
            Lead Orchestrator
          </text>
          {[
            { x: 35, label: "Worker A", sub: "Sub-task 1" },
            { x: 205, label: "Worker B", sub: "Sub-task 2" },
            { x: 375, label: "Worker C", sub: "Sub-task 3" },
          ].map((w) => (
            <g key={w.label}>
              <line x1="280" y1="50" x2={w.x + 65} y2="112" stroke="#38bdf8" strokeWidth="1.8" markerEnd="url(#svg-arrow-sky)" />
              <path
                d={`M ${w.x + 92} 112 Q ${w.x + 112} 80 ${305} 50`}
                fill="none"
                stroke="#14b8a6"
                strokeWidth="1.4"
                strokeDasharray="4 3"
                markerEnd="url(#svg-arrow-teal)"
              />
              <rect x={w.x} y="116" width="150" height="42" rx="8" fill="#083344" stroke="#06b6d4" strokeWidth="1.6" />
              <text x={w.x + 75} y="135" textAnchor="middle" fill="#ecfeff" fontSize="11.5" fontWeight="700">
                {w.label}
              </text>
              <text x={w.x + 75} y="150" textAnchor="middle" fill="#94a3b8" fontSize="9.5">
                {w.sub} → Ledger
              </text>
            </g>
          ))}
        </>
      )}

      {patternId === "gated-verification" && (
        <>
          <rect x="20" y="54" width="112" height="42" rx="8" fill="#083344" stroke="#06b6d4" strokeWidth="1.6" />
          <text x="76" y="79" textAnchor="middle" fill="#ecfeff" fontSize="11.5" fontWeight="700">
            Generator
          </text>
          <line x1="132" y1="75" x2="188" y2="75" stroke="#818cf8" strokeWidth="1.8" markerEnd="url(#svg-arrow-sky)" />
          <text x="160" y="66" textAnchor="middle" fill="#a5b4fc" fontSize="9">
            Draft
          </text>
          <polygon points="275,34 358,75 275,116 192,75" fill="#064e3b" stroke="#10b981" strokeWidth="1.8" />
          <text x="275" y="72" textAnchor="middle" fill="#ecfdf5" fontSize="11" fontWeight="700">
            Decision Gate
          </text>
          <text x="275" y="86" textAnchor="middle" fill="#6ee7b7" fontSize="9.5">
            Score ≥ 0.70?
          </text>
          <line x1="358" y1="75" x2="424" y2="75" stroke="#10b981" strokeWidth="2" markerEnd="url(#svg-arrow-emerald)" />
          <text x="391" y="66" textAnchor="middle" fill="#6ee7b7" fontSize="9.5" fontWeight="700">
            Pass
          </text>
          <rect x="428" y="54" width="112" height="42" rx="8" fill="#064e3b" stroke="#10b981" strokeWidth="1.6" />
          <text x="484" y="79" textAnchor="middle" fill="#ecfdf5" fontSize="11" fontWeight="700">
            Deploy Phase
          </text>
          <path d="M 275 34 Q 175 6 76 50" fill="none" stroke="#f59e0b" strokeWidth="1.8" strokeDasharray="5 3" markerEnd="url(#svg-arrow-amber)" />
          <text x="175" y="18" textAnchor="middle" fill="#fcd34d" fontSize="9.5">
            Remediate (Iter ≤ 5)
          </text>
          <line x1="275" y1="116" x2="275" y2="140" stroke="#f43f5e" strokeWidth="1.6" strokeDasharray="4 3" markerEnd="url(#svg-arrow-rose)" />
          <rect x="205" y="142" width="140" height="24" rx="6" fill="#4c0519" stroke="#f43f5e" strokeWidth="1.3" />
          <text x="275" y="158" textAnchor="middle" fill="#ffe4e6" fontSize="10" fontWeight="700">
            Escalate: Human Review
          </text>
        </>
      )}

      {patternId === "planner-worker" && (
        <>
          <rect x="195" y="10" width="170" height="34" rx="8" fill="#1e1b4b" stroke="#6366f1" strokeWidth="1.8" />
          <text x="280" y="31" textAnchor="middle" fill="#e0e7ff" fontSize="11.5" fontWeight="700">
            Planner Agent (Read-Only)
          </text>
          <line x1="240" y1="44" x2="145" y2="74" stroke="#38bdf8" strokeWidth="1.8" markerEnd="url(#svg-arrow-sky)" />
          <line x1="320" y1="44" x2="415" y2="74" stroke="#38bdf8" strokeWidth="1.8" markerEnd="url(#svg-arrow-sky)" />
          <rect x="45" y="76" width="190" height="36" rx="8" fill="#083344" stroke="#06b6d4" strokeWidth="1.6" />
          <text x="140" y="93" textAnchor="middle" fill="#ecfeff" fontSize="11" fontWeight="700">
            Worker A (Isolated)
          </text>
          <text x="140" y="105" textAnchor="middle" fill="#94a3b8" fontSize="9">
            Tree 1: AND / OR / LEAF
          </text>
          <rect x="325" y="76" width="190" height="36" rx="8" fill="#083344" stroke="#06b6d4" strokeWidth="1.6" />
          <text x="420" y="93" textAnchor="middle" fill="#ecfeff" fontSize="11" fontWeight="700">
            Worker B (Isolated)
          </text>
          <text x="420" y="105" textAnchor="middle" fill="#94a3b8" fontSize="9">
            Tree 2: AND / OR / LEAF
          </text>
          <line x1="145" y1="112" x2="235" y2="134" stroke="#14b8a6" strokeWidth="1.6" strokeDasharray="4 3" markerEnd="url(#svg-arrow-teal)" />
          <line x1="415" y1="112" x2="325" y2="134" stroke="#14b8a6" strokeWidth="1.6" strokeDasharray="4 3" markerEnd="url(#svg-arrow-teal)" />
          <rect x="195" y="136" width="170" height="30" rx="8" fill="#042f2e" stroke="#14b8a6" strokeWidth="1.5" />
          <text x="280" y="155" textAnchor="middle" fill="#ccfbf1" fontSize="11" fontWeight="700">
            Tree Synthesizer
          </text>
        </>
      )}

      {patternId === "artifact-only-pipeline" && (
        <>
          {[
            { x: 14, name: "Planner", schema: "Plan Schema" },
            { x: 152, name: "Sec Advisor", schema: "Guidelines" },
            { x: 290, name: "Code Gen", schema: "Code Diff" },
            { x: 428, name: "Reviewer", schema: "Audit Report" },
          ].map((st, idx) => (
            <g key={st.name}>
              <rect x={st.x} y="62" width="112" height="44" rx="8" fill="#1e1b4b" stroke="#818cf8" strokeWidth="1.6" />
              <text x={st.x + 56} y="82" textAnchor="middle" fill="#e0e7ff" fontSize="11.5" fontWeight="700">
                {st.name}
              </text>
              <text x={st.x + 56} y="97" textAnchor="middle" fill="#a5b4fc" fontSize="9">
                {st.schema}
              </text>
              {idx < 3 && (
                <line
                  x1={st.x + 112}
                  y1="84"
                  x2={st.x + 136}
                  y2="84"
                  stroke="#818cf8"
                  strokeWidth="2"
                  markerEnd="url(#svg-arrow-sky)"
                />
              )}
            </g>
          ))}
          <text x="280" y="28" textAnchor="middle" fill="#a5b4fc" fontSize="10.5" fontWeight="600">
            Strict Compact Schema Handoffs — Zero Shared Chat History (~84% Token Savings)
          </text>
        </>
      )}

      {patternId === "swarm-p2p" && (
        <>
          <rect x="210" y="14" width="140" height="36" rx="8" fill="#3b0764" stroke="#c084fc" strokeWidth="1.8" />
          <text x="280" y="36" textAnchor="middle" fill="#f3e8ff" fontSize="11.5" fontWeight="700">
            Peer Agent 1 (Entry)
          </text>
          <rect x="55" y="114" width="140" height="38" rx="8" fill="#3b0764" stroke="#c084fc" strokeWidth="1.6" />
          <text x="125" y="137" textAnchor="middle" fill="#f3e8ff" fontSize="11.5" fontWeight="700">
            Peer Agent 2
          </text>
          <rect x="365" y="114" width="140" height="38" rx="8" fill="#3b0764" stroke="#c084fc" strokeWidth="1.6" />
          <text x="435" y="137" textAnchor="middle" fill="#f3e8ff" fontSize="11.5" fontWeight="700">
            Peer Agent 3
          </text>
          <line x1="230" y1="50" x2="145" y2="110" stroke="#c084fc" strokeWidth="1.8" markerEnd="url(#svg-arrow-purple)" />
          <line x1="160" y1="112" x2="245" y2="52" stroke="#c084fc" strokeWidth="1.4" strokeDasharray="4 3" markerEnd="url(#svg-arrow-purple)" />
          <line x1="195" y1="133" x2="360" y2="133" stroke="#c084fc" strokeWidth="1.8" markerEnd="url(#svg-arrow-purple)" />
          <line x1="415" y1="112" x2="325" y2="52" stroke="#c084fc" strokeWidth="1.8" markerEnd="url(#svg-arrow-purple)" />
          <rect x="218" y="82" width="124" height="24" rx="12" fill="#0f172a" stroke="#a855f7" strokeWidth="1.2" />
          <text x="280" y="98" textAnchor="middle" fill="#e9d5ff" fontSize="9.5" fontWeight="600">
            Shared Blackboard
          </text>
        </>
      )}

      {patternId === "debate-consensus" && (
        <>
          <rect x="35" y="20" width="145" height="38" rx="8" fill="#451a03" stroke="#f59e0b" strokeWidth="1.6" />
          <text x="107" y="43" textAnchor="middle" fill="#fef3c7" fontSize="11" fontWeight="700">
            Generator / Red Team
          </text>
          <rect x="35" y="114" width="145" height="38" rx="8" fill="#083344" stroke="#06b6d4" strokeWidth="1.6" />
          <text x="107" y="137" textAnchor="middle" fill="#ecfeff" fontSize="11" fontWeight="700">
            Critic / Blue Team
          </text>
          <circle cx="275" cy="86" r="32" fill="#1e293b" stroke="#fbbf24" strokeWidth="1.8" />
          <text x="275" y="83" textAnchor="middle" fill="#fef3c7" fontSize="10.5" fontWeight="700">
            Debate
          </text>
          <text x="275" y="96" textAnchor="middle" fill="#fde68a" fontSize="9.5">
            Arena
          </text>
          <line x1="180" y1="42" x2="244" y2="74" stroke="#f59e0b" strokeWidth="1.7" markerEnd="url(#svg-arrow-amber)" />
          <line x1="180" y1="130" x2="244" y2="98" stroke="#22d3ee" strokeWidth="1.7" markerEnd="url(#svg-arrow-cyan)" />
          <line x1="307" y1="86" x2="368" y2="86" stroke="#38bdf8" strokeWidth="1.8" markerEnd="url(#svg-arrow-sky)" />
          <polygon points="445,48 518,86 445,124 372,86" fill="#1e1b4b" stroke="#818cf8" strokeWidth="1.8" />
          <text x="445" y="83" textAnchor="middle" fill="#e0e7ff" fontSize="10.5" fontWeight="700">
            Consensus
          </text>
          <text x="445" y="96" textAnchor="middle" fill="#a5b4fc" fontSize="10">
            Judge
          </text>
          <path d="M 445 124 Q 360 162 282 118" fill="none" stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#svg-arrow-amber)" />
          <text x="365" y="158" textAnchor="middle" fill="#fcd34d" fontSize="9">
            Unresolved → Next Round
          </text>
        </>
      )}

      {patternId === "neuro-symbolic" && (
        <>
          <rect x="28" y="54" width="150" height="50" rx="8" fill="#1e1b4b" stroke="#6366f1" strokeWidth="1.8" />
          <text x="103" y="76" textAnchor="middle" fill="#e0e7ff" fontSize="11.5" fontWeight="700">
            LLM Brain
          </text>
          <text x="103" y="92" textAnchor="middle" fill="#a5b4fc" fontSize="9.5">
            Planner &amp; Reasoner
          </text>
          <rect x="240" y="54" width="166" height="50" rx="8" fill="#042f2e" stroke="#14b8a6" strokeWidth="1.8" />
          <text x="323" y="76" textAnchor="middle" fill="#ccfbf1" fontSize="11.5" fontWeight="700">
            Deterministic Harness
          </text>
          <text x="323" y="92" textAnchor="middle" fill="#5eead4" fontSize="9.5">
            Compiler / Pytest / SAST
          </text>
          <path d="M 178 65 Q 209 42 236 65" fill="none" stroke="#38bdf8" strokeWidth="1.8" markerEnd="url(#svg-arrow-sky)" />
          <text x="208" y="42" textAnchor="middle" fill="#7dd3fc" fontSize="9">
            Synthesize
          </text>
          <path d="M 240 96 Q 209 124 182 96" fill="none" stroke="#22d3ee" strokeWidth="1.8" strokeDasharray="5 3" markerEnd="url(#svg-arrow-cyan)" />
          <text x="208" y="132" textAnchor="middle" fill="#67e8f9" fontSize="9">
            exit_code / stderr / AST
          </text>
          <line x1="406" y1="79" x2="452" y2="79" stroke="#10b981" strokeWidth="2" markerEnd="url(#svg-arrow-emerald)" />
          <rect x="456" y="58" width="90" height="42" rx="20" fill="#064e3b" stroke="#10b981" strokeWidth="1.6" />
          <text x="501" y="78" textAnchor="middle" fill="#ecfdf5" fontSize="10" fontWeight="700">
            Verified
          </text>
          <text x="501" y="91" textAnchor="middle" fill="#6ee7b7" fontSize="9.5">
            Artifact
          </text>
        </>
      )}
    </svg>
  );
}

export const ArchitecturePatternModal: React.FC<Props> = ({
  isOpen,
  initialPatternId,
  existingBlueprintIds,
  currentBlueprint,
  targetHarness,
  onClose,
  onCreatedBlueprint,
  onCloneCurrentBlueprint,
}) => {
  const [patterns, setPatterns] = useState<PatternDefinition[]>(FALLBACK_CANONICAL_PATTERNS);
  const [selectedPatternId, setSelectedPatternId] = useState<TopologyPattern>("orchestrator-workers");
  const [bpName, setBpName] = useState<string>("");
  const [bpId, setBpId] = useState<string>("");
  const [idTouched, setIdTouched] = useState<boolean>(false);
  const [cfgOverrides, setCfgOverrides] = useState<PatternConfig>({});
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPatternId(initialPatternId ?? "orchestrator-workers");
  }, [isOpen, initialPatternId]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    api
      .listPatterns(false)
      .then((res) => {
        if (res.patterns && res.patterns.length > 0) {
          setPatterns(res.patterns);
        }
      })
      .catch(() => {
        setPatterns(FALLBACK_CANONICAL_PATTERNS);
      });
  }, [isOpen]);

  const activePattern = useMemo(
    () => patterns.find((p) => p.id === selectedPatternId) || patterns[0],
    [patterns, selectedPatternId]
  );

  const uniqueDefaultId = (baseSlug: string): string => {
    const taken = new Set(existingBlueprintIds);
    if (!taken.has(baseSlug)) return baseSlug;
    let i = 2;
    while (taken.has(`${baseSlug}-${i}`)) i += 1;
    return `${baseSlug}-${i}`;
  };

  useEffect(() => {
    if (!isOpen || !activePattern) return;
    setBpName(activePattern.name);
    setBpId(uniqueDefaultId(`${activePattern.id}-system`));
    setIdTouched(false);
    setCfgOverrides({
      ...DEFAULT_PATTERN_CONFIGS[activePattern.id],
      ...(activePattern.default_pattern_config || {}),
    });
    setErrorMsg(null);
  }, [isOpen, activePattern?.id]);

  if (!isOpen || !activePattern) return null;

  const handleCreate = async () => {
    const cleanName = bpName.trim() || activePattern.name;
    const cleanId = slugify(bpId || cleanName);
    if (existingBlueprintIds.includes(cleanId)) {
      setErrorMsg(`Blueprint ID '${cleanId}' already exists. Choose a unique slug ID.`);
      return;
    }
    setIsCreating(true);
    setErrorMsg(null);
    try {
      const created = await api.createBlueprintFromPattern({
        pattern_id: activePattern.id,
        id: cleanId,
        name: cleanName,
        description: activePattern.summary,
        target_harness: targetHarness,
        pattern_config: cfgOverrides,
        save: true,
      });
      onCreatedBlueprint(created);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create architecture");
    } finally {
      setIsCreating(false);
    }
  };

  const handleCreateSoloBaseline = async () => {
    const cleanId = uniqueDefaultId("solo-baseline");
    setIsCreating(true);
    setErrorMsg(null);
    try {
      const created = await api.createBlueprintFromPattern({
        pattern_id: "solo",
        id: cleanId,
        name: "Solo Baseline",
        description: "Single-agent baseline architecture for comparison.",
        target_harness: targetHarness,
        save: true,
      });
      onCreatedBlueprint(created);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create solo baseline");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl bg-slate-900 border border-indigo-700/60 shadow-2xl overflow-hidden text-xs">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center">
              <Layers className="w-4 h-4 text-indigo-400" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                New Agentic Architecture — Canonical Pattern Gallery
              </h2>
              <p className="text-[11px] text-slate-400">
                Scaffold a production-ready multi-agent topology with pre-wired hooks, edge semantics, and runtime guards.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2-Column Body */}
        <div className="flex-1 min-h-0 grid grid-cols-12 overflow-hidden">
          {/* Left Rail: 7 Pattern Cards + Pinned Quick Actions */}
          <div className="col-span-5 border-r border-slate-800 flex flex-col min-h-0 bg-slate-950/50">
            <div className="p-3 space-y-2 overflow-y-auto flex-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1">
                Canonical Architectures ({patterns.length})
              </div>
              {patterns.map((p) => {
                const isSel = p.id === activePattern.id;
                const meta = PATTERN_META[p.id];
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPatternId(p.id)}
                    className={`w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                      isSel
                        ? "bg-indigo-950/70 border-indigo-500 text-white shadow-md shadow-indigo-500/10"
                        : "bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-900"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                        {p.control_topology}
                      </span>
                      <span
                        className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                          meta?.accentBadge || "bg-slate-800 text-slate-300 border-slate-700"
                        }`}
                      >
                        {p.id}
                      </span>
                    </div>
                    <div className="font-semibold text-xs text-white">{p.name}</div>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {(p.capability_pills || []).slice(0, 3).map((pill) => (
                        <span
                          key={pill}
                          className="text-[9px] px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-800 text-slate-300"
                        >
                          {pill}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Pinned Quick Actions */}
            <div className="p-3 border-t border-slate-800 bg-slate-900/90 space-y-1.5 shrink-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-1">
                Quick Actions
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isCreating}
                  onClick={handleCreateSoloBaseline}
                  className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-cyan-400" />
                  Blank Solo Baseline
                </button>
                <button
                  type="button"
                  disabled={!currentBlueprint || isCreating}
                  onClick={() => {
                    onClose();
                    onCloneCurrentBlueprint();
                  }}
                  className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-700/60 text-indigo-200 font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Clone Current Blueprint
                </button>
              </div>
            </div>
          </div>

          {/* Right Stage: Details, SVG Diagram, Trade-offs, Capabilities & Create CTA */}
          <div className="col-span-7 p-5 overflow-y-auto flex flex-col gap-4 bg-slate-900">
            <div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-400" />
                  {activePattern.name}
                </h3>
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-full bg-cyan-950/80 border border-cyan-700/60 text-cyan-200 text-[10px] font-semibold">
                    {activePattern.control_topology}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 text-[10px]">
                    {activePattern.communication_mechanism}
                  </span>
                </div>
              </div>
              <p className="text-slate-300 text-xs mt-1.5 leading-relaxed">{activePattern.summary}</p>
            </div>

            <PatternSvgPreview patternId={activePattern.id} />

            {/* Side-by-side Core Strength vs Key Trade-off */}
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-emerald-950/35 border border-emerald-700/50">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300 mb-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Core Strength
                </div>
                <div className="text-[11px] text-emerald-100 leading-relaxed">
                  {activePattern.core_strength}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-700/50">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300 mb-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Key Trade-off / Risk
                </div>
                <div className="text-[11px] text-amber-100 leading-relaxed">
                  {activePattern.key_tradeoff}
                </div>
              </div>
            </div>

            {/* Blueprint Name & ID */}
            <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Blueprint Name</label>
                  <input
                    value={bpName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBpName(val);
                      if (!idTouched) setBpId(uniqueDefaultId(slugify(val)));
                      setErrorMsg(null);
                    }}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-indigo-500 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Blueprint Slug ID</label>
                  <input
                    value={bpId}
                    onChange={(e) => {
                      setBpId(e.target.value);
                      setIdTouched(true);
                      setErrorMsg(null);
                    }}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-indigo-500 rounded-lg px-2.5 py-1.5 font-mono text-xs text-cyan-300 focus:outline-none"
                  />
                </div>
              </div>

              {/* Key Pattern Capability Inputs */}
              <div className="pt-2 border-t border-slate-800/80">
                <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 mb-2 flex items-center gap-1.5">
                  <GitBranch className="w-3 h-3" />
                  Key Pattern Capabilities
                </div>
                {activePattern.id === "orchestrator-workers" && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                      <input
                        type="checkbox"
                        checked={cfgOverrides.parallel_dispatch ?? true}
                        onChange={(e) =>
                          setCfgOverrides({ ...cfgOverrides, parallel_dispatch: e.target.checked })
                        }
                      />
                      Parallel Worker Dispatch
                    </label>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Return Channel</label>
                      <input
                        value={cfgOverrides.return_channel || "task_ledger"}
                        onChange={(e) =>
                          setCfgOverrides({ ...cfgOverrides, return_channel: e.target.value })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                  </div>
                )}
                {activePattern.id === "gated-verification" && (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Score Threshold</label>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="1"
                        value={cfgOverrides.score_threshold ?? 0.7}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            score_threshold: Math.min(1, Math.max(0, Number(e.target.value) || 0.7)),
                          })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Max Iterations</label>
                      <input
                        type="number"
                        min="1"
                        max="50"
                        value={cfgOverrides.max_iterations ?? 5}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            max_iterations: Math.max(1, Number(e.target.value) || 5),
                          })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Escalation Target</label>
                      <input
                        value={cfgOverrides.escalation_target || "human_review"}
                        onChange={(e) =>
                          setCfgOverrides({ ...cfgOverrides, escalation_target: e.target.value })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                  </div>
                )}
                {activePattern.id === "planner-worker" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Max Tree Depth</label>
                      <input
                        type="number"
                        min="1"
                        max="20"
                        value={cfgOverrides.max_tree_depth ?? 3}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            max_tree_depth: Math.max(1, Number(e.target.value) || 3),
                          })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200 mt-4">
                      <input
                        type="checkbox"
                        checked={cfgOverrides.isolated_worker_context ?? true}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            isolated_worker_context: e.target.checked,
                          })
                        }
                      />
                      Isolated Worker Contexts
                    </label>
                  </div>
                )}
                {activePattern.id === "artifact-only-pipeline" && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                      <input
                        type="checkbox"
                        checked={cfgOverrides.strict_schema_handoff ?? true}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            strict_schema_handoff: e.target.checked,
                          })
                        }
                      />
                      Strict Schema Handoff
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200">
                      <input
                        type="checkbox"
                        checked={cfgOverrides.no_shared_history ?? true}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            no_shared_history: e.target.checked,
                          })
                        }
                      />
                      No Shared Chat History
                    </label>
                  </div>
                )}
                {activePattern.id === "swarm-p2p" && (
                  <div className="grid grid-cols-3 gap-2 items-center">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Max Peer Handoffs</label>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={cfgOverrides.max_peer_handoffs ?? 8}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            max_peer_handoffs: Math.max(1, Number(e.target.value) || 8),
                          })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200 mt-4">
                      <input
                        type="checkbox"
                        checked={cfgOverrides.blackboard_enabled ?? true}
                        onChange={(e) =>
                          setCfgOverrides({ ...cfgOverrides, blackboard_enabled: e.target.checked })
                        }
                      />
                      Shared Blackboard
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-200 mt-4">
                      <input
                        type="checkbox"
                        checked={cfgOverrides.deadlock_guard ?? true}
                        onChange={(e) =>
                          setCfgOverrides({ ...cfgOverrides, deadlock_guard: e.target.checked })
                        }
                      />
                      Deadlock Guard
                    </label>
                  </div>
                )}
                {activePattern.id === "debate-consensus" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Max Debate Rounds</label>
                      <input
                        type="number"
                        min="1"
                        max="20"
                        value={cfgOverrides.max_debate_rounds ?? 3}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            max_debate_rounds: Math.max(1, Number(e.target.value) || 3),
                          })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Consensus Rule</label>
                      <select
                        value={cfgOverrides.consensus_rule || "judge_verdict"}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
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
                )}
                {activePattern.id === "neuro-symbolic" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Max Repair Cycles</label>
                      <input
                        type="number"
                        min="1"
                        max="50"
                        value={cfgOverrides.max_repair_cycles ?? 5}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            max_repair_cycles: Math.max(1, Number(e.target.value) || 5),
                          })
                        }
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Verification Command</label>
                      <input
                        value={(cfgOverrides.verification_commands || ["pytest -q"])[0] || ""}
                        onChange={(e) =>
                          setCfgOverrides({
                            ...cfgOverrides,
                            verification_commands: e.target.value.trim() ? [e.target.value] : [],
                            run_deterministic_gate: Boolean(e.target.value.trim()),
                          })
                        }
                        placeholder="pytest -q"
                        className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-lg bg-rose-950/70 border border-rose-700/70 text-rose-200 text-[11px]">
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 mt-auto pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isCreating}
                onClick={handleCreate}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold cursor-pointer shadow-sm"
              >
                {isCreating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Create Architecture
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
