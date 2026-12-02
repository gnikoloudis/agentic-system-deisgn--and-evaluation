"""HarnessForge FastMCP Server.

Exposes HarnessForge agent architecture design, compilation, deployment,
benchmark task authoring, evaluation, and AI Advisor capabilities via the Model Context Protocol (MCP).
Supports dual mode: direct Python engine (default) or HTTP proxy via HARNESSFORGE_API_URL.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

import yaml
from mcp.server.fastmcp import FastMCP

from app.compilers import compile_architecture, deploy_compiled_files
from app.compilers.base import resolve_compiled_mcp_registry
from app.config import BLUEPRINTS_DIR, ROOT_DIR, TASKS_DIR, ensure_directories, settings
from app.db.database import get_run, init_db
from app.db.storage import (
    blueprint_to_yaml,
    get_blueprint,
    get_task,
    list_blueprints,
    list_tasks,
    save_blueprint,
    save_task,
    yaml_to_blueprint,
    yaml_to_task,
)
from app.evaluator.advisor import generate_advisor_suggestion
from app.mcp.catalog import (
    get_all_available_mcp_servers,
    get_mcp_presets,
    resolve_mcp_spec,
)
from app.runner.executor import start_execution_run
from app.schemas.blueprint import (
    AgentArchitecture,
    BlueprintMetadata,
    HarnessType,
    MCPServerSpec,
    NodePosition,
    OrchestratorSpec,
    SubagentSpec,
    TopologyEdge,
    TopologySpec,
    VisualLayout,
)
from app.schemas.evaluation import RunMode
from app.schemas.task import RubricDimension, TaskSpec, VerificationCheck
from app.utils.unicode import json_loads_sanitized

# Initialize FastMCP Server
mcp_server = FastMCP(
    "harnessforge",
    instructions=(
        "HarnessForge MCP Server: Design, compile, deploy, benchmark, and evaluate multi-agent architectures "
        "for Claude Code, Antigravity, and OpenCode with native MCP integration."
    ),
)


# Helper: Initialize DB and directories lazily
def _ensure_backend_ready() -> None:
    ensure_directories()
    init_db()


_MCP_CONFIG_KEYS = frozenset({
    "description",
    "transport",
    "type",
    "command",
    "args",
    "cwd",
    "url",
    "serverUrl",
    "headers",
    "env",
    "environment",
})


def _normalize_mcp_override_dict(mcp_id: str, cfg: Dict[str, Any]) -> Dict[str, Any]:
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
        {str(k).strip(): str(v if v is not None else "") for k, v in raw_env.items() if str(k).strip()}
        if isinstance(raw_env, dict)
        else {}
    )

    raw_headers = cfg.get("headers")
    headers = (
        {str(k).strip(): str(v if v is not None else "") for k, v in raw_headers.items() if str(k).strip()}
        if isinstance(raw_headers, dict)
        else {}
    )

    return {
        "description": str(cfg.get("description") or f"Custom MCP: {mcp_id}").strip(),
        "transport": transport,
        "command": command if transport == "stdio" else None,
        "args": args if transport == "stdio" else [],
        "cwd": cwd if transport == "stdio" else None,
        "url": str(url_val).strip() if (transport != "stdio" and url_val) else None,
        "headers": headers if transport != "stdio" else {},
        "env": env,
    }


def _resolve_mcp_entry(
    raw_entry: Any,
    fallback_id: str = "",
    workspace_dir: Optional[Path] = None,
) -> MCPServerSpec:
    """Resolve an MCP server spec from a string ID, MCPServerSpec, direct dict, or {"mcpServers": {...}} wrapper."""
    if isinstance(raw_entry, MCPServerSpec):
        return raw_entry
    if isinstance(raw_entry, str):
        mid = raw_entry.strip() or fallback_id.strip()
        if not mid:
            raise ValueError("MCP server ID must be non-empty.")
        return resolve_mcp_spec(mid, workspace_dir=workspace_dir)
    if not isinstance(raw_entry, dict):
        raise ValueError(f"Unsupported MCP entry type: {type(raw_entry).__name__}")

    target_id = (fallback_id or "").strip()
    cfg: Dict[str, Any] = raw_entry

    for wrapper_key in ("mcpServers", "mcp"):
        if isinstance(raw_entry.get(wrapper_key), dict):
            inner = raw_entry[wrapper_key]
            if not inner:
                raise ValueError(f"'{wrapper_key}' object cannot be empty.")
            if target_id and target_id in inner and isinstance(inner[target_id], dict):
                cfg = inner[target_id]
            else:
                first_key, first_val = next(iter(inner.items()))
                if not target_id:
                    target_id = str(first_key).strip()
                if isinstance(first_val, dict):
                    cfg = first_val
            break
    else:
        if isinstance(raw_entry.get("id"), str) and raw_entry["id"].strip():
            if not target_id:
                target_id = raw_entry["id"].strip()
            cfg = raw_entry
        elif not any(k in raw_entry for k in _MCP_CONFIG_KEYS):
            dict_items = [
                (str(k).strip(), v)
                for k, v in raw_entry.items()
                if str(k).strip() and isinstance(v, dict)
            ]
            if len(dict_items) == 1:
                k0, v0 = dict_items[0]
                if not target_id:
                    target_id = k0
                cfg = v0

    if not target_id:
        target_id = str(cfg.get("id") or "").strip()
    if not target_id:
        raise ValueError("MCP server ID must be non-empty.")

    if not any(k in cfg for k in _MCP_CONFIG_KEYS):
        return resolve_mcp_spec(target_id, workspace_dir=workspace_dir)

    override = _normalize_mcp_override_dict(target_id, cfg)
    return resolve_mcp_spec(target_id, custom_override=override, workspace_dir=workspace_dir)


def _summarize_blueprint_mcps(bp: AgentArchitecture) -> Dict[str, Any]:
    """Summarize independent, embedded, per-agent MCP bindings, and compiled MCP mappings for a blueprint."""
    registry = resolve_compiled_mcp_registry(bp)
    all_agents = [bp.orchestrator, *bp.subagents]
    indep_ids = [srv.id for srv in bp.mcp_servers]
    embedded_by_agent = {
        ag.id: [srv.id for srv in ag.embedded_mcp_servers]
        for ag in all_agents
        if ag.embedded_mcp_servers
    }
    agent_mcp_bindings = {
        ag.id: {
            "shared": list(ag.mcp_servers),
            "embedded": [srv.id for srv in ag.embedded_mcp_servers],
            "compiled_ids": registry.agent_compiled_ids(ag.id),
        }
        for ag in all_agents
    }
    compiled_mcp_mappings = [
        {
            "raw_id": entry.raw_id,
            "compiled_id": entry.compiled_id,
            "scope": entry.scope,
            "owner_agent_id": entry.owner_agent_id,
            "assigned_agent_ids": list(entry.assigned_agent_ids),
            "was_namespaced": entry.was_namespaced,
            "transport": entry.spec.transport,
        }
        for entry in registry.entries
    ]
    return {
        "mcp_servers": indep_ids,
        "independent_mcp_servers": indep_ids,
        "embedded_mcp_servers": embedded_by_agent,
        "agent_mcp_bindings": agent_mcp_bindings,
        "compiled_mcp_mappings": compiled_mcp_mappings,
    }


def _find_agent_in_blueprint(bp: AgentArchitecture, agent_id: str) -> Any:
    clean = (agent_id or "").strip()
    if not clean:
        return None
    if clean == bp.orchestrator.id:
        return bp.orchestrator
    for sa in bp.subagents:
        if sa.id == clean:
            return sa
    if clean == "orchestrator":
        return bp.orchestrator
    return None


def _remove_independent_mcp_layout_node(bp: AgentArchitecture, mcp_id: str) -> None:
    bp.visual_layout.nodes.pop(f"mcp:{mcp_id}", None)
    non_mcp_ids = (
        {bp.orchestrator.id}
        | {sa.id for sa in bp.subagents}
        | {sk.id for sk in bp.skills}
        | {hk.id for hk in bp.hooks}
    )
    if mcp_id not in non_mcp_ids:
        bp.visual_layout.nodes.pop(mcp_id, None)


def _place_independent_mcp_layout_node(
    bp: AgentArchitecture,
    mcp_id: str,
    near_agent_id: Optional[str] = None,
) -> None:
    layout_key = f"mcp:{mcp_id}"
    if near_agent_id:
        if near_agent_id == bp.orchestrator.id:
            agent_pos = (
                bp.visual_layout.nodes.get(f"orchestrator:{near_agent_id}")
                or bp.visual_layout.nodes.get(near_agent_id)
            )
        else:
            agent_pos = (
                bp.visual_layout.nodes.get(f"subagent:{near_agent_id}")
                or bp.visual_layout.nodes.get(near_agent_id)
            )
        if agent_pos is not None:
            bp.visual_layout.nodes[layout_key] = NodePosition(
                x=agent_pos.x + 260.0,
                y=agent_pos.y + 80.0,
            )
            return
    if layout_key not in bp.visual_layout.nodes and mcp_id not in bp.visual_layout.nodes:
        bp.visual_layout.nodes[layout_key] = NodePosition(
            x=680.0,
            y=300.0 + max(0, len(bp.mcp_servers) - 1) * 130.0,
        )


@mcp_server.tool()
def list_mcp_catalog(workspace_dir: str = "") -> str:
    """List all available MCP server presets and host-detected MCP servers.

    Args:
        workspace_dir: Optional workspace directory to scan for local mcp.json files.

    Returns:
        JSON string containing the list of available MCP servers with their IDs, descriptions, and commands.
    """
    _ensure_backend_ready()
    target_path = Path(workspace_dir) if workspace_dir else ROOT_DIR
    servers = get_all_available_mcp_servers(target_path)
    output = [
        {
            "id": s.id,
            "description": s.description,
            "transport": s.transport,
            "command": s.command,
            "args": s.args,
            **({"cwd": s.cwd} if s.cwd else {}),
            **({"url": s.url} if s.url else {}),
            "env": {k: "***" if "token" in k.lower() or "key" in k.lower() else v for k, v in s.env.items()},
        }
        for s in servers
    ]
    return json.dumps({"count": len(output), "mcp_servers": output}, indent=2)


@mcp_server.tool()
def list_blueprints_and_tasks() -> str:
    """List all architecture blueprints and benchmark tasks available in HarnessForge.

    Returns:
        JSON string summarizing all existing blueprints and benchmark tasks.
    """
    _ensure_backend_ready()
    bps = list_blueprints()
    tasks = list_tasks()
    return json.dumps(
        {
            "blueprints": [
                {
                    "id": bp.metadata.id,
                    "name": bp.metadata.name,
                    "version": bp.metadata.version,
                    "description": bp.metadata.description,
                    "orchestrator": bp.orchestrator.id,
                    "subagents": [sa.id for sa in bp.subagents],
                    **_summarize_blueprint_mcps(bp),
                }
                for bp in bps
            ],
            "benchmark_tasks": [
                {
                    "id": t.id,
                    "name": t.name,
                    "description": t.description,
                    "verifiers_count": len(t.verifiers),
                }
                for t in tasks
            ],
        },
        indent=2,
    )


@mcp_server.tool()
def inspect_blueprint(blueprint_id: str) -> str:
    """Get full details and raw YAML of a specific architecture blueprint.

    Args:
        blueprint_id: Blueprint ID (e.g. 'technical-business-analyst').

    Returns:
        Raw YAML representation and metadata of the blueprint.
    """
    _ensure_backend_ready()
    found = get_blueprint(blueprint_id)
    if not found:
        return json.dumps({"error": f"Blueprint `{blueprint_id}` not found."})
    bp, raw_yaml, path = found
    return json.dumps(
        {
            "id": bp.metadata.id,
            "name": bp.metadata.name,
            "file_path": str(path),
            "yaml": raw_yaml,
            "orchestrator": bp.orchestrator.id,
            "subagents": [sa.id for sa in bp.subagents],
            **_summarize_blueprint_mcps(bp),
        },
        indent=2,
    )


@mcp_server.tool()
def describe_and_build_system(
    description: str,
    target_harness: str = "antigravity",
    topology_pattern: str = "generator-verifier-loop",
    mcp_servers: str = "",
    system_id: str = "",
    system_name: str = "",
    embedded_mcp_servers_json: str = "",
    independent_mcp_servers_json: str = "",
) -> str:
    """Describe an agentic system in natural language and automatically build a valid HarnessForge architecture blueprint.

    Wires up requested independent (shared) and per-agent embedded MCP servers, configures subagents,
    assigns permissions with least privilege, and constructs topology transitions.

    Args:
        description: Plain-English description of the multi-agent system, its purpose, roles, and workflow.
        target_harness: Primary target harness ('antigravity', 'claude_code', or 'opencode').
        topology_pattern: Workflow pattern ('generator-verifier-loop', 'sequential-pipeline', 'parallel-swarm', 'solo').
        mcp_servers: Comma-separated list of independent MCP server IDs needed by the system (e.g. 'code-graph, sqlite, yahoofinance').
        system_id: Optional slug ID for the architecture. If empty, derived from description/name.
        system_name: Optional human-readable name for the architecture.
        embedded_mcp_servers_json: Optional JSON dict {agent_id: [...]} (supports 'orchestrator' alias) or list [{"agent_id": ..., ...}] of private per-agent embedded MCP servers.
        independent_mcp_servers_json: Optional JSON list or {"mcpServers": {...}} dict of independent MCP server configs with optional 'assigned_agents'.

    Returns:
        JSON string containing the created blueprint metadata, YAML definition, assigned subagents, and MCP summaries.
    """
    _ensure_backend_ready()

    # Parse requested independent MCP IDs
    requested_mcps = list(dict.fromkeys(m.strip() for m in mcp_servers.split(",") if m.strip()))

    # Derive clean ID and Name
    clean_id = (
        re.sub(r"[^a-z0-9_-]+", "-", system_id.strip().lower()).strip("-")
        if system_id
        else re.sub(r"[^a-z0-9_-]+", "-", description.split(".")[0].strip().lower()[:32]).strip("-")
    )
    if not clean_id:
        clean_id = "agentic-system-custom"

    display_name = system_name.strip() if system_name else clean_id.replace("-", " ").title()

    # Resolve independent MCP specs from catalog + optional independent_mcp_servers_json
    resolved_by_id: Dict[str, MCPServerSpec] = {m: resolve_mcp_spec(m) for m in requested_mcps}
    explicit_assigned_agents: Dict[str, List[str]] = {}

    if independent_mcp_servers_json.strip():
        try:
            raw_indep = json_loads_sanitized(independent_mcp_servers_json)
        except Exception as exc:
            return json.dumps({"status": "error", "message": f"Invalid independent_mcp_servers_json: {exc}"})

        indep_items: List[tuple[str, Any, Optional[List[str]]]] = []
        if isinstance(raw_indep, dict):
            if isinstance(raw_indep.get("mcpServers"), dict):
                for k, v in raw_indep["mcpServers"].items():
                    assigned = v.get("assigned_agents") if isinstance(v, dict) else None
                    indep_items.append((str(k).strip(), v, assigned if isinstance(assigned, list) else None))
            elif isinstance(raw_indep.get("mcp"), dict):
                for k, v in raw_indep["mcp"].items():
                    assigned = v.get("assigned_agents") if isinstance(v, dict) else None
                    indep_items.append((str(k).strip(), v, assigned if isinstance(assigned, list) else None))
            elif "id" in raw_indep or any(k in raw_indep for k in _MCP_CONFIG_KEYS):
                assigned = raw_indep.get("assigned_agents")
                indep_items.append(
                    (
                        str(raw_indep.get("id") or "").strip(),
                        raw_indep,
                        assigned if isinstance(assigned, list) else None,
                    )
                )
            else:
                for k, v in raw_indep.items():
                    assigned = v.get("assigned_agents") if isinstance(v, dict) else None
                    indep_items.append((str(k).strip(), v, assigned if isinstance(assigned, list) else None))
        elif isinstance(raw_indep, list):
            for item in raw_indep:
                if isinstance(item, dict) and isinstance(item.get("mcpServers"), dict):
                    for k, v in item["mcpServers"].items():
                        assigned = v.get("assigned_agents") if isinstance(v, dict) else None
                        indep_items.append((str(k).strip(), v, assigned if isinstance(assigned, list) else None))
                elif isinstance(item, dict):
                    assigned = item.get("assigned_agents")
                    indep_items.append(
                        (
                            str(item.get("id") or "").strip(),
                            item,
                            assigned if isinstance(assigned, list) else None,
                        )
                    )
                else:
                    indep_items.append(("", item, None))
        else:
            return json.dumps({"status": "error", "message": "independent_mcp_servers_json must be a JSON list or object."})

        for fb_id, entry_obj, assigned in indep_items:
            try:
                spec = _resolve_mcp_entry(entry_obj, fallback_id=fb_id)
            except Exception as exc:
                return json.dumps({"status": "error", "message": f"Invalid independent MCP entry: {exc}"})
            resolved_by_id[spec.id] = spec
            if spec.id not in requested_mcps:
                requested_mcps.append(spec.id)
            if assigned is not None:
                explicit_assigned_agents[spec.id] = [str(a).strip() for a in assigned if str(a).strip()]

    resolved_mcps: List[MCPServerSpec] = list(resolved_by_id.values())

    # Model resolution based on harness
    default_orch_models = {
        "antigravity": "gemini-4-argon-medium",
        "claude_code": "claude-3-5-sonnet-20241022",
        "opencode": "deepseek-v4.1-flash-free",
    }
    default_subagent_models = {
        "antigravity": "gemini-4-argon-high",
        "claude_code": "claude-3-5-sonnet-20241022",
        "opencode": "big-pickle",
    }
    default_verifier_models = {
        "antigravity": "gemini-4-neon-high",
        "claude_code": "claude-3-5-sonnet-20241022",
        "opencode": "deepseek-v4.1-flash-free",
    }

    # Generate specialized subagents based on description and MCPs
    subagents: List[SubagentSpec] = []
    edges: List[TopologyEdge] = []

    # Domain heuristic to tailor roles
    is_financial = any(m in requested_mcps for m in ["sqlite", "yahoofinance"]) or "financial" in description.lower()
    is_tdd = "tdd" in description.lower() or "test-driven" in description.lower() or "user story" in description.lower()
    is_security = "security" in description.lower() or "bugfix" in description.lower() or "triage" in description.lower() or "code-graph" in requested_mcps

    if is_financial:
        subagents = [
            SubagentSpec(
                id="market_data_collector",
                name="Market Data & News Ingestion Analyst",
                role="Uses yahoofinance and sqlite MCPs to fetch ticker history, earnings reports, and historical news.",
                model="coding",
                harness_models={target_harness: default_subagent_models.get(target_harness, "default")},
                system_prompt="Fetch stock price history, company metrics, and recent news articles via Yahoo Finance and SQLite MCP tools. Never fabricate financial data.",
                tools=["read", "grep", "glob"],
                mcp_servers=[m for m in requested_mcps if m in ["sqlite", "yahoofinance"]],
                permissions={"allow_shell": False, "allow_write": True, "allow_network": True},
                max_turns=15,
            ),
            SubagentSpec(
                id="correlation_analyst",
                name="Financial Correlation & Anomaly Analyst",
                role="Correlates historical price movements with news sentiment and macro events, storing findings in SQLite.",
                model="reasoning",
                harness_models={target_harness: default_verifier_models.get(target_harness, "default")},
                system_prompt="Analyze ingested financial data for anomalies and correlations with published news. Formulate structured insight tables and charts.",
                tools=["read", "write", "edit", "grep"],
                mcp_servers=[m for m in requested_mcps if m in ["sqlite"]],
                permissions={"allow_shell": False, "allow_write": True, "allow_network": False},
                max_turns=20,
            ),
            SubagentSpec(
                id="report_qa_auditor",
                name="Financial Report QA & Verification Auditor",
                role="Verifies calculations, source citations, and outputs against deterministic accuracy checks.",
                model="reasoning",
                harness_models={target_harness: default_verifier_models.get(target_harness, "default")},
                system_prompt="Audit all generated financial findings. Verify numbers against SQLite queries and confirm zero hallucinated tickers.",
                tools=["read", "bash"],
                mcp_servers=[m for m in requested_mcps if m in ["sqlite"]],
                permissions={"allow_shell": True, "allow_write": False, "allow_network": False},
                max_turns=12,
            ),
        ]
    elif is_tdd:
        subagents = [
            SubagentSpec(
                id="test_suite_author",
                name="TDD Test Suite Author (Red Phase)",
                role="Reads user stories and acceptance criteria, then drafts comprehensive pytest suites before implementation begins.",
                model="coding",
                harness_models={target_harness: default_subagent_models.get(target_harness, "default")},
                system_prompt="Write comprehensive, failing unit and integration tests based on the user story acceptance criteria. Strictly follow TDD Red Phase.",
                tools=["read", "write", "edit", "grep", "glob"],
                mcp_servers=[m for m in requested_mcps if m != "stitch"],
                permissions={"allow_shell": False, "allow_write": True, "allow_network": False},
                max_turns=15,
            ),
            SubagentSpec(
                id="feature_developer",
                name="Feature Implementation Developer (Green Phase)",
                role="Implements minimal clean code to make all test cases pass without modifying the tests.",
                model="coding",
                harness_models={target_harness: default_subagent_models.get(target_harness, "default")},
                system_prompt="Implement the requested functions and classes to pass all authored tests. Do not touch test files.",
                tools=["read", "write", "edit", "grep", "glob"],
                mcp_servers=[m for m in requested_mcps if m != "stitch"],
                permissions={"allow_shell": False, "allow_write": True, "allow_network": False},
                max_turns=25,
            ),
            SubagentSpec(
                id="refactor_and_verifier",
                name="TDD Refactorer & Coverage Verifier (Refactor Phase)",
                role="Runs pytest suites, audits code coverage, refactors code for cleanliness, and validates final pass verdict.",
                model="reasoning",
                harness_models={target_harness: default_verifier_models.get(target_harness, "default")},
                system_prompt="Run pytest -v inside the sandbox, verify 100% test pass rate and high coverage, and refactor for maintainability.",
                tools=["read", "write", "edit", "bash"],
                mcp_servers=[m for m in requested_mcps],
                permissions={"allow_shell": True, "allow_write": True, "allow_network": False},
                max_turns=15,
            ),
        ]
    elif is_security:
        subagents = [
            SubagentSpec(
                id="code_graph_architect",
                name="Codebase AST & Impact Auditor",
                role="Uses code-graph MCP to inspect AST nodes, call graphs, and dead code to locate vulnerable entrypoints.",
                model="reasoning",
                harness_models={target_harness: default_verifier_models.get(target_harness, "default")},
                system_prompt="Inspect the codebase using code-graph MCP tools. Map function call trees, data flow, and identify vulnerability blast radius.",
                tools=["read", "grep", "glob"],
                mcp_servers=[m for m in requested_mcps if m == "code-graph"],
                permissions={"allow_shell": False, "allow_write": False, "allow_network": False},
                max_turns=15,
            ),
            SubagentSpec(
                id="security_patch_engineer",
                name="Security Patch & Bugfix Engineer",
                role="Applies targeted, least-intrusive patches to fix identified security vulnerabilities and bugs.",
                model="coding",
                harness_models={target_harness: default_subagent_models.get(target_harness, "default")},
                system_prompt="Implement precise security patches and bugfixes. Ensure no regressions in existing functionality.",
                tools=["read", "write", "edit", "grep", "glob"],
                mcp_servers=[m for m in requested_mcps if m == "code-graph"],
                permissions={"allow_shell": False, "allow_write": True, "allow_network": False},
                max_turns=20,
            ),
            SubagentSpec(
                id="regression_security_verifier",
                name="Regression & Static Audit Verifier",
                role="Executes pytest suites, AST validation, and security regression checks to ensure zero vulnerabilities remain.",
                model="reasoning",
                harness_models={target_harness: default_verifier_models.get(target_harness, "default")},
                system_prompt="Run pytest -v, execute AST static checks, and verify that the security issue is resolved with zero side effects.",
                tools=["read", "bash"],
                mcp_servers=[m for m in requested_mcps if m == "code-graph"],
                permissions={"allow_shell": True, "allow_write": False, "allow_network": False},
                max_turns=12,
            ),
        ]
    else:
        # General multi-agent builder
        subagents = [
            SubagentSpec(
                id="specialist_investigator",
                name="Domain Specialist & Investigator",
                role="Explores requirements, analyzes inputs, and utilizes assigned MCP servers.",
                model="coding",
                harness_models={target_harness: default_subagent_models.get(target_harness, "default")},
                system_prompt="Investigate inputs and utilize assigned MCP tools to formulate the core plan.",
                tools=["read", "grep", "glob"],
                mcp_servers=requested_mcps,
                permissions={"allow_shell": False, "allow_write": True, "allow_network": False},
                max_turns=15,
            ),
            SubagentSpec(
                id="implementation_specialist",
                name="Implementation Specialist",
                role="Executes the planned changes with write access.",
                model="coding",
                harness_models={target_harness: default_subagent_models.get(target_harness, "default")},
                system_prompt="Implement deliverables accurately according to the plan.",
                tools=["read", "write", "edit", "grep", "glob"],
                mcp_servers=requested_mcps,
                permissions={"allow_shell": False, "allow_write": True, "allow_network": False},
                max_turns=20,
            ),
            SubagentSpec(
                id="quality_verifier",
                name="Quality & Test Verifier",
                role="Validates outputs and runs verification checks.",
                model="reasoning",
                harness_models={target_harness: default_verifier_models.get(target_harness, "default")},
                system_prompt="Audit deliverables and execute verification tests to ensure quality.",
                tools=["read", "bash"],
                mcp_servers=requested_mcps,
                permissions={"allow_shell": True, "allow_write": False, "allow_network": False},
                max_turns=12,
            ),
        ]

    # Build orchestrator
    orchestrator = OrchestratorSpec(
        id=f"{clean_id.replace('-', '_')}_orchestrator",
        name=f"{display_name} Lead Orchestrator",
        role=f"Leads and coordinates the {display_name} pipeline across subagents.",
        model="default",
        harness_models={target_harness: default_orch_models.get(target_harness, "default")},
        system_prompt=(
            f"You are the Lead Orchestrator for {display_name}.\n"
            f"Description: {description}\n"
            f"Delegate in strict sequence to your specialist subagents:\n"
            + "\n".join(f"{i+1}. Delegate to `{sa.id}`: {sa.role}" for i, sa in enumerate(subagents))
            + "\nEnsure all deliverables pass verification checks before declaring completion."
        ),
        tools=["read", "grep", "glob", "subagent"],
        mcp_servers=requested_mcps[:1] if requested_mcps else [],
        permissions={"allow_shell": False, "allow_write": False, "allow_network": False},
        budgets={"max_turns": 40, "max_cost_usd": 3.0, "timeout_seconds": 600},
    )

    # Apply any explicit assigned_agents overrides from independent_mcp_servers_json
    if explicit_assigned_agents:
        all_created_agents = [orchestrator, *subagents]
        for mid, raw_targets in explicit_assigned_agents.items():
            resolved_targets = {
                orchestrator.id if t == "orchestrator" else t
                for t in raw_targets
            }
            for ag in all_created_agents:
                if ag.id in resolved_targets:
                    if mid not in ag.mcp_servers:
                        ag.mcp_servers.append(mid)
                else:
                    ag.mcp_servers = [x for x in ag.mcp_servers if x != mid]

    # Populate embedded_mcp_servers on matching agents (deduped, NEVER added to visual_layout)
    if embedded_mcp_servers_json.strip():
        try:
            raw_emb = json_loads_sanitized(embedded_mcp_servers_json)
        except Exception as exc:
            return json.dumps({"status": "error", "message": f"Invalid embedded_mcp_servers_json: {exc}"})

        agent_lookup: Dict[str, Any] = {
            "orchestrator": orchestrator,
            orchestrator.id: orchestrator,
            **{sa.id: sa for sa in subagents},
        }
        emb_pairs: List[tuple[str, Any]] = []
        if isinstance(raw_emb, dict):
            for ag_key, val in raw_emb.items():
                items = val if isinstance(val, list) else [val]
                for it in items:
                    if isinstance(it, dict) and isinstance(it.get("mcpServers"), dict):
                        for mk, mv in it["mcpServers"].items():
                            emb_pairs.append((str(ag_key).strip(), {str(mk).strip(): mv}))
                    else:
                        emb_pairs.append((str(ag_key).strip(), it))
        elif isinstance(raw_emb, list):
            for item in raw_emb:
                if not isinstance(item, dict):
                    return json.dumps({"status": "error", "message": "Each item in embedded_mcp_servers_json list must be an object."})
                ag_key = str(item.get("agent_id") or item.get("owner_agent_id") or "").strip()
                if not ag_key:
                    return json.dumps({"status": "error", "message": "Each item in embedded_mcp_servers_json list must specify 'agent_id'."})
                if "mcp_server" in item:
                    emb_pairs.append((ag_key, item["mcp_server"]))
                elif "config" in item and isinstance(item["config"], dict):
                    cfg_copy = dict(item["config"])
                    if "id" not in cfg_copy and item.get("id"):
                        cfg_copy["id"] = item["id"]
                    emb_pairs.append((ag_key, cfg_copy))
                elif isinstance(item.get("mcpServers"), dict):
                    for mk, mv in item["mcpServers"].items():
                        emb_pairs.append((ag_key, {str(mk).strip(): mv}))
                else:
                    cleaned_item = {k: v for k, v in item.items() if k not in ("agent_id", "owner_agent_id")}
                    if "id" not in cleaned_item and item.get("mcp_id"):
                        cleaned_item["id"] = item["mcp_id"]
                    emb_pairs.append((ag_key, cleaned_item))
        else:
            return json.dumps({"status": "error", "message": "embedded_mcp_servers_json must be a JSON object or list."})

        for ag_key, raw_spec in emb_pairs:
            target_ag = agent_lookup.get(ag_key)
            if target_ag is None:
                continue
            try:
                spec = _resolve_mcp_entry(raw_spec)
            except Exception as exc:
                return json.dumps({"status": "error", "message": f"Invalid embedded MCP entry for '{ag_key}': {exc}"})
            if all(existing.id != spec.id for existing in target_ag.embedded_mcp_servers):
                target_ag.embedded_mcp_servers.append(spec)

    # Build topology edges
    edges.append(
        TopologyEdge(
            id=f"edge_orch_to_{subagents[0].id}",
            source=orchestrator.id,
            target=subagents[0].id,
            condition="Step 1: Ingest and analyze domain requirements",
            order=1,
            required=True,
            max_loops=1,
        )
    )
    for i in range(len(subagents) - 1):
        edges.append(
            TopologyEdge(
                id=f"edge_{subagents[i].id}_to_{subagents[i+1].id}",
                source=subagents[i].id,
                target=subagents[i+1].id,
                condition=f"Step {i+2}: Handoff to {subagents[i+1].name}",
                order=i + 2,
                required=True,
                max_loops=1,
            )
        )
    # Loop back edge if generator-verifier-loop
    if topology_pattern == "generator-verifier-loop" and len(subagents) >= 2:
        edges.append(
            TopologyEdge(
                id=f"edge_loopback_{subagents[-1].id}_to_{subagents[-2].id}",
                source=subagents[-1].id,
                target=subagents[-2].id,
                condition="Conditional: If verifier reports FAIL, loop back for revision (max 3 loops)",
                order=len(subagents) + 1,
                required=False,
                max_loops=3,
            )
        )

    # Construct AgentArchitecture
    valid_topology_patterns = [
        "solo",
        "sequential-pipeline",
        "generator-verifier-loop",
        "parallel-swarm",
        "router-dispatcher",
        "hierarchical-custom",
    ]
    pattern_val = topology_pattern if topology_pattern in valid_topology_patterns else "generator-verifier-loop"

    layout_nodes: Dict[str, NodePosition] = {
        orchestrator.id: NodePosition(x=380.0, y=40.0),
    }
    agent_ids = {orchestrator.id}
    for idx, sa in enumerate(subagents):
        layout_nodes[sa.id] = NodePosition(x=100.0 + idx * 290.0, y=260.0)
        agent_ids.add(sa.id)
    for idx, srv in enumerate(resolved_mcps):
        layout_key = f"mcp:{srv.id}" if srv.id in agent_ids else srv.id
        layout_nodes[layout_key] = NodePosition(x=680.0, y=300.0 + idx * 140.0)

    blueprint = AgentArchitecture(
        api_version="harnessforge/v1",
        kind="AgentArchitecture",
        metadata=BlueprintMetadata(
            id=clean_id,
            name=display_name,
            version="1.0.0",
            description=description,
            tags=[target_harness, "mcp", pattern_val],
        ),
        orchestrator=orchestrator,
        subagents=subagents,
        skills=[],
        commands=[],
        hooks=[],
        mcp_servers=resolved_mcps,
        topology=TopologySpec(
            pattern=pattern_val,
            enforcement_mode="dual",
            entry_node=orchestrator.id,
            edges=edges,
        ),
        visual_layout=VisualLayout(nodes=layout_nodes),
    )

    blueprint.normalize_topology_edges()
    yaml_str = blueprint_to_yaml(blueprint)

    return json.dumps(
        {
            "status": "success",
            "blueprint_id": clean_id,
            "name": display_name,
            "orchestrator_id": orchestrator.id,
            "subagents": [sa.id for sa in subagents],
            **_summarize_blueprint_mcps(blueprint),
            "yaml": yaml_str,
        },
        indent=2,
    )


@mcp_server.tool()
def validate_and_save_blueprint(blueprint_yaml: str) -> str:
    """Validate a blueprint YAML string against the HarnessForge schema and save it to disk.

    Args:
        blueprint_yaml: The raw YAML string of the AgentArchitecture blueprint.

    Returns:
        JSON string confirming validation, saved file path, and blueprint summary.
    """
    _ensure_backend_ready()
    try:
        bp = yaml_to_blueprint(blueprint_yaml)
    except Exception as exc:
        return json.dumps({"status": "error", "message": f"Schema validation failed: {exc}"})

    saved_bp, clean_yaml, target_path = save_blueprint(bp)
    return json.dumps(
        {
            "status": "success",
            "blueprint_id": saved_bp.metadata.id,
            "name": saved_bp.metadata.name,
            "file_path": str(target_path),
            "subagents_count": len(saved_bp.subagents),
            **_summarize_blueprint_mcps(saved_bp),
        },
        indent=2,
    )


@mcp_server.tool()
def upsert_blueprint_mcp_server(
    blueprint_id: str,
    mcp_id: str,
    scope: str = "independent",
    owner_agent_id: str = "",
    assigned_agents_json: str = "",
    config_json: str = "{}",
) -> str:
    """Add or update an independent (shared) or per-agent embedded MCP server in a saved blueprint.

    Args:
        blueprint_id: Blueprint ID to modify.
        mcp_id: MCP server identifier to create or update.
        scope: Ownership scope ('independent' for shared blueprint-level, or 'embedded' for private agent-level).
        owner_agent_id: Required target agent ID when scope='embedded' (supports 'orchestrator' alias).
        assigned_agents_json: Optional JSON array of agent IDs bound to this independent MCP (when scope='independent').
        config_json: JSON object specifying MCP server configuration (supports stdio/sse/http or {"mcpServers": {...}} wrapper; '{}' resolves from catalog or preserves existing config).

    Returns:
        JSON string with updated blueprint MCP summary and YAML.
    """
    _ensure_backend_ready()
    found = get_blueprint(blueprint_id)
    if not found:
        return json.dumps({"status": "error", "message": f"Blueprint `{blueprint_id}` not found."})
    bp, _, _ = found

    clean_mcp_id = (mcp_id or "").strip()
    if not clean_mcp_id:
        return json.dumps({"status": "error", "message": "mcp_id must be non-empty."})

    clean_scope = (scope or "").strip().lower()
    if clean_scope not in ("independent", "embedded"):
        return json.dumps({"status": "error", "message": f"Invalid scope `{scope}`. Must be 'independent' or 'embedded'."})

    raw_cfg_text = (config_json or "").strip() or "{}"
    try:
        cfg_obj = json_loads_sanitized(raw_cfg_text)
    except Exception as exc:
        return json.dumps({"status": "error", "message": f"Invalid config_json: {exc}"})
    if not isinstance(cfg_obj, dict):
        return json.dumps({"status": "error", "message": "config_json must decode to a JSON object."})

    if clean_scope == "embedded":
        clean_owner = (owner_agent_id or "").strip()
        if not clean_owner:
            return json.dumps({"status": "error", "message": "owner_agent_id is required when scope='embedded'."})
        owner_agent = _find_agent_in_blueprint(bp, clean_owner)
        if owner_agent is None:
            return json.dumps({"status": "error", "message": f"Agent `{clean_owner}` not found in blueprint `{blueprint_id}`."})

        existing_idx = next(
            (i for i, srv in enumerate(owner_agent.embedded_mcp_servers) if srv.id == clean_mcp_id),
            None,
        )
        if not cfg_obj and existing_idx is not None:
            spec = owner_agent.embedded_mcp_servers[existing_idx]
        else:
            try:
                spec = _resolve_mcp_entry(cfg_obj, fallback_id=clean_mcp_id)
            except Exception as exc:
                return json.dumps({"status": "error", "message": f"Failed to resolve MCP config: {exc}"})
            if spec.id != clean_mcp_id:
                spec = spec.model_copy(update={"id": clean_mcp_id})

        if existing_idx is not None:
            owner_agent.embedded_mcp_servers[existing_idx] = spec
            action = "updated"
        else:
            owner_agent.embedded_mcp_servers.append(spec)
            action = "created"

        saved_bp, clean_yaml, _ = save_blueprint(bp)
        return json.dumps(
            {
                "status": "success",
                "blueprint_id": saved_bp.metadata.id,
                "mcp_id": clean_mcp_id,
                "scope": "embedded",
                "owner_agent_id": owner_agent.id,
                "action": action,
                "yaml": clean_yaml,
                **_summarize_blueprint_mcps(saved_bp),
            },
            indent=2,
        )

    # scope == "independent"
    existing_indep_idx = next(
        (i for i, srv in enumerate(bp.mcp_servers) if srv.id == clean_mcp_id),
        None,
    )
    if not cfg_obj and existing_indep_idx is not None:
        spec = bp.mcp_servers[existing_indep_idx]
    else:
        try:
            spec = _resolve_mcp_entry(cfg_obj, fallback_id=clean_mcp_id)
        except Exception as exc:
            return json.dumps({"status": "error", "message": f"Failed to resolve MCP config: {exc}"})
        if spec.id != clean_mcp_id:
            spec = spec.model_copy(update={"id": clean_mcp_id})

    if assigned_agents_json.strip():
        try:
            raw_assigned = json_loads_sanitized(assigned_agents_json)
        except Exception as exc:
            return json.dumps({"status": "error", "message": f"Invalid assigned_agents_json: {exc}"})
        if not isinstance(raw_assigned, list):
            return json.dumps({"status": "error", "message": "assigned_agents_json must be a JSON array of agent IDs."})
        target_agent_ids: set[str] = set()
        for raw_aid in raw_assigned:
            ag = _find_agent_in_blueprint(bp, str(raw_aid))
            if ag is None:
                return json.dumps({"status": "error", "message": f"Assigned agent `{raw_aid}` not found in blueprint `{blueprint_id}`."})
            target_agent_ids.add(ag.id)

        for ag in [bp.orchestrator, *bp.subagents]:
            if ag.id in target_agent_ids:
                if clean_mcp_id not in ag.mcp_servers:
                    ag.mcp_servers.append(clean_mcp_id)
            else:
                ag.mcp_servers = [m for m in ag.mcp_servers if m != clean_mcp_id]

    if existing_indep_idx is not None:
        bp.mcp_servers[existing_indep_idx] = spec
        action = "updated"
    else:
        bp.mcp_servers.append(spec)
        action = "created"

    _place_independent_mcp_layout_node(bp, clean_mcp_id)
    saved_bp, clean_yaml, _ = save_blueprint(bp)
    return json.dumps(
        {
            "status": "success",
            "blueprint_id": saved_bp.metadata.id,
            "mcp_id": clean_mcp_id,
            "scope": "independent",
            "action": action,
            "yaml": clean_yaml,
            **_summarize_blueprint_mcps(saved_bp),
        },
        indent=2,
    )


@mcp_server.tool()
def convert_blueprint_mcp_scope(
    blueprint_id: str,
    mcp_id: str,
    target_scope: str,
    agent_id: str = "",
    keep_shared_copy: bool = False,
) -> str:
    """Convert an MCP server between private embedded scope and shared independent scope in a saved blueprint.

    Args:
        blueprint_id: Blueprint ID to modify.
        mcp_id: MCP server ID to convert.
        target_scope: Target ownership scope ('independent' or 'embedded').
        agent_id: Agent ID owning/receiving the embedded MCP (optional if unambiguous; supports 'orchestrator' alias).
        keep_shared_copy: When converting independent -> embedded, detach & clone onto agent_id while preserving the shared server for other agents.

    Returns:
        JSON string describing the conversion result, resulting ID, MCP summary, and YAML.
    """
    _ensure_backend_ready()
    found = get_blueprint(blueprint_id)
    if not found:
        return json.dumps({"status": "error", "message": f"Blueprint `{blueprint_id}` not found."})
    bp, _, _ = found

    clean_mcp_id = (mcp_id or "").strip()
    if not clean_mcp_id:
        return json.dumps({"status": "error", "message": "mcp_id must be non-empty."})

    clean_target = (target_scope or "").strip().lower()
    if clean_target not in ("independent", "embedded"):
        return json.dumps({"status": "error", "message": f"Invalid target_scope `{target_scope}`. Must be 'independent' or 'embedded'."})

    clean_agent_id = (agent_id or "").strip()
    all_agents = [bp.orchestrator, *bp.subagents]

    if clean_target == "independent":
        # embedded -> independent
        if clean_agent_id:
            source_agent = _find_agent_in_blueprint(bp, clean_agent_id)
            if source_agent is None:
                return json.dumps({"status": "error", "message": f"Agent `{clean_agent_id}` not found in blueprint `{blueprint_id}`."})
            emb_idx = next(
                (i for i, s in enumerate(source_agent.embedded_mcp_servers) if s.id == clean_mcp_id),
                None,
            )
            if emb_idx is None:
                return json.dumps({"status": "error", "message": f"Embedded MCP `{clean_mcp_id}` not found on agent `{source_agent.id}`."})
        else:
            matches = [
                (ag, idx)
                for ag in all_agents
                for idx, s in enumerate(ag.embedded_mcp_servers)
                if s.id == clean_mcp_id
            ]
            if not matches:
                return json.dumps({"status": "error", "message": f"Embedded MCP `{clean_mcp_id}` not found on any agent in `{blueprint_id}`."})
            if len(matches) > 1:
                owner_ids = [m[0].id for m in matches]
                return json.dumps(
                    {
                        "status": "error",
                        "message": f"Embedded MCP `{clean_mcp_id}` exists on multiple agents ({owner_ids}); specify agent_id.",
                    }
                )
            source_agent, emb_idx = matches[0]

        spec = source_agent.embedded_mcp_servers.pop(emb_idx)
        existing_indep_ids = {s.id for s in bp.mcp_servers}
        promoted_id = clean_mcp_id
        if promoted_id in existing_indep_ids:
            base_id = f"{source_agent.id}__{clean_mcp_id}"
            promoted_id = base_id
            suffix = 2
            while promoted_id in existing_indep_ids:
                promoted_id = f"{base_id}_{suffix}"
                suffix += 1
        promoted_spec = spec.model_copy(deep=True, update={"id": promoted_id})
        bp.mcp_servers.append(promoted_spec)
        if promoted_id not in source_agent.mcp_servers:
            source_agent.mcp_servers.append(promoted_id)
        _place_independent_mcp_layout_node(bp, promoted_id, near_agent_id=source_agent.id)

        saved_bp, clean_yaml, _ = save_blueprint(bp)
        return json.dumps(
            {
                "status": "success",
                "blueprint_id": saved_bp.metadata.id,
                "raw_id": clean_mcp_id,
                "promoted_id": promoted_id,
                "was_disambiguated": promoted_id != clean_mcp_id,
                "target_scope": "independent",
                "agent_id": source_agent.id,
                "yaml": clean_yaml,
                **_summarize_blueprint_mcps(saved_bp),
            },
            indent=2,
        )

    # independent -> embedded
    indep_idx = next((i for i, s in enumerate(bp.mcp_servers) if s.id == clean_mcp_id), None)
    if indep_idx is None:
        return json.dumps({"status": "error", "message": f"Independent MCP `{clean_mcp_id}` not found in blueprint `{blueprint_id}`."})
    spec = bp.mcp_servers[indep_idx]
    bound_agents = [ag for ag in all_agents if clean_mcp_id in ag.mcp_servers]

    if clean_agent_id:
        target_agent = _find_agent_in_blueprint(bp, clean_agent_id)
        if target_agent is None:
            return json.dumps({"status": "error", "message": f"Agent `{clean_agent_id}` not found in blueprint `{blueprint_id}`."})
    else:
        if len(bound_agents) == 1:
            target_agent = bound_agents[0]
        elif not bound_agents:
            return json.dumps(
                {
                    "status": "error",
                    "message": f"Independent MCP `{clean_mcp_id}` is not bound to any agent; specify agent_id to embed it.",
                }
            )
        else:
            return json.dumps(
                {
                    "status": "error",
                    "message": (
                        f"Independent MCP `{clean_mcp_id}` is shared across multiple agents "
                        f"({[a.id for a in bound_agents]}); specify agent_id and set keep_shared_copy=True to detach & clone."
                    ),
                }
            )

    if not keep_shared_copy:
        if len(bound_agents) > 1:
            return json.dumps(
                {
                    "status": "error",
                    "message": (
                        f"Cannot move shared MCP `{clean_mcp_id}` (bound to {len(bound_agents)} agents: "
                        f"{[a.id for a in bound_agents]}) into `{target_agent.id}` when keep_shared_copy=False."
                    ),
                }
            )
        bp.mcp_servers.pop(indep_idx)
        for ag in all_agents:
            ag.mcp_servers = [m for m in ag.mcp_servers if m != clean_mcp_id]
        _remove_independent_mcp_layout_node(bp, clean_mcp_id)
    else:
        target_agent.mcp_servers = [m for m in target_agent.mcp_servers if m != clean_mcp_id]

    cloned_spec = spec.model_copy(deep=True)
    existing_target_emb_idx = next(
        (i for i, s in enumerate(target_agent.embedded_mcp_servers) if s.id == clean_mcp_id),
        None,
    )
    if existing_target_emb_idx is not None:
        target_agent.embedded_mcp_servers[existing_target_emb_idx] = cloned_spec
    else:
        target_agent.embedded_mcp_servers.append(cloned_spec)

    saved_bp, clean_yaml, _ = save_blueprint(bp)
    return json.dumps(
        {
            "status": "success",
            "blueprint_id": saved_bp.metadata.id,
            "mcp_id": clean_mcp_id,
            "target_scope": "embedded",
            "agent_id": target_agent.id,
            "kept_shared_copy": keep_shared_copy,
            "yaml": clean_yaml,
            **_summarize_blueprint_mcps(saved_bp),
        },
        indent=2,
    )


@mcp_server.tool()
def remove_blueprint_mcp_server(
    blueprint_id: str,
    mcp_id: str,
    scope: str = "auto",
    agent_id: str = "",
    detach_only: bool = False,
) -> str:
    """Remove or detach an independent or embedded MCP server from a saved blueprint.

    Args:
        blueprint_id: Blueprint ID to modify.
        mcp_id: MCP server ID to remove or detach.
        scope: Target scope ('auto', 'independent', or 'embedded').
        agent_id: Optional agent ID (required when disambiguating shared embedded IDs or detaching from a single agent).
        detach_only: When True for independent MCPs, unbind from agent(s) without deleting the shared server definition.

    Returns:
        JSON string confirming removal/detachment with updated MCP summary and YAML.
    """
    _ensure_backend_ready()
    found = get_blueprint(blueprint_id)
    if not found:
        return json.dumps({"status": "error", "message": f"Blueprint `{blueprint_id}` not found."})
    bp, _, _ = found

    clean_mcp_id = (mcp_id or "").strip()
    if not clean_mcp_id:
        return json.dumps({"status": "error", "message": "mcp_id must be non-empty."})

    clean_scope = (scope or "auto").strip().lower()
    if clean_scope not in ("auto", "independent", "embedded"):
        return json.dumps({"status": "error", "message": f"Invalid scope `{scope}`. Must be 'auto', 'independent', or 'embedded'."})

    clean_agent_id = (agent_id or "").strip()
    target_agent = None
    if clean_agent_id:
        target_agent = _find_agent_in_blueprint(bp, clean_agent_id)
        if target_agent is None:
            return json.dumps({"status": "error", "message": f"Agent `{clean_agent_id}` not found in blueprint `{blueprint_id}`."})

    all_agents = [bp.orchestrator, *bp.subagents]
    in_indep = any(s.id == clean_mcp_id for s in bp.mcp_servers)
    emb_owners = [ag for ag in all_agents if any(s.id == clean_mcp_id for s in ag.embedded_mcp_servers)]

    if clean_scope == "auto":
        if target_agent is not None:
            has_emb = any(s.id == clean_mcp_id for s in target_agent.embedded_mcp_servers)
            has_shared_binding = clean_mcp_id in target_agent.mcp_servers
            if detach_only:
                if not has_shared_binding and not in_indep:
                    return json.dumps({"status": "error", "message": f"Independent MCP `{clean_mcp_id}` not found on agent `{target_agent.id}`."})
                effective_scope = "independent"
            elif has_emb and has_shared_binding:
                return json.dumps(
                    {
                        "status": "error",
                        "message": f"MCP `{clean_mcp_id}` exists in both embedded and shared bindings on `{target_agent.id}`; specify scope.",
                    }
                )
            elif has_emb:
                effective_scope = "embedded"
            elif has_shared_binding or in_indep:
                effective_scope = "independent"
            else:
                return json.dumps({"status": "error", "message": f"MCP `{clean_mcp_id}` not found on agent `{target_agent.id}`."})
        else:
            if in_indep and emb_owners:
                if detach_only:
                    effective_scope = "independent"
                else:
                    return json.dumps(
                        {
                            "status": "error",
                            "message": f"MCP `{clean_mcp_id}` exists in both independent and embedded scopes; specify scope.",
                        }
                    )
            elif in_indep:
                effective_scope = "independent"
            elif emb_owners:
                effective_scope = "embedded"
            else:
                return json.dumps({"status": "error", "message": f"MCP `{clean_mcp_id}` not found in blueprint `{blueprint_id}`."})
    else:
        effective_scope = clean_scope

    if effective_scope == "embedded":
        if detach_only:
            return json.dumps(
                {
                    "status": "error",
                    "message": "detach_only=True is only valid for independent MCPs; omit detach_only to remove an embedded MCP.",
                }
            )
        if target_agent is not None:
            owner = target_agent
            before_len = len(owner.embedded_mcp_servers)
            owner.embedded_mcp_servers = [s for s in owner.embedded_mcp_servers if s.id != clean_mcp_id]
            if len(owner.embedded_mcp_servers) == before_len:
                return json.dumps({"status": "error", "message": f"Embedded MCP `{clean_mcp_id}` not found on agent `{owner.id}`."})
        else:
            if not emb_owners:
                return json.dumps({"status": "error", "message": f"Embedded MCP `{clean_mcp_id}` not found on any agent."})
            if len(emb_owners) > 1:
                return json.dumps(
                    {
                        "status": "error",
                        "message": f"Embedded MCP `{clean_mcp_id}` exists on multiple agents ({[a.id for a in emb_owners]}); specify agent_id.",
                    }
                )
            owner = emb_owners[0]
            owner.embedded_mcp_servers = [s for s in owner.embedded_mcp_servers if s.id != clean_mcp_id]

        saved_bp, clean_yaml, _ = save_blueprint(bp)
        return json.dumps(
            {
                "status": "success",
                "blueprint_id": saved_bp.metadata.id,
                "mcp_id": clean_mcp_id,
                "scope": "embedded",
                "owner_agent_id": owner.id,
                "detached_only": False,
                "yaml": clean_yaml,
                **_summarize_blueprint_mcps(saved_bp),
            },
            indent=2,
        )

    # effective_scope == "independent"
    if not in_indep:
        return json.dumps({"status": "error", "message": f"Independent MCP `{clean_mcp_id}` not found in blueprint `{blueprint_id}`."})

    if detach_only:
        if target_agent is not None:
            if clean_mcp_id not in target_agent.mcp_servers:
                return json.dumps(
                    {
                        "status": "error",
                        "message": f"Independent MCP `{clean_mcp_id}` is not attached to agent `{target_agent.id}`.",
                    }
                )
            target_agent.mcp_servers = [m for m in target_agent.mcp_servers if m != clean_mcp_id]
        else:
            for ag in all_agents:
                ag.mcp_servers = [m for m in ag.mcp_servers if m != clean_mcp_id]
    else:
        bp.mcp_servers = [s for s in bp.mcp_servers if s.id != clean_mcp_id]
        for ag in all_agents:
            ag.mcp_servers = [m for m in ag.mcp_servers if m != clean_mcp_id]
        _remove_independent_mcp_layout_node(bp, clean_mcp_id)

    saved_bp, clean_yaml, _ = save_blueprint(bp)
    return json.dumps(
        {
            "status": "success",
            "blueprint_id": saved_bp.metadata.id,
            "mcp_id": clean_mcp_id,
            "scope": "independent",
            "detached_only": detach_only,
            "yaml": clean_yaml,
            **_summarize_blueprint_mcps(saved_bp),
        },
        indent=2,
    )


@mcp_server.tool()
def compile_and_deploy_system(
    blueprint_id: str,
    harness: str = "antigravity",
    target_workspace_dir: str = "",
    external_docs_dir: str = "",
) -> str:
    """Compile an agent architecture and deploy native files directly to a target workspace.

    Generates all native agent prompts, skills, commands, rules, telemetry hooks, and mcp.json
    for Claude Code, Antigravity, or OpenCode.

    Args:
        blueprint_id: Blueprint ID (e.g. 'mcp-antigravity-fullstack-studio').
        harness: Target harness ('antigravity', 'claude_code', or 'opencode').
        target_workspace_dir: Directory where the system should be deployed.
        external_docs_dir: Optional path to external reference documentation directory.

    Returns:
        JSON string listing all generated files, target harness, and deployment status.
    """
    _ensure_backend_ready()
    found = get_blueprint(blueprint_id)
    if not found:
        return json.dumps({"status": "error", "message": f"Blueprint `{blueprint_id}` not found."})
    blueprint, _, _ = found

    valid_harnesses = ["antigravity", "claude_code", "opencode"]
    if harness not in valid_harnesses:
        return json.dumps(
            {"status": "error", "message": f"Invalid harness `{harness}`. Must be one of {valid_harnesses}."}
        )

    out_dir = Path(target_workspace_dir) if target_workspace_dir else ROOT_DIR
    out_dir.mkdir(parents=True, exist_ok=True)

    compilation = compile_architecture(
        blueprint=blueprint,
        harness=harness,  # type: ignore
        workspace_dir=str(out_dir),
    )

    deploy_compiled_files(compilation, out_dir)

    return json.dumps(
        {
            "status": "success",
            "blueprint_id": blueprint.metadata.id,
            "harness": harness,
            "target_workspace": str(out_dir.resolve()),
            "files_count": len(compilation.files),
            "deployed_files": [f.relative_path for f in compilation.files],
            **_summarize_blueprint_mcps(blueprint),
        },
        indent=2,
    )


@mcp_server.tool()
def create_benchmark_task(
    task_id: str,
    name: str,
    description: str,
    prompt: str,
    verifiers_json: str = "[]",
    workspace_source: str = "",
    rubric_dimensions_json: str = "[]",
) -> str:
    """Create a new evaluation benchmark task with deterministic verifiers and LLM judge rubrics.

    Args:
        task_id: Unique task identifier (e.g. 'financial-anomaly-triage').
        name: Human-readable task name.
        description: Summary of what the task evaluates.
        prompt: Initial prompt given to the agent architecture.
        verifiers_json: JSON array of VerificationCheck dicts (e.g. pytest_pass, file_exists, command_exit_code).
        workspace_source: Optional template workspace path for the task sandbox.
        rubric_dimensions_json: Optional JSON array of RubricDimension dicts for LLM Judge.

    Returns:
        JSON string confirming task creation, file path, and verification checks.
    """
    _ensure_backend_ready()
    clean_id = re.sub(r"[^a-z0-9_-]+", "-", task_id.strip().lower()).strip("-")

    # Parse verifiers
    raw_verifiers: List[Dict[str, Any]] = []
    if verifiers_json.strip():
        try:
            raw_verifiers = json_loads_sanitized(verifiers_json)
        except Exception as exc:
            return json.dumps({"status": "error", "message": f"Invalid verifiers_json: {exc}"})

    checks: List[VerificationCheck] = []
    for idx, v in enumerate(raw_verifiers):
        check_id = v.get("id", f"check_{idx+1}")
        check_name = v.get("name", check_id.replace("_", " ").title())
        check_type = v.get("type", "command_exit_code")
        checks.append(
            VerificationCheck(
                id=check_id,
                name=check_name,
                type=check_type,
                command=v.get("command"),
                target_path=v.get("target_path"),
                pattern=v.get("pattern"),
                max_lines=v.get("max_lines"),
                weight=float(v.get("weight", 1.0)),
                required=bool(v.get("required", True)),
                timeout_seconds=int(v.get("timeout_seconds", 60)),
            )
        )

    # Parse rubrics
    raw_rubrics: List[Dict[str, Any]] = []
    if rubric_dimensions_json.strip():
        try:
            raw_rubrics = json_loads_sanitized(rubric_dimensions_json)
        except Exception:
            pass

    dimensions: List[RubricDimension] = [
        RubricDimension(
            id=r.get("id", f"rubric_{i+1}"),
            name=r.get("name", f"Dimension {i+1}"),
            description=r.get("description", ""),
            weight=float(r.get("weight", 1.0)),
        )
        for i, r in enumerate(raw_rubrics)
    ]

    task_spec = TaskSpec(
        api_version="harnessforge/v1",
        kind="TaskSpec",
        id=clean_id,
        name=name.strip(),
        description=description.strip(),
        prompt=prompt.strip(),
        workspace_source=workspace_source.strip() if workspace_source.strip() else "tasks/sample_repos/auth_service",
        verifiers=checks,
        rubric=dimensions,
    )

    saved_task, yaml_str, target_path = save_task(task_spec)
    return json.dumps(
        {
            "status": "success",
            "task_id": saved_task.id,
            "name": saved_task.name,
            "file_path": str(target_path),
            "verifiers_count": len(saved_task.verifiers),
            "rubrics_count": len(saved_task.rubric),
        },
        indent=2,
    )


@mcp_server.tool()
def run_benchmark_task(
    blueprint_id: str,
    task_id: str,
    harness: str = "antigravity",
    mode: str = "simulated_benchmark",
    custom_prompt_override: str = "",
) -> str:
    """Execute a benchmark task on a specific agent architecture.

    Runs in an isolated sandbox or target workspace, records telemetry, and triggers evaluation.

    Args:
        blueprint_id: Architecture blueprint ID.
        task_id: Benchmark task ID.
        harness: Target harness ('antigravity', 'claude_code', or 'opencode').
        mode: Execution mode ('simulated_benchmark', 'headless', 'interactive').
        custom_prompt_override: Optional override for the benchmark task prompt.

    Returns:
        JSON string with run ID, status, and sandbox path.
    """
    _ensure_backend_ready()
    found_bp = get_blueprint(blueprint_id)
    if not found_bp:
        return json.dumps({"status": "error", "message": f"Blueprint `{blueprint_id}` not found."})
    found_task = get_task(task_id)
    if not found_task:
        return json.dumps({"status": "error", "message": f"Task `{task_id}` not found."})

    harness_val = harness if harness in ["antigravity", "claude_code", "opencode"] else "antigravity"
    mode_val = mode if mode in ["simulated_benchmark", "headless", "interactive"] else "simulated_benchmark"

    try:
        run_record = asyncio.run(
            start_execution_run(
                architecture_id=blueprint_id,
                task_id=task_id,
                harness=harness_val,  # type: ignore
                mode=mode_val,  # type: ignore
                custom_prompt_override=custom_prompt_override or None,
            )
        )
        return json.dumps(
            {
                "status": "success",
                "run_id": run_record.id,
                "run_status": run_record.status,
                "harness": run_record.harness,
                "sandbox_path": run_record.sandbox_path,
            },
            indent=2,
        )
    except Exception as exc:
        return json.dumps({"status": "error", "message": f"Execution failed: {exc}"})


@mcp_server.tool()
def evaluate_workspace_deliverables(
    target_workspace_dir: str,
    task_id: str = "",
    external_docs_dir: str = "",
) -> str:
    """Evaluate deliverables generated in a project directory against a benchmark task's verifiers.

    Computes deterministic verifier results (pytest, files, INVEST, markdown sections),
    analyzes telemetry, and returns a 4-layer evaluation scorecard.

    Args:
        target_workspace_dir: The project folder containing the generated deliverables.
        task_id: Optional benchmark task ID containing the test assertions and verifiers.
        external_docs_dir: Optional path to external governance or workshop documentation.

    Returns:
        JSON scorecard including overall composite score, pass/fail status per check, and metrics.
    """
    _ensure_backend_ready()
    from app.api.runs import EvaluateDirectoryRequest, api_evaluate_deployed_directory

    ws_path = Path(target_workspace_dir)
    if not ws_path.exists():
        return json.dumps({"status": "error", "message": f"Directory `{target_workspace_dir}` does not exist."})

    req = EvaluateDirectoryRequest(
        project_directory=str(ws_path),
        task_id=task_id or None,
        external_docs_directory=external_docs_dir or None,
    )

    try:
        run_record = asyncio.run(api_evaluate_deployed_directory(req))
        report = run_record.evaluation
        if not report:
            return json.dumps({"status": "partial", "run_id": run_record.id, "message": "Evaluated without report."})

        return json.dumps(
            {
                "status": "success",
                "run_id": run_record.id,
                "overall_composite_score": report.overall_composite_score,
                "deterministic_score": report.deterministic_score,
                "topology_adherence_pct": report.topology_adherence_pct,
                "efficiency_pct": report.efficiency_pct,
                "judge_score": report.judge_score,
                "verifiers": [
                    {
                        "name": vr.name,
                        "passed": vr.passed,
                        "weight": vr.weight,
                        "output": vr.output.strip() if vr.output else "",
                    }
                    for vr in report.verifier_results
                ],
            },
            indent=2,
        )
    except Exception as exc:
        return json.dumps({"status": "error", "message": f"Evaluation failed: {exc}"})


@mcp_server.tool()
def get_advisor_recommendations(run_id: str) -> str:
    """Get AI Architecture Advisor improvement diagnoses and v2 YAML diff upgrades for an evaluation run.

    Args:
        run_id: The ID of an evaluated run.

    Returns:
        JSON string containing diagnoses, recommendations, and suggested blueprint modifications.
    """
    _ensure_backend_ready()
    try:
        sug = generate_advisor_suggestion(run_id)
        return json.dumps(
            {
                "status": "success",
                "run_id": run_id,
                "proposed_version": sug.proposed_version,
                "summary": sug.summary,
                "diagnoses": [
                    {
                        "target_component": d.target_component,
                        "severity": d.severity,
                        "finding": d.finding,
                        "recommendation": d.recommendation,
                    }
                    for d in sug.diagnoses
                ],
                "proposed_yaml": sug.proposed_yaml,
            },
            indent=2,
        )
    except Exception as exc:
        return json.dumps({"status": "error", "message": f"Failed to generate advisor suggestions: {exc}"})


def main() -> None:
    """CLI Entry point for the HarnessForge FastMCP server."""
    import sys

    transport = "stdio"
    for arg in sys.argv[1:]:
        if arg.startswith("--transport="):
            transport = arg.split("=", 1)[1]
        elif arg == "--sse":
            transport = "sse"

    # Run the FastMCP server
    mcp_server.run(transport=transport)  # type: ignore


if __name__ == "__main__":
    main()
