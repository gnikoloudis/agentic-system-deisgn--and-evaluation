"""Comprehensive tests for the HarnessForge FastMCP Server and Catalog."""

from __future__ import annotations

import json
from pathlib import Path
import pytest

from app.mcp.catalog import (
    detect_host_mcp_servers,
    get_all_available_mcp_servers,
    get_mcp_presets,
    resolve_mcp_spec,
)
from app.mcp.server import (
    compile_and_deploy_system,
    convert_blueprint_mcp_scope,
    create_benchmark_task,
    describe_and_build_system,
    evaluate_workspace_deliverables,
    get_advisor_recommendations,
    inspect_blueprint,
    list_blueprints_and_tasks,
    list_mcp_catalog,
    remove_blueprint_mcp_server,
    upsert_blueprint_mcp_server,
    validate_and_save_blueprint,
)


def test_mcp_catalog_presets_and_detection(tmp_path: Path):
    """Test standard presets and host detection from a mock mcp.json."""
    presets = get_mcp_presets()
    preset_ids = {p.id for p in presets}
    assert "sqlite" in preset_ids
    assert "yahoofinance" in preset_ids
    assert "code-graph" in preset_ids
    assert "stitch" in preset_ids

    # Create mock host mcp.json
    mock_mcp = {
        "mcpServers": {
            "custom-test-mcp": {
                "command": "python",
                "args": ["-m", "test_server"],
                "env": {"TEST_VAR": "123"},
            }
        }
    }
    (tmp_path / "mcp.json").write_text(json.dumps(mock_mcp), encoding="utf-8")

    detected = detect_host_mcp_servers(tmp_path)
    assert any(s.id == "custom-test-mcp" for s in detected)

    all_servers = get_all_available_mcp_servers(tmp_path)
    all_ids = {s.id for s in all_servers}
    assert "custom-test-mcp" in all_ids
    assert "sqlite" in all_ids


def test_tool_list_mcp_catalog():
    """Test tool list_mcp_catalog returns JSON with expected servers."""
    res_raw = list_mcp_catalog()
    res = json.loads(res_raw)
    assert res["count"] > 0
    server_ids = [s["id"] for s in res["mcp_servers"]]
    assert "sqlite" in server_ids
    assert "yahoofinance" in server_ids
    assert "code-graph" in server_ids


def test_describe_and_build_system_financial():
    """Test describe_and_build_system with financial description and sqlite + yahoofinance MCPs."""
    res_raw = describe_and_build_system(
        description="Financial analysis team that ingests market data, analyzes price changes, and correlates with historical news using sqlite and yahoofinance.",
        target_harness="antigravity",
        topology_pattern="generator-verifier-loop",
        mcp_servers="sqlite, yahoofinance",
        system_id="test-financial-analyst",
        system_name="Test Financial Analyst Team",
    )
    res = json.loads(res_raw)
    assert res["status"] == "success"
    assert res["blueprint_id"] == "test-financial-analyst"
    assert "sqlite" in res["mcp_servers"]
    assert "yahoofinance" in res["mcp_servers"]
    assert len(res["subagents"]) >= 3
    assert "market_data_collector" in res["subagents"]
    assert "yaml" in res
    assert "kind: AgentArchitecture" in res["yaml"]

    from app.db.storage import yaml_to_blueprint

    bp = yaml_to_blueprint(res["yaml"])
    assert bp.hooks == []
    assert bp.topology.enforcement_mode == "dual"
    assert bp.topology.entry_node == bp.orchestrator.id
    assert bp.orchestrator.id in bp.visual_layout.nodes
    for sa in bp.subagents:
        assert sa.id in bp.visual_layout.nodes
    for srv in bp.mcp_servers:
        assert srv.id in bp.visual_layout.nodes or f"mcp:{srv.id}" in bp.visual_layout.nodes


def test_describe_and_build_system_tdd():
    """Test describe_and_build_system with TDD workflow."""
    res_raw = describe_and_build_system(
        description="Complete TDD system that reads user stories, drafts failing tests first, develops implementation, and runs pytest verification.",
        target_harness="claude_code",
        topology_pattern="generator-verifier-loop",
        system_id="test-tdd-pipeline",
        system_name="Test TDD Pipeline",
    )
    res = json.loads(res_raw)
    assert res["status"] == "success"
    assert "test_suite_author" in res["subagents"]
    assert "feature_developer" in res["subagents"]
    assert "refactor_and_verifier" in res["subagents"]


