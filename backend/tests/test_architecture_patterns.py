"""Comprehensive pytest suite for the 7 canonical agentic architecture patterns, schemas, compilers, hooks, trajectory/judge, REST API, and MCP server."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
import yaml
import pytest
from fastapi.testclient import TestClient

from app.compilers import compile_architecture
from app.config import BLUEPRINTS_DIR
from app.db.database import init_db
from app.db.storage import (
    blueprint_to_yaml,
    delete_blueprint as _storage_delete_blueprint,
    yaml_to_blueprint,
)
from app.evaluator.judge import _build_judge_prompt, evaluate_with_judge
from app.evaluator.trajectory import analyze_trajectory_and_topology
from app.main import app
from app.mcp.server import describe_and_build_system, list_architecture_patterns
from app.patterns import (
    apply_pattern_to_blueprint,
    build_blueprint_from_pattern,
    get_pattern_definition,
    list_pattern_definitions,
)
from app.runner.executor import _run_architecture_simulation
from app.schemas.blueprint import (
    AgentArchitecture,
    CANONICAL_TOPOLOGY_PATTERNS,
    LEGACY_TOPOLOGY_PATTERNS,
    PatternConfig,
    SkillSpec,
    TopologyEdge,
    compact_pattern_config_dict,
)
from app.schemas.evaluation import TelemetryEvent, VerifierCheckResult
from app.schemas.task import RubricDimension, TaskSpec


@pytest.fixture(scope="module")
def client():
    init_db()
    with TestClient(app) as c:
        yield c


def _materialize_compiled(compiled, root: Path) -> None:
    for cf in compiled.files:
        dest = root / cf.relative_path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(cf.content, encoding="utf-8")


def _run_hook(root: Path, event: str, payload: dict | None = None) -> subprocess.CompletedProcess[str]:
    hook_script = root / ".harness-eval" / "hook_runner.py"
    return subprocess.run(
        [sys.executable, str(hook_script), event],
        cwd=str(root),
        input=json.dumps(payload or {}),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


def test_schema_roundtrip_and_zero_bloat_yaml_serialization():
    """Verify PatternConfig, TopologyEdge coercions, bidirectional peer preservation, compact YAML, and existing blueprints/*.yaml."""
    cfg = PatternConfig.model_validate(
        {
            "deterministic_checks": None,
            "verification_commands": None,
            "tree_node_types": None,
            "artifact_schemas": None,
            "signal_types": None,
        }
    )
    assert cfg.deterministic_checks == []
    assert cfg.verification_commands == []
    assert cfg.tree_node_types == []
    assert cfg.artifact_schemas == {}
    assert cfg.signal_types == []

    # Legacy pattern with default PatternConfig returns {}
    assert compact_pattern_config_dict("solo", PatternConfig()) == {}
    assert compact_pattern_config_dict("generator-verifier-loop", PatternConfig()) == {}

    # Edge coercions & normalization
    e_default = TopologyEdge(id="e1", source="a", target="b", edge_type=None, artifact_schema="   ")  # type: ignore[arg-type]
    assert e_default.edge_type == "handoff"
    assert e_default.artifact_schema is None

    # All 13 patterns build & round-trip losslessly
    for pat in (*CANONICAL_TOPOLOGY_PATTERNS, *LEGACY_TOPOLOGY_PATTERNS):
        bp = build_blueprint_from_pattern(pat)
        raw_yaml = blueprint_to_yaml(bp)
        parsed_dict = yaml.safe_load(raw_yaml)
        if pat in LEGACY_TOPOLOGY_PATTERNS:
            assert "pattern_config" not in parsed_dict["topology"]
        else:
            assert "pattern_config" in parsed_dict["topology"]
        reloaded = yaml_to_blueprint(raw_yaml)
        assert reloaded.topology.pattern == pat
        assert reloaded.topology.pattern_config == bp.topology.pattern_config

    # Bidirectional peer edges preserved & skill edges forced to handoff / None schema
    swarm_bp = build_blueprint_from_pattern("swarm-p2p")
    swarm_bp.skills.append(SkillSpec(id="helper-skill", name="Helper", description="Helps"))
    swarm_bp.topology.edges.append(
        TopologyEdge(
            id="e_skill",
            source="peer_2",
            target="helper-skill",
            edge_type="artifact",
            artifact_schema="ShouldBeCleared",
        )
    )
    swarm_bp.normalize_topology_edges()
    wf_pairs = {(e.source, e.target) for e in swarm_bp.workflow_handoff_edges()}
    assert ("peer_1", "peer_2") in wf_pairs
    assert ("peer_2", "peer_1") in wf_pairs
    sk_edge = swarm_bp.skill_binding_edges()[0]
    assert sk_edge.edge_type == "handoff"
    assert sk_edge.artifact_schema is None

    # Existing blueprints/*.yaml serialize cleanly without bloating legacy configs
    for yaml_path in sorted(BLUEPRINTS_DIR.glob("*.yaml")):
        bp_loaded = yaml_to_blueprint(yaml_path.read_text(encoding="utf-8"))
        reserialized = yaml.safe_load(blueprint_to_yaml(bp_loaded))
        if bp_loaded.topology.pattern in LEGACY_TOPOLOGY_PATTERNS:
            assert "pattern_config" not in reserialized.get("topology", {})


def test_pattern_registry_scaffolding_and_apply_modes():
    """Verify registry catalog, 7 canonical scaffolds, and apply_pattern_to_blueprint modes."""
    canonical = list_pattern_definitions(include_legacy=False)
    assert len(canonical) == 7
    assert [p.id for p in canonical] == list(CANONICAL_TOPOLOGY_PATTERNS)

    all_patterns = list_pattern_definitions(include_legacy=True)
    assert len(all_patterns) == 13
    assert get_pattern_definition("gated-verification").default_pattern_config.score_threshold == 0.70

    # Verify artifact-only-pipeline schemas
    aop = build_blueprint_from_pattern("artifact-only-pipeline")
    assert aop.topology.pattern_config.strict_schema_handoff is True
    assert aop.topology.pattern_config.no_shared_history is True
    schemas = [e.artifact_schema for e in aop.workflow_handoff_edges()]
    assert schemas == [
        "WHAT/WHY/HOW Functional Plan Schema",
        "Actionable Security Guidelines",
        "Candidate Code Diff",
        "Structured Audit Report",
    ]
    assert all(e.edge_type == "artifact" for e in aop.workflow_handoff_edges())

    # config_only preserves nodes/edges
    base = build_blueprint_from_pattern("orchestrator-workers")
    base.skills.append(SkillSpec(id="custom-sk", name="Custom", description="Custom skill"))
    cfg_only = apply_pattern_to_blueprint(
        base, "gated-verification", mode="config_only", pattern_config_overrides={"max_iterations": 7}
    )
    assert cfg_only.topology.pattern == "gated-verification"
    assert cfg_only.topology.pattern_config.max_iterations == 7
    assert [sa.id for sa in cfg_only.subagents] == [sa.id for sa in base.subagents]
    assert cfg_only.edges if hasattr(cfg_only, "edges") else len(cfg_only.topology.edges) == len(base.topology.edges)

    # rewire_topology keeps existing subagents & skills while rewiring edges
    rewired = apply_pattern_to_blueprint(base, "swarm-p2p", mode="rewire_topology")
    assert rewired.topology.pattern == "swarm-p2p"
    assert [sa.id for sa in rewired.subagents] == ["worker_a", "worker_b", "worker_c"]
    assert any(e.edge_type == "peer" for e in rewired.workflow_handoff_edges())
    assert [s.id for s in rewired.skills] == ["custom-sk"]

    # full_scaffold replaces agents while preserving metadata & skills
    full = apply_pattern_to_blueprint(base, "debate-consensus", mode="full_scaffold")
    assert full.metadata.id == base.metadata.id
    assert [s.id for s in full.skills] == ["custom-sk"]
    assert [sa.id for sa in full.subagents] == ["red_team_proposer", "blue_team_critic", "consensus_judge"]


@pytest.mark.parametrize("pattern_id", CANONICAL_TOPOLOGY_PATTERNS)
@pytest.mark.parametrize("harness", ["antigravity", "claude_code", "opencode"])
def test_canonical_patterns_compile_across_all_harnesses(pattern_id: str, harness: str):
    """Verify all 7 canonical patterns compile cleanly for antigravity, claude_code, and opencode."""
    overrides = (
        {"run_deterministic_gate": True, "verification_commands": ["pytest -q", "ruff check"]}
        if pattern_id in ("gated-verification", "neuro-symbolic")
        else None
    )
    bp = build_blueprint_from_pattern(pattern_id, pattern_config_overrides=overrides)
    bp.skills.append(SkillSpec(id="diff-audit", name="Diff Audit", description="Audit diffs"))
    comp = compile_architecture(bp, harness=harness, run_id="test-pat-compile")  # type: ignore[arg-type]
    files = {f.relative_path: f.content for f in comp.files}

    topo_cfg = json.loads(files[".harness-eval/topology_config.json"])
    assert topo_cfg["pattern"] == pattern_id
    assert isinstance(topo_cfg["pattern_config"], dict)

    state_json = json.loads(files[".harness-eval/state.json"])
    for key in ("iterations", "repair_cycles", "peer_handoffs", "debate_rounds", "last_gate_passed", "escalated"):
        assert key in state_json

    root_doc = {"antigravity": "GEMINI.md", "claude_code": "CLAUDE.md", "opencode": "AGENTS.md"}[harness]
    root_md = files[root_doc]
    assert "### Pattern Execution Protocol & Capabilities" in root_md
    topo_sec = root_md.split("## 4. Mandatory Workflow Topology")[1].split("## 5. Available Skills")[0]
    assert "diff-audit" not in topo_sec

    if pattern_id == "swarm-p2p":
        assert ".harness-eval/blackboard.md" in files
        assert "## 1. Entry Peer Role & Decentralized Coordination" in root_md
        if harness == "antigravity":
            assert f".agents/plugins/{bp.metadata.id}/.harness-eval/blackboard.md" not in files

    if harness == "claude_code" and pattern_id in ("gated-verification", "neuro-symbolic"):
        settings_json = json.loads(files[".claude/settings.local.json"])
        assert "Bash(pytest*)" in settings_json["permissions"]["allow"]
        assert "Bash(ruff*)" in settings_json["permissions"]["allow"]

    if harness == "opencode":
        plugin_ts = files[".opencode/plugin/harness_eval_telemetry.ts"]
        assert "peer_handoffs" in plugin_ts
        assert "debate_rounds" in plugin_ts


def test_hook_runner_parallel_sibling_fanout_and_synthesizer_guard(tmp_path: Path):
    """Verify parallel sibling dispatch works in any order while downstream tree_synthesizer waits for all workers."""
    # 1. orchestrator-workers allows worker_c before worker_a
    ow = build_blueprint_from_pattern("orchestrator-workers")
    _materialize_compiled(compile_architecture(ow, harness="claude_code", run_id="ow-run"), tmp_path / "ow")
    res_wc = _run_hook(tmp_path / "ow", "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "worker_c"}})
    assert res_wc.returncode == 0
    _run_hook(tmp_path / "ow", "SubagentStop", {})
    res_wa = _run_hook(tmp_path / "ow", "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "worker_a"}})
    assert res_wa.returncode == 0

    # 2. planner-worker allows worker_branch_b first, blocks tree_synthesizer before worker_branch_a runs, then allows
    pw = build_blueprint_from_pattern("planner-worker")
    _materialize_compiled(compile_architecture(pw, harness="claude_code", run_id="pw-run"), tmp_path / "pw")
    assert _run_hook(tmp_path / "pw", "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "worker_branch_b"}}).returncode == 0
    _run_hook(tmp_path / "pw", "SubagentStop", {})
    blocked_synth = _run_hook(tmp_path / "pw", "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "tree_synthesizer"}})
    assert blocked_synth.returncode == 2
    assert "Out-of-order subagent call blocked" in blocked_synth.stderr
    assert _run_hook(tmp_path / "pw", "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "worker_branch_a"}}).returncode == 0
    _run_hook(tmp_path / "pw", "SubagentStop", {})
    assert _run_hook(tmp_path / "pw", "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "tree_synthesizer"}}).returncode == 0


def test_hook_runner_gated_verification_iterations_and_deterministic_stop_gate(tmp_path: Path):
    """Verify gated-verification loopback iteration cap -> escalation AND executable Stop command gate."""
    bp = build_blueprint_from_pattern(
        "gated-verification",
        pattern_config_overrides={
            "max_iterations": 2,
            "escalation_target": "security_board",
            "run_deterministic_gate": True,
            "verification_commands": [f'"{sys.executable}" -c "import pathlib, sys; sys.exit(0 if pathlib.Path(\'gate_ok.txt\').exists() else 1)"'],
        },
    )
    root = tmp_path / "gv"
    _materialize_compiled(compile_architecture(bp, harness="claude_code", run_id="gv-run"), root)

    # Normal progression: generator -> gate
    assert _run_hook(root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "generator_agent"}}).returncode == 0
    _run_hook(root, "SubagentStop", {})
    assert _run_hook(root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "decision_gate"}}).returncode == 0
    _run_hook(root, "SubagentStop", {})
    assert _run_hook(root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "deployment_phase"}}).returncode == 0
    _run_hook(root, "SubagentStop", {})

    # Stop fails while gate_ok.txt missing (iterations increments 0 -> 1)
    stop_fail = _run_hook(root, "Stop", {})
    assert stop_fail.returncode == 2
    assert "exit_code=1" in stop_fail.stderr

    # Create gate_ok.txt -> Stop passes!
    (root / "gate_ok.txt").write_text("ok", encoding="utf-8")
    stop_ok = _run_hook(root, "Stop", {})
    assert stop_ok.returncode == 0

    # Test iteration cap escalation on loopback (fresh workspace, max_iterations=1)
    root2 = tmp_path / "gv_cap"
    bp2 = build_blueprint_from_pattern(
        "gated-verification",
        pattern_config_overrides={"max_iterations": 1, "escalation_target": "human_lead"},
    )
    _materialize_compiled(compile_architecture(bp2, harness="claude_code", run_id="gv-cap"), root2)
    assert _run_hook(root2, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "generator_agent"}}).returncode == 0
    _run_hook(root2, "SubagentStop", {})
    assert _run_hook(root2, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "decision_gate"}}).returncode == 0
    # Loopback 1 (allowed, iterations=1)
    assert _run_hook(root2, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "generator_agent"}}).returncode == 0
    _run_hook(root2, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "decision_gate"}})
    # Loopback 2 (iterations >= max_iterations -> blocked & escalated)
    esc = _run_hook(root2, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "generator_agent"}})
    assert esc.returncode == 2
    assert "human_lead" in esc.stderr
    state2 = json.loads((root2 / ".harness-eval" / "state.json").read_text(encoding="utf-8"))
    assert state2["escalated"] is True


def test_hook_runner_swarm_deadlock_debate_judge_and_neuro_symbolic_signals(tmp_path: Path):
    """Verify swarm-p2p deadlock guard, debate-consensus judge check, neuro-symbolic signals, and artifact-only telemetry."""
    # 1. swarm-p2p: peer_3 allowed directly without peer_2, blocks after max_peer_handoffs=2
    sw_root = tmp_path / "sw"
    sw = build_blueprint_from_pattern("swarm-p2p", pattern_config_overrides={"max_peer_handoffs": 2})
    _materialize_compiled(compile_architecture(sw, harness="claude_code", run_id="sw-run"), sw_root)
    assert _run_hook(sw_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "peer_3"}}).returncode == 0
    _run_hook(sw_root, "SubagentStop", {})
    assert _run_hook(sw_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "peer_2"}}).returncode == 0
    _run_hook(sw_root, "SubagentStop", {})
    blocked_sw = _run_hook(sw_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "peer_3"}})
    assert blocked_sw.returncode == 2
    assert "Swarm Deadlock Guard" in blocked_sw.stderr

    # Antigravity JSON deny check on swarm-p2p
    sw_agy = tmp_path / "sw_agy"
    _materialize_compiled(compile_architecture(sw, harness="antigravity", run_id="sw-agy"), sw_agy)
    _run_hook(sw_agy, "PreToolUse", {"toolCall": {"name": "invoke_subagent", "args": {"TypeName": "peer_2"}}})
    _run_hook(sw_agy, "PreToolUse", {"toolCall": {"name": "invoke_subagent", "args": {"TypeName": "peer_3"}}})
    agy_block = _run_hook(sw_agy, "PreToolUse", {"toolCall": {"name": "invoke_subagent", "args": {"TypeName": "peer_2"}}})
    assert agy_block.returncode == 0
    assert json.loads(agy_block.stdout.strip())["decision"] == "deny"

    # 2. debate-consensus: Stop blocks without consensus_judge, passes after consensus_judge
    dc_root = tmp_path / "dc"
    dc = build_blueprint_from_pattern("debate-consensus")
    _materialize_compiled(compile_architecture(dc, harness="claude_code", run_id="dc-run"), dc_root)
    assert _run_hook(dc_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "red_team_proposer"}}).returncode == 0
    assert _run_hook(dc_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "blue_team_critic"}}).returncode == 0
    stop_no_judge = _run_hook(dc_root, "Stop", {})
    assert stop_no_judge.returncode == 2
    assert "Consensus Judge" in stop_no_judge.stderr
    assert _run_hook(dc_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "consensus_judge"}}).returncode == 0
    assert _run_hook(dc_root, "Stop", {}).returncode == 0

    # 3. neuro-symbolic: Stop emits exit_code/stderr feedback until command passes
    ns_root = tmp_path / "ns"
    ns = build_blueprint_from_pattern(
        "neuro-symbolic",
        pattern_config_overrides={
            "run_deterministic_gate": True,
            "verification_commands": [f'"{sys.executable}" -c "import pathlib, sys; sys.stderr.write(\'broken_ast\') if not pathlib.Path(\'fixed.py\').exists() else None; sys.exit(0 if pathlib.Path(\'fixed.py\').exists() else 2)"'],
        },
    )
    _materialize_compiled(compile_architecture(ns, harness="claude_code", run_id="ns-run"), ns_root)
    assert _run_hook(ns_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "llm_reasoner"}}).returncode == 0
    assert _run_hook(ns_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "deterministic_harness"}}).returncode == 0
    ns_fail = _run_hook(ns_root, "Stop", {})
    assert ns_fail.returncode == 2
    assert "exit_code=2" in ns_fail.stderr
    assert "broken_ast" in ns_fail.stderr
    (ns_root / "fixed.py").write_text("x = 1\n", encoding="utf-8")
    assert _run_hook(ns_root, "Stop", {}).returncode == 0

    # 4. artifact-only-pipeline: enforces sequential order and logs artifact_schema in SubagentStart
    aop_root = tmp_path / "aop"
    aop = build_blueprint_from_pattern("artifact-only-pipeline")
    _materialize_compiled(compile_architecture(aop, harness="claude_code", run_id="aop-run"), aop_root)
    assert _run_hook(aop_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "code_generator"}}).returncode == 2
    assert _run_hook(aop_root, "PreToolUse", {"tool_name": "Task", "tool_input": {"subagent_type": "planner"}}).returncode == 0
    telem_lines = [json.loads(ln) for ln in (aop_root / ".harness-eval" / "telemetry.jsonl").read_text(encoding="utf-8").splitlines() if ln.strip()]
    assert any("WHAT/WHY/HOW Functional Plan Schema" in (ev.get("message") or "") for ev in telem_lines if ev["event_type"] == "SubagentStart")


def test_trajectory_judge_and_simulator_for_canonical_patterns(tmp_path: Path):
    """Verify trajectory diagnostics, judge prompt & analytic fallback, and swarm blackboard simulation."""
    # 1. swarm-p2p: peer_1 return edge should NOT trigger unplanned_transitions; ABAB triggers warning
    sw = build_blueprint_from_pattern("swarm-p2p", pattern_config_overrides={"max_peer_handoffs": 10})
    events_abab = [
        TelemetryEvent(run_id="r1", timestamp="2026-01-01T00:00:00Z", source="hook", event_type="SubagentStart", agent_id="peer_2"),
        TelemetryEvent(run_id="r1", timestamp="2026-01-01T00:00:01Z", source="hook", event_type="SubagentStart", agent_id="peer_1"),
        TelemetryEvent(run_id="r1", timestamp="2026-01-01T00:00:02Z", source="hook", event_type="SubagentStart", agent_id="peer_2"),
        TelemetryEvent(run_id="r1", timestamp="2026-01-01T00:00:03Z", source="hook", event_type="SubagentStart", agent_id="peer_1"),
        TelemetryEvent(run_id="r1", timestamp="2026-01-01T00:00:04Z", source="hook", event_type="SubagentStart", agent_id="peer_3"),
    ]
    traj_sw = analyze_trajectory_and_topology(sw, events_abab)
    assert traj_sw.unplanned_transitions == 0
    assert any("ABAB ping-pong" in w for w in traj_sw.bottleneck_warnings)

    # 2. debate-consensus missing judge warning
    dc = build_blueprint_from_pattern("debate-consensus")
    events_no_judge = [
        TelemetryEvent(run_id="r2", timestamp="2026-01-01T00:00:00Z", source="hook", event_type="SubagentStart", agent_id="red_team_proposer"),
        TelemetryEvent(run_id="r2", timestamp="2026-01-01T00:00:01Z", source="hook", event_type="SubagentStart", agent_id="blue_team_critic"),
    ]
    traj_dc = analyze_trajectory_and_topology(dc, events_no_judge)
    assert any("Consensus Judge" in w for w in traj_dc.bottleneck_warnings)

    # 3. neuro-symbolic missing deterministic tool signal warning
    ns = build_blueprint_from_pattern("neuro-symbolic")
    events_no_tool = [
        TelemetryEvent(run_id="r3", timestamp="2026-01-01T00:00:00Z", source="hook", event_type="SubagentStart", agent_id="llm_reasoner"),
    ]
    traj_ns = analyze_trajectory_and_topology(ns, events_no_tool)
    assert any("deterministic harness" in w.lower() for w in traj_ns.bottleneck_warnings)

    # 4. Judge prompt includes pattern_config and analytic fallback credits canonical verifier nodes
    gv = build_blueprint_from_pattern("gated-verification")
    task = TaskSpec(
        id="sample-task",
        name="Sample Task",
        description="Test task",
        prompt="Solve",
        workspace_source=str(tmp_path),
        rubric=[RubricDimension(id="orchestration_fidelity", name="Orch", description="Orch", weight=1.0)],
    )
    prompt_text = _build_judge_prompt(gv, task, [], traj_sw, "")
    assert "Pattern Config:" in prompt_text
    assert "score_threshold" in prompt_text
    judge_eval = evaluate_with_judge(gv, task, [VerifierCheckResult(check_id="c1", name="pytest", type="pytest_pass", passed=True, required=True, weight=1.0, output="ok", duration_ms=10.0)], 100.0, traj_sw, "+line\n+line2")
    assert judge_eval.overall_judge_score >= 70.0


    # 5. Simulated benchmark execution on swarm-p2p appends to blackboard & skips optional edges cleanly
    import asyncio
    from app.db.database import delete_run, save_run, utc_now_iso
    from app.schemas.evaluation import RunRecordSchema

    sim_run_id = "sim-test-swarm-bb"
    sim_dir = tmp_path / "sim_swarm"
    sim_dir.mkdir(parents=True, exist_ok=True)
    comp_sw = compile_architecture(sw, harness="claude_code", run_id=sim_run_id)
    _materialize_compiled(comp_sw, sim_dir)
    save_run(
        RunRecordSchema(
            id=sim_run_id,
            architecture_id=sw.metadata.id,
            architecture_name=sw.metadata.name,
            architecture_version=sw.metadata.version,
            task_id="sample-task",
            task_name="Sample Task",
            harness="claude_code",
            mode="simulated_benchmark",
            status="running",
            sandbox_path=str(sim_dir),
            cli_command="claude",
            started_at=utc_now_iso(),
        )
    )
    try:
        asyncio.run(_run_architecture_simulation(sim_run_id, sw, task, "claude_code", sim_dir))
        bb_content = (sim_dir / ".harness-eval" / "blackboard.md").read_text(encoding="utf-8")
        assert f"Simulated Run `{sim_run_id}`" in bb_content
    finally:
        delete_run(sim_run_id)


def test_rest_api_patterns_and_from_pattern_endpoints(client: TestClient):
    """Verify GET /api/blueprints/patterns and POST /api/blueprints/from-pattern with full cleanup."""
    resp = client.get("/api/blueprints/patterns")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 7
    assert len(data["patterns"]) == 7
    assert data["legacy_patterns"] == []

    resp_legacy = client.get("/api/blueprints/patterns?include_legacy=true")
    assert resp_legacy.status_code == 200
    assert len(resp_legacy.json()["legacy_patterns"]) == 6

    bad_resp = client.post("/api/blueprints/from-pattern", json={"pattern_id": "nonexistent-pattern"})
    assert bad_resp.status_code == 400

    bad_slug = client.post("/api/blueprints/from-pattern", json={"pattern_id": "swarm-p2p", "id": "../evil"})
    assert bad_slug.status_code == 400

    test_id = "api-test-gated-verification"
    try:
        create_resp = client.post(
            "/api/blueprints/from-pattern",
            json={
                "pattern_id": "gated-verification",
                "id": test_id,
                "name": "API Gated Verification Test",
                "target_harness": "claude_code",
                "pattern_config": {"score_threshold": 0.85, "max_iterations": 4},
                "save": True,
            },
        )
        assert create_resp.status_code == 200
        created = create_resp.json()
        assert created["blueprint"]["metadata"]["id"] == test_id
        assert created["blueprint"]["topology"]["pattern"] == "gated-verification"
        assert created["blueprint"]["topology"]["pattern_config"]["score_threshold"] == 0.85
        assert created["blueprint"]["topology"]["pattern_config"]["max_iterations"] == 4
    finally:
        client.delete(f"/api/blueprints/{test_id}")


def test_mcp_list_architecture_patterns_and_describe_build_canonical():
    """Verify list_architecture_patterns and describe_and_build_system with canonical patterns & pattern_config_json."""
    pat_res = json.loads(list_architecture_patterns())
    assert pat_res["count"] == 7
    pat_ids = [p["id"] for p in pat_res["patterns"]]
    assert pat_ids == list(CANONICAL_TOPOLOGY_PATTERNS)

    bp_id = "mcp-test-neuro-symbolic"
    try:
        res = json.loads(
            describe_and_build_system(
                description="Neuro-symbolic compiler and pytest repair team",
                target_harness="antigravity",
                topology_pattern="neuro-symbolic",
                mcp_servers="code-graph",
                system_id=bp_id,
                system_name="MCP Neuro-Symbolic Test",
                pattern_config_json='{"max_repair_cycles": 6, "verification_commands": ["pytest -v"]}',
                save=True,
            )
        )
        assert res["status"] == "success"
        assert res["saved"] is True
        assert res["blueprint_id"] == bp_id
        assert "llm_reasoner" in res["subagents"]
        assert "deterministic_harness" in res["subagents"]
        assert "code-graph" in res["mcp_servers"]

        bp = yaml_to_blueprint(res["yaml"])
        assert bp.topology.pattern == "neuro-symbolic"
        assert bp.topology.pattern_config.max_repair_cycles == 6
        assert bp.topology.pattern_config.verification_commands == ["pytest -v"]

        # Also test custom subagent spec + canonical pattern_config_json preservation
        custom_id = "mcp-test-custom-gated"
        try:
            custom_res = json.loads(
                describe_and_build_system(
                    description="Custom gated verifier",
                    topology_pattern="gated-verification",
                    system_id=custom_id,
                    subagents_json=json.dumps(
                        [
                            {"id": "custom_gen", "name": "Gen", "role": "Generates", "system_prompt": "Gen"},
                            {"id": "custom_gate", "name": "Gate", "role": "Gates", "system_prompt": "Gate"},
                        ]
                    ),
                    pattern_config_json='{"score_threshold": 0.9, "max_iterations": 2}',
                    save=True,
                )
            )
            assert custom_res["status"] == "success"
            custom_bp = yaml_to_blueprint(custom_res["yaml"])
            assert custom_bp.topology.pattern == "gated-verification"
            assert custom_bp.topology.pattern_config.score_threshold == 0.9
            assert custom_bp.topology.pattern_config.max_iterations == 2
        finally:
            _storage_delete_blueprint(custom_id)
    finally:
        _storage_delete_blueprint(bp_id)
