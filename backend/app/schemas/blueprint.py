"""Declarative Agent Architecture Blueprint schemas (YAML <-> React Flow)."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Literal, Optional
from pydantic import Field, field_validator, model_validator

from app.utils.unicode import SanitizedBaseModel, sanitize_unicode_data


HarnessType = Literal["claude_code", "antigravity", "opencode"]

LegacyTopologyPattern = Literal[
    "solo",
    "sequential-pipeline",
    "generator-verifier-loop",
    "parallel-swarm",
    "router-dispatcher",
    "hierarchical-custom",
]

CanonicalTopologyPattern = Literal[
    "orchestrator-workers",
    "gated-verification",
    "planner-worker",
    "artifact-only-pipeline",
    "swarm-p2p",
    "debate-consensus",
    "neuro-symbolic",
]

TopologyPattern = Literal[
    "solo",
    "sequential-pipeline",
    "generator-verifier-loop",
    "parallel-swarm",
    "router-dispatcher",
    "hierarchical-custom",
    "orchestrator-workers",
    "gated-verification",
    "planner-worker",
    "artifact-only-pipeline",
    "swarm-p2p",
    "debate-consensus",
    "neuro-symbolic",
]

EdgeType = Literal[
    "handoff",
    "return",
    "loopback",
    "peer",
    "gate_pass",
    "gate_escalate",
    "artifact",
    "tool_signal",
]

CANONICAL_TOPOLOGY_PATTERNS: tuple[str, ...] = (
    "orchestrator-workers",
    "gated-verification",
    "planner-worker",
    "artifact-only-pipeline",
    "swarm-p2p",
    "debate-consensus",
    "neuro-symbolic",
)

LEGACY_TOPOLOGY_PATTERNS: tuple[str, ...] = (
    "solo",
    "sequential-pipeline",
    "generator-verifier-loop",
    "parallel-swarm",
    "router-dispatcher",
    "hierarchical-custom",
)

SAFE_SLUG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def validate_safe_slug_id(raw_id: str, kind: str = "blueprint") -> str:
    """Validate and normalize a blueprint or task slug ID to prevent path traversal."""
    cleaned = raw_id.strip() if isinstance(raw_id, str) else ""
    if (
        not cleaned
        or "\x00" in cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or ".." in cleaned
        or ":" in cleaned
        or cleaned.endswith(".")
        or not SAFE_SLUG_RE.match(cleaned)
    ):
        raise ValueError(
            f"Invalid {kind} id {raw_id!r}: must match ^[A-Za-z0-9][A-Za-z0-9._-]{{0,127}}$ without path separators or '..'."
        )
    return cleaned


class BlueprintMetadata(SanitizedBaseModel):
    id: str = Field(..., description="Unique slug identifier for the architecture blueprint")
    name: str = Field(..., description="Human-readable architecture title")
    version: str = Field(default="1.0.0", description="Semantic version string")
    description: str = Field(default="", description="Summary of the architecture topology and goal")
    tags: List[str] = Field(default_factory=list)
    author: str = Field(default="HarnessForge User")

    @field_validator("id")
    @classmethod
    def _validate_id(cls, v: str) -> str:
        return validate_safe_slug_id(v, kind="blueprint")


class AgentPermissions(SanitizedBaseModel):
    allow_shell: bool = Field(default=True, description="Whether shell/bash execution is allowed")
    allow_write: bool = Field(default=True, description="Whether file creation/editing is allowed")
    allow_network: bool = Field(default=False, description="Whether external web/network requests are allowed")
    allowed_commands: List[str] = Field(
        default_factory=list,
        description="Optional whitelist of shell command prefixes (empty means all when allow_shell=True)",
    )
    blocked_commands: List[str] = Field(
        default_factory=lambda: ["rm -rf /", "git push --force"],
        description="Explicitly forbidden shell command substrings",
    )


class ExecutionBudgets(SanitizedBaseModel):
    max_turns: int = Field(default=40, ge=1, le=500)
    max_cost_usd: float = Field(default=2.50, ge=0.01)
    timeout_seconds: int = Field(default=600, ge=10)
    context_compaction_threshold_pct: int = Field(default=80, ge=20, le=99)


class MCPServerSpec(SanitizedBaseModel):
    id: str = Field(..., description="MCP server name")
    description: str = Field(default="", description="What tools or external systems this MCP server exposes")
    transport: Literal["stdio", "sse", "http"] = Field(default="stdio")
    command: Optional[str] = Field(default=None, description="Executable for stdio MCP server")
    args: List[str] = Field(default_factory=list)
    cwd: Optional[str] = Field(default=None, description="Optional working directory for stdio MCP server")
    url: Optional[str] = Field(default=None, description="Endpoint URL for sse/http MCP server")
    headers: Dict[str, str] = Field(default_factory=dict, description="Optional HTTP headers for sse/http MCP server")
    env: Dict[str, str] = Field(default_factory=dict)


def _dedup_and_validate_embedded_mcps(servers: List[MCPServerSpec]) -> List[MCPServerSpec]:
    """Strip embedded MCP IDs, reject empty IDs, and deduplicate within a single agent (first wins)."""
    seen_ids: set[str] = set()
    deduped: List[MCPServerSpec] = []
    for srv in servers:
        cleaned = (srv.id or "").strip()
        if not cleaned:
            raise ValueError("Embedded MCP server id must be non-empty.")
        if cleaned in seen_ids:
            continue
        seen_ids.add(cleaned)
        deduped.append(srv if srv.id == cleaned else srv.model_copy(update={"id": cleaned}))
    return deduped


class OrchestratorSpec(SanitizedBaseModel):
    id: str = Field(default="root_orchestrator")
    name: str = Field(default="Lead Orchestrator")
    role: str = Field(default="Root coordinator and task router")
    model: str = Field(
        default="default",
        description="Model tier ('default', 'reasoning', 'coding', 'fast') or explicit model ID",
    )
    harness_models: Dict[str, str] = Field(
        default_factory=dict,
        description="Optional explicit model ID per harness ('claude_code', 'antigravity', 'opencode') for the root orchestrator",
    )
    system_prompt: str = Field(
        default="You are the Lead Orchestrator. Coordinate subagents according to the workflow topology.",
    )
    tools: List[str] = Field(
        default_factory=lambda: ["read", "grep", "glob", "bash", "subagent"],
    )
    mcp_servers: List[str] = Field(
        default_factory=list,
        description="Assigned MCP server IDs this orchestrator is authorized to use",
    )
    embedded_mcp_servers: List[MCPServerSpec] = Field(
        default_factory=list,
        description="Private MCP server configurations embedded directly inside this agent",
    )
    permissions: AgentPermissions = Field(default_factory=AgentPermissions)
    budgets: ExecutionBudgets = Field(default_factory=ExecutionBudgets)

    @field_validator("mcp_servers", "embedded_mcp_servers", mode="before")
    @classmethod
    def _coerce_none_mcp_lists(cls, v: Any) -> Any:
        return [] if v is None else v

    @field_validator("embedded_mcp_servers", mode="after")
    @classmethod
    def _validate_embedded_mcp_servers(cls, v: List[MCPServerSpec]) -> List[MCPServerSpec]:
        return _dedup_and_validate_embedded_mcps(v)


class RoleSpec(SanitizedBaseModel):
    id: str = Field(..., description="Unique role slug within the blueprint")
    name: str = Field(..., description="Human-readable role title")
    description: str = Field(
        default="",
        description="Routing summary used by orchestrator, canvas card, and compiled roster",
    )
    instructions: str = Field(
        default="",
        description="Reusable role guidance compiled into ## Role Definition",
    )
    default_model: Optional[str] = Field(default=None)
    default_tools: Optional[List[str]] = Field(default=None)
    default_permissions: Optional[AgentPermissions] = Field(default=None)

    @field_validator("description", "instructions", mode="before")
    @classmethod
    def _coerce_none_text(cls, v: Any) -> Any:
        return "" if v is None else v


class SubagentSpec(SanitizedBaseModel):
    id: str = Field(..., description="Subagent identifier (used in filename & invocation)")
    name: str = Field(..., description="Display name of the subagent")
    role_id: Optional[str] = Field(default=None, description="Optional reusable RoleSpec.id link")
    role: str = Field(default="", description="Short role description used by orchestrator to route tasks")
    model: str = Field(
        default="coding",
        description="Model tier ('default', 'reasoning', 'coding', 'fast') or explicit model ID",
    )
    harness_models: Dict[str, str] = Field(
        default_factory=dict,
        description="Optional explicit model ID per harness ('claude_code', 'antigravity', 'opencode') for this subagent",
    )
    system_prompt: str = Field(..., description="Detailed system instructions for this subagent")
    tools: List[str] = Field(
        default_factory=lambda: ["read", "write", "edit", "grep", "glob", "bash"],
    )
    mcp_servers: List[str] = Field(
        default_factory=list,
        description="Assigned MCP server IDs this subagent is authorized to use",
    )
    embedded_mcp_servers: List[MCPServerSpec] = Field(
        default_factory=list,
        description="Private MCP server configurations embedded directly inside this agent",
    )
    permissions: AgentPermissions = Field(default_factory=AgentPermissions)
    max_turns: int = Field(default=20, ge=1, le=200)

    @field_validator("mcp_servers", "embedded_mcp_servers", mode="before")
    @classmethod
    def _coerce_none_mcp_lists(cls, v: Any) -> Any:
        return [] if v is None else v

    @field_validator("embedded_mcp_servers", mode="after")
    @classmethod
    def _validate_embedded_mcp_servers(cls, v: List[MCPServerSpec]) -> List[MCPServerSpec]:
        return _dedup_and_validate_embedded_mcps(v)

    @field_validator("role", mode="before")
    @classmethod
    def _coerce_none_role(cls, v: Any) -> Any:
        return "" if v is None else v

    @field_validator("role_id", mode="before")
    @classmethod
    def _normalize_role_id(cls, v: Any) -> Optional[str]:
        if v is None:
            return None
        cleaned = str(v).strip()
        return cleaned if cleaned else None


class SkillSpec(SanitizedBaseModel):
    id: str = Field(..., description="Skill or slash command slug")
    name: str = Field(..., description="Human-readable skill name")
    description: str = Field(..., description="When the agent should invoke or apply this skill")
    instructions: str = Field(default="", description="Markdown body of the skill / command (auto-loaded from SKILL.md if source_dir is set)")
    source_dir: Optional[str] = Field(
        default=None,
        description="Optional path to a local skill folder containing SKILL.md plus references/, scripts/, resources/, and assets/",
    )
    trigger_command: Optional[str] = Field(
        default=None,
        description="Optional slash command trigger (e.g. '/tdd-check')",
    )


class CommandSpec(SanitizedBaseModel):
    id: str = Field(..., description="Slash command slug without leading slash (e.g. 'build-ui-epic')")
    description: str = Field(..., description="Short description displayed in the command list")
    prompt: str = Field(..., description="Prompt or instructions executed when the user invokes /<id>")
    agent: Optional[str] = Field(
        default=None,
        description="Optional target agent ID (e.g. 'root_orchestrator' or a subagent ID)",
    )


class HookSpec(SanitizedBaseModel):
    id: str = Field(..., description="Unique hook rule ID")
    event: Literal["PreToolUse", "PostToolUse", "SubagentStop", "Stop", "UserPromptSubmit"] = Field(
        default="PreToolUse"
    )
    matcher: str = Field(
        default=".*",
        description="Regex matching tool names (e.g. 'Write|Edit|Bash')",
    )
    target_agent: str = Field(
        default="*",
        description="Agent ID this hook applies to ('*' for all, 'root_orchestrator', or subagent ID)",
    )
    action: Literal["allow", "block", "run_command", "warn"] = Field(default="block")
    command: Optional[str] = Field(
        default=None,
        description="Optional shell command to run when action == 'run_command'",
    )
    message: str = Field(
        default="Action blocked by architecture guardrail hook.",
        description="Message returned to the agent when blocked or warned",
    )


class PatternConfig(SanitizedBaseModel):
    """Typed pattern-specific configuration & runtime guardrails for canonical agentic architectures."""

    # orchestrator-workers
    parallel_dispatch: bool = Field(default=True)
    aggregation_strategy: str = Field(default="synthesized_merge")
    return_channel: str = Field(default="task_ledger")

    # gated-verification & shared deterministic gate
    score_threshold: float = Field(default=0.70, ge=0.0, le=1.0)
    max_iterations: int = Field(default=5, ge=1, le=50)
    escalation_target: str = Field(default="human_review")
    deterministic_checks: List[str] = Field(default_factory=list)
    verification_commands: List[str] = Field(default_factory=list)
    run_deterministic_gate: bool = Field(default=False)

    # planner-worker
    context_bounded_trees: bool = Field(default=True)
    tree_node_types: List[str] = Field(default_factory=lambda: ["AND", "OR", "LEAF"])
    max_tree_depth: int = Field(default=3, ge=1, le=20)
    isolated_worker_context: bool = Field(default=True)

    # artifact-only-pipeline
    strict_schema_handoff: bool = Field(default=True)
    no_shared_history: bool = Field(default=True)
    artifact_schemas: Dict[str, str] = Field(default_factory=dict)

    # swarm-p2p
    decentralized_entry: bool = Field(default=True)
    blackboard_enabled: bool = Field(default=True)
    blackboard_path: str = Field(default=".harness-eval/blackboard.md")
    max_peer_handoffs: int = Field(default=8, ge=1, le=100)
    deadlock_guard: bool = Field(default=True)

    # debate-consensus
    max_debate_rounds: int = Field(default=3, ge=1, le=20)
    consensus_rule: Literal["judge_verdict", "majority", "unanimous"] = Field(default="judge_verdict")
    require_adversarial_challenge: bool = Field(default=True)

    # neuro-symbolic
    max_repair_cycles: int = Field(default=5, ge=1, le=50)
    signal_types: List[str] = Field(
        default_factory=lambda: ["exit_code", "stderr", "ast_diff", "sast_report"]
    )

    @field_validator(
        "deterministic_checks",
        "verification_commands",
        "tree_node_types",
        "signal_types",
        mode="before",
    )
    @classmethod
    def _coerce_none_lists(cls, v: Any) -> Any:
        return [] if v is None else v

    @field_validator("artifact_schemas", mode="before")
    @classmethod
    def _coerce_none_dict(cls, v: Any) -> Any:
        return {} if v is None else v


PATTERN_CONFIG_FIELD_GROUPS: Dict[str, tuple[str, ...]] = {
    "orchestrator-workers": ("parallel_dispatch", "aggregation_strategy", "return_channel"),
    "gated-verification": (
        "score_threshold",
        "max_iterations",
        "escalation_target",
        "deterministic_checks",
        "verification_commands",
        "run_deterministic_gate",
    ),
    "planner-worker": (
        "context_bounded_trees",
        "tree_node_types",
        "max_tree_depth",
        "isolated_worker_context",
    ),
    "artifact-only-pipeline": (
        "strict_schema_handoff",
        "no_shared_history",
        "artifact_schemas",
    ),
    "swarm-p2p": (
        "decentralized_entry",
        "blackboard_enabled",
        "blackboard_path",
        "max_peer_handoffs",
        "deadlock_guard",
    ),
    "debate-consensus": (
        "max_debate_rounds",
        "consensus_rule",
        "require_adversarial_challenge",
    ),
    "neuro-symbolic": (
        "max_repair_cycles",
        "signal_types",
        "verification_commands",
        "run_deterministic_gate",
    ),
}


def compact_pattern_config_dict(pattern: str, cfg: PatternConfig) -> Dict[str, Any]:
    """Return pattern-relevant config fields plus any field differing from PatternConfig defaults."""
    defaults = PatternConfig().model_dump(mode="json")
    current = cfg.model_dump(mode="json")
    relevant = set(PATTERN_CONFIG_FIELD_GROUPS.get(pattern, ()))
    return {
        key: val
        for key, val in current.items()
        if key in relevant or val != defaults.get(key)
    }


class TopologyEdge(SanitizedBaseModel):
    id: str = Field(..., description="Unique edge ID")
    source: str = Field(..., description="Source node ID (orchestrator, subagent, skill)")
    target: str = Field(..., description="Target node ID (subagent, skill, hook, mcp)")
    condition: str = Field(
        default="Always",
        description="Routing condition or handoff trigger description",
    )
    order: int = Field(default=1, ge=1, description="Execution sequence step number")
    required: bool = Field(
        default=True,
        description="Whether this transition must occur before task completion",
    )
    max_loops: int = Field(
        default=1,
        ge=1,
        le=20,
        description="Max allowed cyclic transitions along this edge (for Critic->Coder retry loops)",
    )
    edge_type: EdgeType = Field(
        default="handoff",
        description="Semantic relationship type for workflow and canonical architecture edges",
    )
    artifact_schema: Optional[str] = Field(
        default=None,
        description="Compact schema/contract name carried across artifact edges",
    )

    @field_validator("edge_type", mode="before")
    @classmethod
    def _coerce_edge_type(cls, v: Any) -> Any:
        if v is None:
            return "handoff"
        if isinstance(v, str):
            cleaned = v.strip()
            return cleaned if cleaned else "handoff"
        return v

    @field_validator("artifact_schema", mode="before")
    @classmethod
    def _normalize_artifact_schema(cls, v: Any) -> Optional[str]:
        if v is None:
            return None
        cleaned = str(v).strip()
        return cleaned if cleaned else None


class TopologySpec(SanitizedBaseModel):
    pattern: TopologyPattern = Field(default="generator-verifier-loop")
    enforcement_mode: Literal["prompt", "hook", "dual"] = Field(
        default="dual",
        description="Whether topology is enforced via system prompts, runtime state-machine hooks, or both",
    )
    entry_node: str = Field(default="root_orchestrator")
    edges: List[TopologyEdge] = Field(default_factory=list)
    pattern_config: PatternConfig = Field(default_factory=PatternConfig)

    @field_validator("pattern_config", mode="before")
    @classmethod
    def _coerce_pattern_config(cls, v: Any) -> Any:
        return {} if v is None else v


class NodePosition(SanitizedBaseModel):
    x: float = 0.0
    y: float = 0.0


class VisualLayout(SanitizedBaseModel):
    nodes: Dict[str, NodePosition] = Field(default_factory=dict)


class AgentArchitecture(SanitizedBaseModel):
    """Root declarative specification for an Agentic Architecture Blueprint."""

    api_version: str = Field(default="harnessforge/v1")
    kind: Literal["AgentArchitecture"] = Field(default="AgentArchitecture")
    metadata: BlueprintMetadata
    orchestrator: OrchestratorSpec = Field(default_factory=OrchestratorSpec)
    subagents: List[SubagentSpec] = Field(default_factory=list)
    roles: List[RoleSpec] = Field(default_factory=list)
    skills: List[SkillSpec] = Field(default_factory=list)
    commands: List[CommandSpec] = Field(default_factory=list)
    hooks: List[HookSpec] = Field(default_factory=list)
    mcp_servers: List[MCPServerSpec] = Field(default_factory=list)
    topology: TopologySpec = Field(default_factory=TopologySpec)
    visual_layout: VisualLayout = Field(default_factory=VisualLayout)

    @model_validator(mode="before")
    @classmethod
    def normalize_inline_agent_mcp_blocks(cls, data: Any) -> Any:
        """Hoist inline MCP dicts from legacy agent `mcp_servers`, and normalize `embedded_mcp_servers` in-place without hoisting."""
        data = sanitize_unicode_data(data)
        if not isinstance(data, dict):
            return data

        data = dict(data)
        if "roles" in data and data["roles"] is None:
            data["roles"] = []
        raw_top_mcps = list(data.get("mcp_servers") or [])
        existing_top_ids: set[str] = set()
        for item in raw_top_mcps:
            if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"].strip():
                existing_top_ids.add(item["id"].strip())
            elif hasattr(item, "id") and isinstance(getattr(item, "id"), str) and getattr(item, "id").strip():
                existing_top_ids.add(getattr(item, "id").strip())

        def _normalize_entry(raw_id: str, cfg: Dict[str, Any]) -> Dict[str, Any]:
            url_val = cfg.get("url") or cfg.get("serverUrl")
            raw_type = str(cfg.get("type") or cfg.get("transport") or "").lower().strip()
            if raw_type in ("stdio", "sse", "http"):
                transport = raw_type
            elif raw_type == "local":
                transport = "stdio"
            elif raw_type == "remote" or url_val:
                transport = "sse" if (url_val and "/sse" in str(url_val).lower()) else "http"
            else:
                transport = "stdio"

            raw_cmd = cfg.get("command")
            raw_args = cfg.get("args")
            if isinstance(raw_cmd, list) and raw_cmd:
                command: Optional[str] = str(raw_cmd[0])
                args = [str(a) for a in raw_cmd[1:]]
            else:
                command = str(raw_cmd) if raw_cmd is not None else None
                args = [str(a) for a in raw_args] if isinstance(raw_args, list) else []
            if transport == "stdio" and not command and ("command" not in cfg or cfg.get("command") == ""):
                command = "npx"

            raw_cwd = cfg.get("cwd")
            cwd = str(raw_cwd).strip() if isinstance(raw_cwd, str) and raw_cwd.strip() else None

            raw_env = cfg.get("env") if isinstance(cfg.get("env"), dict) else cfg.get("environment")
            env = (
                {
                    str(k).strip(): str(v if v is not None else "")
                    for k, v in raw_env.items()
                    if str(k).strip()
                }
                if isinstance(raw_env, dict)
                else {}
            )

            raw_headers = cfg.get("headers")
            headers = (
                {
                    str(k).strip(): str(v if v is not None else "")
                    for k, v in raw_headers.items()
                    if str(k).strip()
                }
                if isinstance(raw_headers, dict)
                else {}
            )

            return {
                "id": raw_id,
                "description": str(cfg.get("description") or "").strip(),
                "transport": transport,
                "command": command if transport == "stdio" else None,
                "args": args if transport == "stdio" else [],
                "cwd": cwd if transport == "stdio" else None,
                "url": str(url_val).strip() if (transport != "stdio" and url_val) else None,
                "headers": headers if transport != "stdio" else {},
                "env": env,
            }

        def _extract_inline_entries(item: Dict[str, Any]) -> List[Dict[str, Any]]:
            if isinstance(item.get("mcpServers"), dict):
                return [
                    _normalize_entry(str(k).strip(), v)
                    for k, v in item["mcpServers"].items()
                    if str(k).strip() and isinstance(v, dict)
                ]
            if isinstance(item.get("mcp"), dict):
                return [
                    _normalize_entry(str(k).strip(), v)
                    for k, v in item["mcp"].items()
                    if str(k).strip() and isinstance(v, dict)
                ]
            if isinstance(item.get("id"), str) and item["id"].strip():
                return [_normalize_entry(item["id"].strip(), item)]
            return [
                _normalize_entry(str(k).strip(), v)
                for k, v in item.items()
                if str(k).strip() and isinstance(v, dict)
            ]

        def _normalize_agent(agent: Any) -> Any:
            if not isinstance(agent, dict):
                return agent
            agent = dict(agent)

            if "mcp_servers" in agent:
                raw_list = agent.get("mcp_servers")
                if raw_list is None:
                    agent["mcp_servers"] = []
                elif isinstance(raw_list, list):
                    norm_ids: List[str] = []
                    seen_agent_ids: set[str] = set()
                    for el in raw_list:
                        if isinstance(el, str):
                            sid = el.strip()
                            if sid and sid not in seen_agent_ids:
                                seen_agent_ids.add(sid)
                                norm_ids.append(sid)
                        elif isinstance(el, dict):
                            for spec_dict in _extract_inline_entries(el):
                                sid = spec_dict["id"]
                                if sid not in existing_top_ids:
                                    raw_top_mcps.append(spec_dict)
                                    existing_top_ids.add(sid)
                                if sid not in seen_agent_ids:
                                    seen_agent_ids.add(sid)
                                    norm_ids.append(sid)
                    agent["mcp_servers"] = norm_ids

            if "embedded_mcp_servers" in agent:
                raw_emb = agent.get("embedded_mcp_servers")
                if raw_emb is None:
                    agent["embedded_mcp_servers"] = []
                elif isinstance(raw_emb, list):
                    norm_emb: List[Any] = []
                    seen_emb_ids: set[str] = set()
                    for el in raw_emb:
                        if isinstance(el, MCPServerSpec):
                            sid = (el.id or "").strip()
                            if not sid:
                                norm_emb.append(el)
                            elif sid not in seen_emb_ids:
                                seen_emb_ids.add(sid)
                                norm_emb.append(el)
                        elif isinstance(el, dict):
                            if (
                                "id" in el
                                and not str(el.get("id") or "").strip()
                                and not isinstance(el.get("mcpServers"), dict)
                                and not isinstance(el.get("mcp"), dict)
                            ):
                                norm_emb.append(el)
                            else:
                                for spec_dict in _extract_inline_entries(el):
                                    sid = spec_dict["id"]
                                    if sid not in seen_emb_ids:
                                        seen_emb_ids.add(sid)
                                        norm_emb.append(spec_dict)
                        else:
                            norm_emb.append(el)
                    agent["embedded_mcp_servers"] = norm_emb

            return agent

        if "orchestrator" in data:
            data["orchestrator"] = _normalize_agent(data["orchestrator"])
        if isinstance(data.get("subagents"), list):
            data["subagents"] = [_normalize_agent(sa) for sa in data["subagents"]]
        data["mcp_servers"] = raw_top_mcps
        return data

    @model_validator(mode="after")
    def validate_unique_role_ids(self) -> "AgentArchitecture":
        """Strip and enforce non-empty, unique role IDs within `self.roles` (dangling `subagent.role_id` stays non-blocking)."""
        seen_ids: set[str] = set()
        for r in self.roles:
            cleaned = (r.id or "").strip()
            if not cleaned:
                raise ValueError("Role id must be non-empty.")
            if cleaned in seen_ids:
                raise ValueError(f"Duplicate role id '{cleaned}' in blueprint roles.")
            seen_ids.add(cleaned)
            r.id = cleaned
        return self

    @model_validator(mode="after")
    def validate_unique_agent_and_mcp_ids(self) -> "AgentArchitecture":
        """Enforce non-empty, unique agent IDs (orchestrator + subagents) and top-level MCP server IDs."""
        orch_id = (self.orchestrator.id or "").strip()
        if not orch_id:
            raise ValueError("Orchestrator id must be non-empty.")
        self.orchestrator.id = orch_id

        seen_subagents: set[str] = set()
        for sa in self.subagents:
            sa_id = (sa.id or "").strip()
            if not sa_id:
                raise ValueError("Subagent id must be non-empty.")
            if sa_id == orch_id:
                raise ValueError(f"Subagent id '{sa_id}' must be distinct from orchestrator id.")
            if sa_id in seen_subagents:
                raise ValueError(f"Duplicate subagent id '{sa_id}' in blueprint subagents.")
            seen_subagents.add(sa_id)
            sa.id = sa_id

        seen_mcps: set[str] = set()
        for srv in self.mcp_servers:
            srv_id = (srv.id or "").strip()
            if not srv_id:
                raise ValueError("MCP server id must be non-empty.")
            if srv_id in seen_mcps:
                raise ValueError(f"Duplicate MCP server id '{srv_id}' in blueprint mcp_servers.")
            seen_mcps.add(srv_id)
            srv.id = srv_id

        return self

    @model_validator(mode="after")
    def normalize_topology_edges(self) -> "AgentArchitecture":
        """Canonicalize topology edges: separate agent-to-agent handoffs from skill bindings,
        auto-flip reversed skill->agent edges, prune dangling/duplicate edges, and renumber handoff steps 1..N."""
        agent_ids = {self.orchestrator.id} | {sa.id for sa in self.subagents}
        skill_ids = {sk.id for sk in self.skills}
        generic_handoff_re = re.compile(r"^step\s+\d+\s+handoff$", re.IGNORECASE)

        workflow_items: List[tuple[int, int, TopologyEdge]] = []
        skill_items: List[tuple[int, int, TopologyEdge]] = []
        seen_workflow_pairs: set[tuple[str, str]] = set()
        seen_skill_pairs: set[tuple[str, str]] = set()

        for idx, edge in enumerate(self.topology.edges):
            src, tgt = edge.source, edge.target

            # 1. Agent -> Agent workflow handoff edge
            if src in agent_ids and tgt in agent_ids and src != tgt:
                pair = (src, tgt)
                if pair in seen_workflow_pairs:
                    continue
                seen_workflow_pairs.add(pair)
                workflow_items.append((edge.order, idx, edge))
                continue

            # 2. Agent -> Skill binding edge
            if src in agent_ids and tgt in skill_ids:
                pair = (src, tgt)
                if pair in seen_skill_pairs:
                    continue
                seen_skill_pairs.add(pair)
                cond = (edge.condition or "").strip()
                if not cond or generic_handoff_re.match(cond):
                    cond = f"Applies /{tgt}"
                norm_edge = edge.model_copy(
                    update={
                        "source": src,
                        "target": tgt,
                        "condition": cond,
                        "required": False,
                        "max_loops": 1,
                        "edge_type": "handoff",
                        "artifact_schema": None,
                    }
                )
                skill_items.append((edge.order, idx, norm_edge))
                continue

            # 3. Reversed Skill -> Agent edge (auto-flip to Agent -> Skill)
            if src in skill_ids and tgt in agent_ids:
                agent_id, skill_id = tgt, src
                pair = (agent_id, skill_id)
                if pair in seen_skill_pairs:
                    continue
                seen_skill_pairs.add(pair)
                cond = (edge.condition or "").strip()
                if not cond or generic_handoff_re.match(cond):
                    cond = f"Applies /{skill_id}"
                norm_edge = edge.model_copy(
                    update={
                        "source": agent_id,
                        "target": skill_id,
                        "condition": cond,
                        "required": False,
                        "max_loops": 1,
                        "edge_type": "handoff",
                        "artifact_schema": None,
                    }
                )
                skill_items.append((edge.order, idx, norm_edge))
                continue

            # Drop dangling or invalid edges (e.g., deleted node IDs or skill->skill)

        workflow_items.sort(key=lambda item: (item[0], item[1]))
        skill_items.sort(key=lambda item: (item[2].source.lower(), item[2].target.lower()))

        normalized: List[TopologyEdge] = []
        for step_num, (_, _, ed) in enumerate(workflow_items, start=1):
            normalized.append(ed.model_copy(update={"order": step_num}))

        skill_base_order = len(normalized)
        for offset, (_, _, ed) in enumerate(skill_items, start=1):
            normalized.append(ed.model_copy(update={"order": skill_base_order + offset}))

        self.topology.edges = normalized
        return self

    def workflow_handoff_edges(self) -> List[TopologyEdge]:
        """Return strictly Agent-to-Agent workflow handoff edges sorted by execution order."""
        agent_ids = {self.orchestrator.id} | {sa.id for sa in self.subagents}
        return sorted(
            [e for e in self.topology.edges if e.source in agent_ids and e.target in agent_ids],
            key=lambda e: e.order,
        )

    def skill_binding_edges(self) -> List[TopologyEdge]:
        """Return strictly Agent-to-Skill assignment edges sorted by (agent_id, skill_id)."""
        agent_ids = {self.orchestrator.id} | {sa.id for sa in self.subagents}
        skill_ids = {sk.id for sk in self.skills}
        return sorted(
            [e for e in self.topology.edges if e.source in agent_ids and e.target in skill_ids],
            key=lambda e: (e.source.lower(), e.target.lower()),
        )

    def skills_for_agent(self, agent_id: str) -> List[SkillSpec]:
        """Return SkillSpec objects explicitly bound to `agent_id`, sorted by skill ID."""
        bound_ids = {e.target for e in self.skill_binding_edges() if e.source == agent_id}
        return sorted([sk for sk in self.skills if sk.id in bound_ids], key=lambda sk: sk.id.lower())

    def role_for_subagent(self, sa: SubagentSpec) -> Optional[RoleSpec]:
        """Return the linked RoleSpec for `sa` if `sa.role_id` resolves in `self.roles`, else None."""
        if not sa.role_id:
            return None
        target_id = sa.role_id.strip()
        for role in self.roles:
            if role.id == target_id:
                return role
        return None

    def effective_role_description(self, sa: SubagentSpec) -> str:
        """Return `linked.description` when `role_id` resolves in `self.roles`, else `sa.role or ""`."""
        linked = self.role_for_subagent(sa)
        if linked is not None:
            return linked.description
        return sa.role or ""


class CompiledFile(SanitizedBaseModel):
    """A single native harness configuration or hook script file generated by a HarnessAdapter."""

    relative_path: str
    content: str
    description: str
    executable: bool = False


class CompilationResult(SanitizedBaseModel):
    """Complete compiled output for a target harness."""

    architecture_id: str
    architecture_version: str
    harness: HarnessType
    files: List[CompiledFile]
    cli_preview_command: str
    interactive_launch_command: str
    notes: List[str] = Field(default_factory=list)