def test_describe_and_build_system_security():
    """Test describe_and_build_system with security/bugfix triage and code-graph MCP."""
    res_raw = describe_and_build_system(
        description="Security bugfix triage team using code-graph MCP to inspect AST nodes, identify vulnerable code paths, and patch issues.",
        target_harness="opencode",
        topology_pattern="generator-verifier-loop",
        mcp_servers="code-graph",
        system_id="test-security-triage",
        system_name="Test Security Triage Team",
    )
    res = json.loads(res_raw)
    assert res["status"] == "success"
    assert "code-graph" in res["mcp_servers"]
    assert "code_graph_architect" in res["subagents"]


def test_validate_save_inspect_and_compile(tmp_path: Path):
    """Test the full lifecycle: describe -> validate & save -> inspect -> compile & deploy."""
    # 1. Build
    build_raw = describe_and_build_system(
        description="Lifecycle test system for verification.",
        target_harness="antigravity",
        topology_pattern="generator-verifier-loop",
        mcp_servers="sqlite",
        system_id="lifecycle-test-system",
    )
    build_res = json.loads(build_raw)
    yaml_content = build_res["yaml"]

    # 2. Validate and save
    save_raw = validate_and_save_blueprint(yaml_content)
    save_res = json.loads(save_raw)
    assert save_res["status"] == "success"
    assert save_res["blueprint_id"] == "lifecycle-test-system"

    # 3. Inspect
    inspect_raw = inspect_blueprint("lifecycle-test-system")
    inspect_res = json.loads(inspect_raw)
    assert inspect_res["id"] == "lifecycle-test-system"
    assert "yaml" in inspect_res

    # 4. List blueprints and tasks
    list_raw = list_blueprints_and_tasks()
    list_res = json.loads(list_raw)
    bp_ids = [b["id"] for b in list_res["blueprints"]]
    assert "lifecycle-test-system" in bp_ids

    # 5. Compile and deploy to tmp_path
    deploy_raw = compile_and_deploy_system(
        blueprint_id="lifecycle-test-system",
        harness="antigravity",
        target_workspace_dir=str(tmp_path),
    )
    deploy_res = json.loads(deploy_raw)
    assert deploy_res["status"] == "success"
    assert deploy_res["files_count"] > 0

    # Verify deployed files on disk
    assert (tmp_path / "GEMINI.md").exists()
    assert not (tmp_path / ".agent").exists()
    plugin_dir = tmp_path / ".agents" / "plugins" / "lifecycle-test-system"
    assert (plugin_dir / "plugin.json").exists()
    assert (plugin_dir / "mcp_config.json").exists()
    mcp_json_content = json.loads((plugin_dir / "mcp_config.json").read_text(encoding="utf-8"))
    assert "mcpServers" in mcp_json_content
    assert "sqlite" in mcp_json_content["mcpServers"]

    # 6. Cleanup test blueprint
    from app.db.storage import delete_blueprint
    delete_blueprint("lifecycle-test-system")


def test_create_benchmark_task(tmp_path: Path):
    """Test creating a benchmark task with verifiers and rubrics."""
    verifiers = [
        {
            "id": "test_output_exists",
            "name": "Deliverables Output File Exists",
            "type": "file_exists",
            "target_path": "report.json",
            "weight": 2.0,
            "required": True,
        },
        {
            "id": "pytest_pass",
            "name": "Unit Tests Pass",
            "type": "pytest_pass",
            "command": "pytest -v",
            "weight": 3.0,
            "required": True,
        },
    ]
    rubrics = [
        {
            "id": "accuracy",
            "name": "Factual Accuracy",
            "description": "Output is grounded in factual data without hallucination.",
            "weight": 1.5,
        }
    ]

    task_raw = create_benchmark_task(
        task_id="mcp-test-task",
        name="MCP Test Task",
        description="Benchmark task created via MCP server.",
        prompt="Analyze the dataset and generate report.json.",
        verifiers_json=json.dumps(verifiers),
        rubric_dimensions_json=json.dumps(rubrics),
    )
    task_res = json.loads(task_raw)
    assert task_res["status"] == "success"
    assert task_res["task_id"] == "mcp-test-task"
    assert task_res["verifiers_count"] == 2
    assert task_res["rubrics_count"] == 1

    # Cleanup test task
    from app.db.storage import delete_task
    delete_task("mcp-test-task")


