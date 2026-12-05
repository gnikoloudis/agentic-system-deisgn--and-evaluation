"""MCP Catalog and Auto-Detection Registry for HarnessForge.

Discovers local MCP servers from host environments (mcp.json, settings, etc.)
and provides a curated catalog of standard presets (code-graph, sqlite, yahoofinance, stitch, postgres, etc.).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import ROOT_DIR
from app.schemas.blueprint import MCPServerSpec
from app.utils.unicode import json_loads_sanitized, read_text_sanitized

# Built-in Standard Presets for common agentic workflows
MCP_PRESETS: Dict[str, MCPServerSpec] = {
    "sqlite": MCPServerSpec(
        id="sqlite",
        description="SQLite Database Explorer & Query Engine. Allows running SQL queries, reading schemas, and analyzing structured data.",
        transport="stdio",
        command="uvx",
        args=["mcp-server-sqlite", "--db-path", "database.db"],
        env={},
    ),
    "yahoofinance": MCPServerSpec(
        id="yahoofinance",
        description="Yahoo Finance Market & News Ingestion. Fetches historical stock prices, market metrics, corporate actions, and financial news.",
        transport="stdio",
        command="python",
        args=["-m", "yfinance_mcp_server"],
        env={},
    ),
    "code-graph": MCPServerSpec(
        id="code-graph",
        description="Graph-based Code Intelligence & AST Search. Provides call graphs, semantic search, symbol references, and architecture impact analysis.",
        transport="stdio",
        command="cgc",
        args=["mcp", "start"],
        env={"DEFAULT_DATABASE": "falkordb", "INDEX_SOURCE": "true"},
    ),
    "stitch": MCPServerSpec(
        id="stitch",
        description="UI Screen Design, Layout Variants, and Design System Token Generator.",
        transport="stdio",
        command="stitch-mcp",
        args=[],
        env={},
    ),
    "postgres": MCPServerSpec(
        id="postgres",
        description="PostgreSQL Database Inspector. Connects to PostgreSQL databases for schema verification, queries, and migrations.",
        transport="stdio",
        command="npx",
        args=["-y", "@modelcontextprotocol/server-postgres", "postgresql://localhost/mydb"],
        env={},
    ),
    "github": MCPServerSpec(
        id="github",
        description="GitHub Integration. Inspect pull requests, issues, commits, branches, and repository contents.",
        transport="stdio",
        command="npx",
        args=["-y", "@modelcontextprotocol/server-github"],
        env={"GITHUB_PERSONAL_ACCESS_TOKEN": ""},
    ),
    "playwright": MCPServerSpec(
        id="playwright",
        description="Browser Automation & End-to-End Testing. Navigates pages, interacts with DOM elements, captures screenshots, and validates UI behavior.",
        transport="stdio",
        command="npx",
        args=["-y", "@modelcontextprotocol/server-playwright"],
        env={},
    ),
    "filesystem": MCPServerSpec(
        id="filesystem",
        description="Secure Local Filesystem Access. Read, search, list, and manipulate files in designated directory paths.",
        transport="stdio",
        command="npx",
        args=["-y", "@modelcontextprotocol/server-filesystem", "."],
        env={},
    ),
    "memory-kg": MCPServerSpec(
        id="memory-kg",
        description="Knowledge Graph Memory Server. Persists entities, relations, and semantic observations across sessions.",
        transport="stdio",
        command="npx",
        args=["-y", "@modelcontextprotocol/server-memory"],
        env={},
    ),
    "memory-sqlite": MCPServerSpec(
        id="memory-sqlite",
        description="SQLite Persistent Memory Server. Stores structured episodic logs and architectural state in local SQLite.",
        transport="stdio",
        command="uvx",
        args=["mcp-server-sqlite", "--db-path", ".harness-eval/memory.db"],
        env={},
    ),
    "memory-mem0": MCPServerSpec(
        id="memory-mem0",
        description="Mem0 Vector Memory Server. Semantic recall and long-term cross-session memory retrieval.",
        transport="stdio",
        command="uvx",
        args=["mem0-mcp-server"],
        env={"MEM0_API_KEY": ""},
    ),
}


def get_mcp_presets() -> List[MCPServerSpec]:
    """Return all curated built-in MCP server presets."""
    return list(MCP_PRESETS.values())


def detect_host_mcp_servers(workspace_dir: Optional[Path] = None) -> List[MCPServerSpec]:
    """Auto-detect configured MCP servers from host environment and config files."""
    detected: Dict[str, MCPServerSpec] = {}
    base_dir = workspace_dir or ROOT_DIR

    candidate_files = [
        base_dir / "mcp.json",
        base_dir / ".agent" / "mcp.json",
        base_dir / ".agents" / "mcp.json",
        base_dir / "opencode.json",
        Path.home() / ".codegraphcontext" / "mcp.json",
    ]

    for cfg_path in candidate_files:
        if not cfg_path.exists():
            continue
        try:
            raw = read_text_sanitized(cfg_path)
            data = json_loads_sanitized(raw)
            # Standard mcpServers structure or OpenCode "mcp" structure
            mcp_servers = data.get("mcpServers") or data.get("mcp_servers") or data.get("mcp") or {}
            if not isinstance(mcp_servers, dict):
                continue
            for name, spec in mcp_servers.items():
                if name in detected or not isinstance(spec, dict):
                    continue
                url = spec.get("url") or spec.get("serverUrl")
                raw_type = str(spec.get("type") or spec.get("transport") or "").lower().strip()
                if raw_type in ("sse", "http", "stdio"):
                    transport = raw_type
                elif raw_type == "local":
                    transport = "stdio"
                elif raw_type == "remote" or url:
                    transport = "http"
                else:
                    transport = "stdio"

                raw_cmd = spec.get("command")
                raw_args = spec.get("args", [])
                if isinstance(raw_cmd, list):
                    cmd = str(raw_cmd[0]) if raw_cmd else None
                    args = [str(a) for a in raw_cmd[1:]]
                else:
                    cmd = str(raw_cmd) if raw_cmd is not None else None
                    args = [str(a) for a in raw_args] if isinstance(raw_args, list) else []

                raw_cwd = spec.get("cwd")
                cwd = str(raw_cwd).strip() if isinstance(raw_cwd, str) and raw_cwd.strip() else None

                raw_env = spec.get("env") if isinstance(spec.get("env"), dict) else spec.get("environment")
                env = {str(k): str(v) for k, v in raw_env.items()} if isinstance(raw_env, dict) else {}

                raw_headers = spec.get("headers")
                headers = {str(k): str(v) for k, v in raw_headers.items()} if isinstance(raw_headers, dict) else {}

                detected[name] = MCPServerSpec(
                    id=name,
                    description=spec.get("description", f"Host-detected MCP server: {name}"),
                    transport=transport,  # type: ignore[arg-type]
                    command=cmd,
                    args=args,
                    cwd=cwd,
                    url=url,
                    headers=headers,
                    env=env,
                )
        except Exception:
            continue

    return list(detected.values())


def get_all_available_mcp_servers(workspace_dir: Optional[Path] = None) -> List[MCPServerSpec]:
    """Combine host-detected MCP servers with built-in presets (host overrides presets)."""
    detected = detect_host_mcp_servers(workspace_dir)
    merged: Dict[str, MCPServerSpec] = {preset.id: preset for preset in get_mcp_presets()}
    for srv in detected:
        merged[srv.id] = srv
    return list(merged.values())


def resolve_mcp_spec(
    mcp_id: str,
    custom_override: Optional[Dict[str, Any]] = None,
    workspace_dir: Optional[Path] = None,
) -> MCPServerSpec:
    """Resolve an MCP spec by ID using presets, detected servers, or a custom override."""
    if custom_override:
        raw_cwd = custom_override.get("cwd")
        cwd_val = str(raw_cwd).strip() if isinstance(raw_cwd, str) and raw_cwd.strip() else None
        raw_headers = custom_override.get("headers") or {}
        headers_val = {str(k): str(v) for k, v in raw_headers.items()} if isinstance(raw_headers, dict) else {}
        return MCPServerSpec(
            id=mcp_id,
            description=custom_override.get("description", f"Custom MCP: {mcp_id}"),
            transport=custom_override.get("transport", "stdio"),
            command=custom_override.get("command"),
            args=custom_override.get("args", []),
            cwd=cwd_val,
            url=custom_override.get("url"),
            headers=headers_val,
            env=custom_override.get("env", {}),
        )

    all_servers = {srv.id: srv for srv in get_all_available_mcp_servers(workspace_dir)}
    if mcp_id in all_servers:
        return all_servers[mcp_id]

    # Fallback default stub
    return MCPServerSpec(
        id=mcp_id,
        description=f"Auto-generated MCP spec for {mcp_id}",
        transport="stdio",
        command=mcp_id,
        args=[],
        env={},
    )