def test_evaluate_workspace_deliverables_nonexistent():
    """Test evaluating a non-existent directory returns error cleanly."""
    res_raw = evaluate_workspace_deliverables("D:/non_existent_folder_xyz_123")
    res = json.loads(res_raw)
    assert res["status"] == "error"
    assert "does not exist" in res["message"]


def test_describe_and_build_system_with_embedded_and_independent_mcps():
    """Verify describe_and_build_system populates embedded_mcp_servers (dict & list forms), keeps them out of visual_layout,
    respects independent assigned_agents, and surfaces unified MCP summaries."""
    from app.db.storage import yaml_to_blueprint

    # 1. Dict form with 'orchestrator' alias + independent_mcp_servers_json with assigned_agents
    emb_dict = {
        "orchestrator": [
            {"id": "orch-priv", "command": "python", "args": ["orch_priv.py"]},
            {"id": "orch-priv", "command": "python", "args": ["dup_ignored.py"]},
        ],
        "code_graph_architect": [
            {"mcpServers": {"sqlite": {"command": "uvx", "args": ["mcp-server-sqlite", "--db-path", "arch.db"]}}}
        ],
    }
    indep_payload = {
        "mcpServers": {
            "shared-custom": {
                "command": "python",
                "args": ["shared.py"],
                "assigned_agents": ["security_patch_engineer"],
            }
        }
    }
    res_raw = describe_and_build_system(
        description="Security bugfix triage team using code-graph MCP to inspect AST nodes and patch issues.",
        target_harness="antigravity",
        topology_pattern="generator-verifier-loop",
        mcp_servers="code-graph",
        system_id="test-mcp-emb-dict",
        embedded_mcp_servers_json=json.dumps(emb_dict),
        independent_mcp_servers_json=json.dumps(indep_payload),
    )
    res = json.loads(res_raw)
    assert res["status"] == "success"
    assert set(res["independent_mcp_servers"]) == {"code-graph", "shared-custom"}
    assert res["mcp_servers"] == res["independent_mcp_servers"]
    assert res["embedded_mcp_servers"][res["orchestrator_id"]] == ["orch-priv"]
    assert res["embedded_mcp_servers"]["code_graph_architect"] == ["sqlite"]
    assert "shared-custom" in res["agent_mcp_bindings"]["security_patch_engineer"]["shared"]
    assert "shared-custom" not in res["agent_mcp_bindings"]["code_graph_architect"]["shared"]

    bp = yaml_to_blueprint(res["yaml"])
    assert [m.id for m in bp.orchestrator.embedded_mcp_servers] == ["orch-priv"]
    assert bp.orchestrator.embedded_mcp_servers[0].args == ["orch_priv.py"]
    # Embedded MCPs must NEVER appear as visual_layout nodes; independent MCPs DO appear
    assert "orch-priv" not in bp.visual_layout.nodes
    assert "mcp:orch-priv" not in bp.visual_layout.nodes
    assert "sqlite" not in bp.visual_layout.nodes
    assert "mcp:sqlite" not in bp.visual_layout.nodes
    assert "code-graph" in bp.visual_layout.nodes or "mcp:code-graph" in bp.visual_layout.nodes
    assert "shared-custom" in bp.visual_layout.nodes or "mcp:shared-custom" in bp.visual_layout.nodes

    # 2. List form [{"agent_id": ..., ...}]
    emb_list = [
        {"agent_id": "orchestrator", "id": "list-orch-mcp", "url": "https://orch.mcp/sse"},
        {"agent_id": "specialist_investigator", "id": "sqlite"},
    ]
    res_list = json.loads(
        describe_and_build_system(
            description="General domain workflow team.",
            system_id="test-mcp-emb-list",
            embedded_mcp_servers_json=json.dumps(emb_list),
        )
    )
    assert res_list["status"] == "success"
    assert res_list["embedded_mcp_servers"][res_list["orchestrator_id"]] == ["list-orch-mcp"]
    assert res_list["embedded_mcp_servers"]["specialist_investigator"] == ["sqlite"]


def test_mcp_tools_inspection_validation_and_compilation_summaries(tmp_path: Path):
    """Verify validate_and_save_blueprint, inspect_blueprint, list_blueprints_and_tasks, and
    compile_and_deploy_system surface independent, embedded, and compiled MCP mappings."""
    from app.db.storage import delete_blueprint

    bp_id = "test-mcp-summary-lifecycle"
    yaml_input = f"""api_version: harnessforge/v1
kind: AgentArchitecture
metadata:
  id: {bp_id}
  name: MCP Summary Lifecycle Test
  version: 1.0.0
orchestrator:
  id: root_orchestrator
  mcp_servers: [shared-tool]
  embedded_mcp_servers:
    - id: sqlite
      command: python
      args: [orch_db.py]
subagents:
  - id: worker
    name: Worker
    role: Executes work
    system_prompt: Use sqlite and shared-tool.
    mcp_servers: [shared-tool]
    embedded_mcp_servers:
      - id: sqlite
        command: python
        args: [worker_db.py]
mcp_servers:
  - id: shared-tool
    command: npx
    args: [-y, shared-tool-mcp]
"""
    try:
        save_res = json.loads(validate_and_save_blueprint(yaml_input))
        assert save_res["status"] == "success"
        assert save_res["mcp_servers"] == ["shared-tool"]
        assert save_res["independent_mcp_servers"] == ["shared-tool"]
        assert save_res["embedded_mcp_servers"] == {
            "root_orchestrator": ["sqlite"],
            "worker": ["sqlite"],
        }
        assert save_res["agent_mcp_bindings"]["worker"]["compiled_ids"] == [
            "shared-tool",
            "worker__sqlite",
        ]
        compiled_ids = {m["compiled_id"]: m for m in save_res["compiled_mcp_mappings"]}
        assert compiled_ids["root_orchestrator__sqlite"]["was_namespaced"] is True
        assert compiled_ids["worker__sqlite"]["was_namespaced"] is True
        assert compiled_ids["shared-tool"]["scope"] == "independent"

        insp_res = json.loads(inspect_blueprint(bp_id))
        assert insp_res["independent_mcp_servers"] == ["shared-tool"]
        assert insp_res["embedded_mcp_servers"]["worker"] == ["sqlite"]
        assert len(insp_res["compiled_mcp_mappings"]) == 3

        list_res = json.loads(list_blueprints_and_tasks())
        entry = next(b for b in list_res["blueprints"] if b["id"] == bp_id)
        assert entry["independent_mcp_servers"] == ["shared-tool"]
        assert entry["embedded_mcp_servers"]["root_orchestrator"] == ["sqlite"]

        deploy_res = json.loads(
            compile_and_deploy_system(
                blueprint_id=bp_id,
                harness="antigravity",
                target_workspace_dir=str(tmp_path),
            )
        )
        assert deploy_res["status"] == "success"
        assert deploy_res["independent_mcp_servers"] == ["shared-tool"]
        assert deploy_res["embedded_mcp_servers"]["worker"] == ["sqlite"]
        mcp_cfg = json.loads(
            (tmp_path / ".agents" / "plugins" / bp_id / "mcp_config.json").read_text(encoding="utf-8")
        )["mcpServers"]
        assert set(mcp_cfg.keys()) == {"shared-tool", "root_orchestrator__sqlite", "worker__sqlite"}
    finally:
        delete_blueprint(bp_id)


def test_upsert_convert_and_remove_blueprint_mcp_server_tools():
    """Verify upsert_blueprint_mcp_server, convert_blueprint_mcp_scope, and remove_blueprint_mcp_server
    cover independent/embedded CRUD, collision disambiguation, layout updates, multi-agent rejection,
    keep_shared_copy clone, and auto-scope disambiguation."""
    from app.db.storage import delete_blueprint, yaml_to_blueprint

    bp_id = "test-mcp-scope-tools"
    base_yaml = f"""api_version: harnessforge/v1
kind: AgentArchitecture
metadata:
  id: {bp_id}
  name: MCP Scope Tools Test
orchestrator:
  id: lead_orch
subagents:
  - id: planner
    name: Planner
    role: Plans
    system_prompt: Plan.
  - id: coder
    name: Coder
    role: Codes
    system_prompt: Code.
visual_layout:
  nodes:
    "subagent:planner":
      x: 120.0
      y: 240.0
    "subagent:coder":
      x: 420.0
      y: 240.0
"""
    try:
        assert json.loads(validate_and_save_blueprint(base_yaml))["status"] == "success"

        # 1. Upsert independent MCP with assigned_agents_json, then update assignments preserving config
        up_indep = json.loads(
            upsert_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                scope="independent",
                assigned_agents_json='["planner", "coder"]',
                config_json='{"command": "python", "args": ["shared_api.py"]}',
            )
        )
        assert up_indep["status"] == "success"
        assert up_indep["action"] == "created"
        assert up_indep["independent_mcp_servers"] == ["shared-api"]
        assert "shared-api" in up_indep["agent_mcp_bindings"]["planner"]["shared"]
        assert "shared-api" in up_indep["agent_mcp_bindings"]["coder"]["shared"]

        # Empty config_json on existing server preserves command/args while updating bindings
        up_indep_rebind = json.loads(
            upsert_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                scope="independent",
                assigned_agents_json='["planner", "coder"]',
                config_json="{}",
            )
        )
        assert up_indep_rebind["action"] == "updated"
        assert yaml_to_blueprint(up_indep_rebind["yaml"]).mcp_servers[0].args == ["shared_api.py"]

        # 2. Upsert embedded MCP on orchestrator via 'orchestrator' alias & on planner
        up_emb_err = json.loads(
            upsert_blueprint_mcp_server(blueprint_id=bp_id, mcp_id="priv", scope="embedded")
        )
        assert up_emb_err["status"] == "error"

        up_emb_orch = json.loads(
            upsert_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="orch-priv",
                scope="embedded",
                owner_agent_id="orchestrator",
                config_json='{"mcpServers": {"orch-priv": {"url": "https://orch.mcp/sse"}}}',
            )
        )
        assert up_emb_orch["status"] == "success"
        assert up_emb_orch["owner_agent_id"] == "lead_orch"
        assert up_emb_orch["embedded_mcp_servers"]["lead_orch"] == ["orch-priv"]

        up_emb_planner = json.loads(
            upsert_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                scope="embedded",
                owner_agent_id="planner",
                config_json='{"command": "python", "args": ["planner_private_api.py"]}',
            )
        )
        assert up_emb_planner["status"] == "success"
        assert up_emb_planner["embedded_mcp_servers"]["planner"] == ["shared-api"]

        # 3. Convert independent -> embedded on 2+ agents MUST fail when keep_shared_copy=False
        conv_reject = json.loads(
            convert_blueprint_mcp_scope(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                target_scope="embedded",
                agent_id="coder",
                keep_shared_copy=False,
            )
        )
        assert conv_reject["status"] == "error"
        assert "keep_shared_copy=False" in conv_reject["message"]

        # 4. Convert independent -> embedded with keep_shared_copy=True detaches & clones onto coder
        conv_clone = json.loads(
            convert_blueprint_mcp_scope(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                target_scope="embedded",
                agent_id="coder",
                keep_shared_copy=True,
            )
        )
        assert conv_clone["status"] == "success"
        assert conv_clone["kept_shared_copy"] is True
        assert "shared-api" in conv_clone["independent_mcp_servers"]
        assert "shared-api" not in conv_clone["agent_mcp_bindings"]["coder"]["shared"]
        assert "shared-api" in conv_clone["agent_mcp_bindings"]["coder"]["embedded"]
        assert "shared-api" in conv_clone["agent_mcp_bindings"]["planner"]["shared"]

        # 5. Convert embedded -> independent WITH collision disambiguates and places layout node near planner
        conv_promote_col = json.loads(
            convert_blueprint_mcp_scope(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                target_scope="independent",
                agent_id="planner",
            )
        )
        assert conv_promote_col["status"] == "success"
        assert conv_promote_col["promoted_id"] == "planner__shared-api"
        assert conv_promote_col["was_disambiguated"] is True
        assert "planner__shared-api" in conv_promote_col["independent_mcp_servers"]
        assert "planner__shared-api" in conv_promote_col["agent_mcp_bindings"]["planner"]["shared"]
        bp_after_promote = yaml_to_blueprint(conv_promote_col["yaml"])
        assert "mcp:planner__shared-api" in bp_after_promote.visual_layout.nodes
        pos = bp_after_promote.visual_layout.nodes["mcp:planner__shared-api"]
        assert pos.x == 120.0 + 260.0 and pos.y == 240.0 + 80.0

        # 6. Convert embedded -> independent WITHOUT collision keeps clean ID
        conv_promote_clean = json.loads(
            convert_blueprint_mcp_scope(
                blueprint_id=bp_id,
                mcp_id="orch-priv",
                target_scope="independent",
            )
        )
        assert conv_promote_clean["status"] == "success"
        assert conv_promote_clean["promoted_id"] == "orch-priv"
        assert conv_promote_clean["was_disambiguated"] is False

        # 7. Convert independent -> embedded with <=1 bound agent (keep_shared_copy=False) moves cleanly
        conv_move = json.loads(
            convert_blueprint_mcp_scope(
                blueprint_id=bp_id,
                mcp_id="orch-priv",
                target_scope="embedded",
                keep_shared_copy=False,
            )
        )
        assert conv_move["status"] == "success"
        assert conv_move["agent_id"] == "lead_orch"
        assert "orch-priv" not in conv_move["independent_mcp_servers"]
        assert "orch-priv" in conv_move["embedded_mcp_servers"]["lead_orch"]
        bp_after_move = yaml_to_blueprint(conv_move["yaml"])
        assert "mcp:orch-priv" not in bp_after_move.visual_layout.nodes

        # 8. remove_blueprint_mcp_server: auto ambiguity, detach_only rejection for embedded, detach_only for independent, and full delete
        # Add shared-api back onto coder's shared bindings so coder has BOTH independent & embedded 'shared-api'
        upsert_blueprint_mcp_server(
            blueprint_id=bp_id,
            mcp_id="shared-api",
            scope="independent",
            assigned_agents_json='["planner", "coder"]',
            config_json="{}",
        )
        rem_ambig = json.loads(
            remove_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                scope="auto",
                agent_id="coder",
            )
        )
        assert rem_ambig["status"] == "error"

        rem_emb_detach_err = json.loads(
            remove_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="orch-priv",
                scope="embedded",
                detach_only=True,
            )
        )
        assert rem_emb_detach_err["status"] == "error"

        rem_detach = json.loads(
            remove_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="shared-api",
                scope="auto",
                agent_id="coder",
                detach_only=True,
            )
        )
        assert rem_detach["status"] == "success"
        assert rem_detach["detached_only"] is True
        assert "shared-api" in rem_detach["independent_mcp_servers"]
        assert "shared-api" not in rem_detach["agent_mcp_bindings"]["coder"]["shared"]
        assert "shared-api" in rem_detach["agent_mcp_bindings"]["coder"]["embedded"]

        rem_emb_auto = json.loads(
            remove_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="orch-priv",
                scope="auto",
            )
        )
        assert rem_emb_auto["status"] == "success"
        assert rem_emb_auto["scope"] == "embedded"
        assert "lead_orch" not in rem_emb_auto["embedded_mcp_servers"]

        rem_indep_full = json.loads(
            remove_blueprint_mcp_server(
                blueprint_id=bp_id,
                mcp_id="planner__shared-api",
                scope="independent",
                detach_only=False,
            )
        )
        assert rem_indep_full["status"] == "success"
        assert "planner__shared-api" not in rem_indep_full["independent_mcp_servers"]
        assert "mcp:planner__shared-api" not in yaml_to_blueprint(rem_indep_full["yaml"]).visual_layout.nodes
    finally:
        delete_blueprint(bp_id)

