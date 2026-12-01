"""Comprehensive unit and integration tests for UTF-8 / lone UTF-16 surrogate sanitization."""

from __future__ import annotations

import json
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.runs import api_stream_telemetry_sse
from app.compilers.hook_templates import generate_harness_eval_files
from app.config import AppUserConfig
from app.db.database import (
    append_telemetry_event,
    delete_run,
    get_conn,
    get_latest_advisor_suggestion,
    get_run,
    init_db,
    list_telemetry_events,
    save_advisor_suggestion,
    save_run,
)
from app.db.storage import blueprint_to_yaml, get_blueprint, task_to_yaml, yaml_to_blueprint, yaml_to_task
from app.evaluator.deterministic import run_deterministic_verifiers
from app.main import app
from app.runner.transcript_parsers import ingest_local_telemetry_jsonl, parse_stream_json_line
from app.schemas.blueprint import (
    AgentArchitecture,
    BlueprintMetadata,
    CompilationResult,
    CompiledFile,
    SkillSpec,
)
from app.schemas.evaluation import (
    AdvisorDiagnosisItem,
    AdvisorSuggestion,
    EvaluationReport,
    RunRecordSchema,
    TelemetryEvent,
)
from app.schemas.task import TaskSpec, VerificationCheck
from app.utils.unicode import (
    SanitizedBaseModel,
    SanitizedJSONResponse,
    json_dumps_sanitized,
    json_loads_sanitized,
    read_text_sanitized,
    sanitize_surrogates,
    sanitize_unicode_data,
    yaml_safe_load_sanitized,
)


class _ColorStrEnum(str, Enum):
    RED = "red"


@pytest.fixture(scope="module")
def client() -> TestClient:
    init_db()
    with TestClient(app) as c:
        yield c


def _assert_utf8_clean(text: str) -> None:
    encoded = text.encode("utf-8")
    assert isinstance(encoded, bytes)
    for ch in text:
        assert not (0xD800 <= ord(ch) <= 0xDFFF), f"Found unsanitized surrogate U+{ord(ch):04X}"


def test_sanitizer_primitives_preserve_clean_and_replace_surrogates(tmp_path: Path) -> None:
    clean_ascii = "hello world"
    clean_emoji = "heart \U0001f49d emoji"
    assert sanitize_surrogates(clean_ascii) is clean_ascii
    assert sanitize_surrogates(clean_emoji) is clean_emoji

    # Fast path preserves str subclasses
    enum_val = _ColorStrEnum.RED
    sanitized_enum = sanitize_surrogates(enum_val)
    assert sanitized_enum is enum_val
    assert isinstance(sanitized_enum, _ColorStrEnum)

    # Lone surrogates & exact 4701-offset reproducer
    assert sanitize_surrogates("a\udc9db") == "a\ufffdb"
    assert sanitize_surrogates("a\ud800b") == "a\ufffdb"
    assert sanitize_surrogates("a\ud83db") == "a\ufffdb"
    repro = "x" * 4701 + "\udc9d" + "tail"
    sanitized_repro = sanitize_surrogates(repro)
    assert sanitized_repro == "x" * 4701 + "\ufffd" + "tail"
    _assert_utf8_clean(sanitized_repro)

    # Copy-on-write for clean containers & non-string scalars
    now = datetime.now(timezone.utc)
    clean_nested = {
        "k": [1, 2.5, True, None, now, (10, "ok"), {"a", "b"}],
    }
    assert sanitize_unicode_data(clean_nested) is clean_nested

    # Nested containers + dict keys containing surrogates
    dirty_nested = {
        "bad\ud800key": ["ok", "\udc9d", ("x", "y\ud83dz"), {"s\udc9d", "clean"}],
        "num": 42,
    }
    cleaned = sanitize_unicode_data(dirty_nested)
    assert "bad\ufffdkey" in cleaned
    assert cleaned["bad\ufffdkey"][0] == "ok"
    assert cleaned["bad\ufffdkey"][1] == "\ufffd"
    assert cleaned["bad\ufffdkey"][2] == ("x", "y\ufffdz")
    assert cleaned["bad\ufffdkey"][3] == {"s\ufffd", "clean"}
    assert cleaned["num"] == 42

    # json_loads_sanitized & json_dumps_sanitized
    raw_json = '{"msg": "' + ("x" * 4701) + '\\udc9d", "ok": "💝"}'
    loaded = json_loads_sanitized(raw_json)
    assert loaded["msg"] == "x" * 4701 + "\ufffd"
    assert loaded["ok"] == "\U0001f49d"
    dumped = json_dumps_sanitized({"key\ud800": "val\udc9d"}, ensure_ascii=False)
    _assert_utf8_clean(dumped)
    assert json.loads(dumped) == {"key\ufffd": "val\ufffd"}

    # yaml_safe_load_sanitized
    yaml_loaded = yaml_safe_load_sanitized('title: "hello\\uDC9Dworld"\nemoji: "💝"\n')
    assert yaml_loaded["title"] == "hello\ufffdworld"
    assert yaml_loaded["emoji"] == "\U0001f49d"

    # read_text_sanitized with raw invalid UTF-8 bytes
    bad_file = tmp_path / "bad_bytes.txt"
    bad_file.write_bytes(b"prefix-" + b"\xed\xb2\x9d" + b"-mid-" + b"\xff\xfe" + b"-suffix")
    read_clean = read_text_sanitized(bad_file)
    _assert_utf8_clean(read_clean)
    assert read_clean.startswith("prefix-")
    assert read_clean.endswith("-suffix")
    assert "\ufffd" in read_clean


def test_sanitized_base_model_validation_mutation_and_openapi() -> None:
    repro = "x" * 4701 + "\udc9d" + "tail"

    # 1. TelemetryEvent
    ev = TelemetryEvent(
        run_id="r1",
        timestamp="2026-12-01T00:00:00Z",
        event_type="AssistantMessage",
        message=repro,
        tool_input={"arg\ud800": "val\udc9d"},
        tool_output="out\ud83d",
        metadata={"note": "m\udc9d"},
    )
    assert "\ufffd" in (ev.message or "")
    ev.message = repro
    ev.tool_output = "mut\udc9d"
    _assert_utf8_clean(ev.model_dump_json())

    # 2. RunRecordSchema
    run = RunRecordSchema(
        id="run-1",
        architecture_id="arch-1",
        architecture_name="Arch\udc9d",
        architecture_version="1.0.0",
        task_id="task-1",
        task_name="Task\ud800",
        harness="antigravity",
        mode="headless",
        status="completed",
        sandbox_path="/tmp/sb",
        cli_command="agy -p x",
        started_at="2026-12-01T00:00:00Z",
        git_diff=repro,
        changed_files=["a\udc9d.py"],
    )
    run.git_diff = repro
    run.error_message = "err\ud83d"
    dumped_run = run.model_dump_json()
    _assert_utf8_clean(dumped_run)
    assert json.loads(dumped_run)["git_diff"] == "x" * 4701 + "\ufffd" + "tail"

    # 3. AgentArchitecture (including inline MCP block validator ordering)
    arch = AgentArchitecture.model_validate(
        {
            "metadata": {"id": "bp-unicode", "name": "Name\udc9d", "description": repro},
            "orchestrator": {
                "system_prompt": "Orch\udc9d",
                "mcp_servers": [
                    {
                        "inline-mcp": {
                            "command": "python",
                            "args": ["srv\udc9d.py"],
                            "env": {"K\ud800": "V\udc9d"},
                        }
                    }
                ],
            },
        }
    )
    assert arch.metadata.name == "Name\ufffd"
    assert arch.mcp_servers[0].args == ["srv\ufffd.py"]
    assert arch.mcp_servers[0].env == {"K\ufffd": "V\ufffd"}
    arch.orchestrator.system_prompt = repro
    _assert_utf8_clean(arch.model_dump_json())

    # 4. CompilationResult
    comp = CompilationResult(
        architecture_id="bp-unicode",
        architecture_version="1.0.0",
        harness="antigravity",
        files=[CompiledFile(relative_path="GEMINI.md", content=repro, description="desc\udc9d")],
        cli_preview_command="agy",
        interactive_launch_command="agy",
        notes=["note\ud800"],
    )
    comp.files[0].content = repro
    _assert_utf8_clean(comp.model_dump_json())

    # 5. TaskSpec
    task = TaskSpec(id="t1", name="Task\udc9d", prompt=repro)
    task.prompt = repro
    _assert_utf8_clean(task.model_dump_json())

    # 6. AdvisorSuggestion
    adv = AdvisorSuggestion(
        run_id="run-1",
        architecture_id="bp-unicode",
        base_version="1.0.0",
        proposed_version="1.1.0",
        generated_at="2026-12-01T00:00:00Z",
        provider_used="test",
        summary=repro,
        diagnoses=[
            AdvisorDiagnosisItem(
                severity="warning",
                target_component="orch",
                finding="f\udc9d",
                recommendation="r\ud800",
            )
        ],
        changes_made=["chg\udc9d"],
        proposed_blueprint=arch,
        unified_yaml_diff=repro,
    )
    adv.unified_yaml_diff = repro
    _assert_utf8_clean(adv.model_dump_json())

    # 7. AppUserConfig
    cfg = AppUserConfig()
    cfg.token_pricing.providers["anthropic"]["default"].input_per_1m = 3.0
    cfg.token_pricing.model_overrides["bad\udc9d"] = cfg.token_pricing.providers["anthropic"]["default"]
    _assert_utf8_clean(cfg.model_dump_json())

    # 8. SanitizedJSONResponse direct rendering & FastAPI OpenAPI schema generation
    resp = SanitizedJSONResponse({"bad\ud800": repro})
    rendered = resp.body.decode("utf-8")
    _assert_utf8_clean(rendered)
    assert "\ufffd" in rendered

    openapi_schema = app.openapi()
    assert "paths" in openapi_schema
    _assert_utf8_clean(json_dumps_sanitized(openapi_schema))


def test_poisoned_sqlite_reload_flows_return_clean_utf8(client: TestClient) -> None:
    run_id = f"run-poison-{uuid.uuid4().hex[:8]}"
    pad = "x" * 4701
    poisoned_escape = pad + "\\udc9d" + "tail"
    expected_clean = pad + "\ufffd" + "tail"

    found_bp = get_blueprint("solo-generalist")
    assert found_bp is not None
    bp, _, _ = found_bp

    poisoned_changed_files_json = '["' + poisoned_escape + '.py"]'
    poisoned_eval_dict = EvaluationReport(
        run_id=run_id,
        architecture_id=bp.metadata.id,
        architecture_name=bp.metadata.name,
        task_id="bugfix-auth-token",
        task_name="Poison Task",
        harness="antigravity",
        evaluated_at="2026-12-01T00:00:00Z",
        git_diff="PLACEHOLDER",
        changed_files=["file.py"],
    ).model_dump(mode="json")
    poisoned_eval_json = json.dumps(poisoned_eval_dict).replace("PLACEHOLDER", poisoned_escape)

    poisoned_tool_input_json = '{"payload": "' + poisoned_escape + '"}'
    poisoned_metadata_json = '{"step_index": 1, "raw": "' + poisoned_escape + '"}'

    advisor_payload_dict = AdvisorSuggestion(
        run_id=run_id,
        architecture_id=bp.metadata.id,
        base_version="1.0.0",
        proposed_version="1.1.0",
        generated_at="2026-12-01T00:00:00Z",
        provider_used="test-advisor",
        summary="PLACEHOLDER_SUMMARY",
        diagnoses=[],
        changes_made=["ok"],
        proposed_blueprint=bp,
        unified_yaml_diff="PLACEHOLDER_DIFF",
    ).model_dump(mode="json")
    poisoned_advisor_json = (
        json.dumps(advisor_payload_dict)
        .replace("PLACEHOLDER_SUMMARY", poisoned_escape)
        .replace("PLACEHOLDER_DIFF", poisoned_escape)
    )

    try:
        with get_conn() as conn:
            conn.execute(
                """
                INSERT INTO runs (
                    id, architecture_id, architecture_name, architecture_version,
                    task_id, task_name, harness, mode, status, sandbox_path,
                    cli_command, started_at, completed_at, git_diff,
                    changed_files_json, evaluation_json, blueprint_snapshot_json, error_message
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    bp.metadata.id,
                    bp.metadata.name,
                    bp.metadata.version,
                    "bugfix-auth-token",
                    "Poison Task",
                    "antigravity",
                    "headless",
                    "completed",
                    "",
                    "agy",
                    "2026-12-01T00:00:00Z",
                    "2026-12-01T00:01:00Z",
                    pad + "diff",
                    poisoned_changed_files_json,
                    poisoned_eval_json,
                    None,
                    "err-utf8-\U0001f49d",
                ),
            )
            conn.execute(
                """
                INSERT INTO telemetry_events (
                    run_id, timestamp, source, event_type, agent_id,
                    tool_name, tool_input_json, tool_output, status, duration_ms,
                    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                    cost_usd, message, metadata_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    "2026-12-01T00:00:01Z",
                    "transcript",
                    "PreToolUse",
                    "root_orchestrator",
                    "read_file",
                    poisoned_tool_input_json,
                    pad + "out",
                    "ok",
                    12.0,
                    100,
                    50,
                    0,
                    0,
                    0.001,
                    pad + "msg",
                    poisoned_metadata_json,
                ),
            )
            conn.execute(
                """
                INSERT INTO advisor_suggestions (run_id, architecture_id, generated_at, payload_json)
                VALUES (?, ?, ?, ?)
                """,
                (run_id, bp.metadata.id, "2026-12-01T00:02:00Z", poisoned_advisor_json),
            )

        # GET /api/runs
        r_list = client.get("/api/runs")
        assert r_list.status_code == 200
        _assert_utf8_clean(r_list.content.decode("utf-8"))
        matched = [item for item in r_list.json() if item["id"] == run_id]
        assert len(matched) == 1
        assert matched[0]["changed_files"] == [expected_clean + ".py"]
        assert matched[0]["evaluation"]["git_diff"] == expected_clean

        # GET /api/runs/{id}
        r_one = client.get(f"/api/runs/{run_id}")
        assert r_one.status_code == 200
        _assert_utf8_clean(r_one.content.decode("utf-8"))
        assert r_one.json()["evaluation"]["git_diff"] == expected_clean

        # GET /api/runs/{id}/telemetry
        r_tel = client.get(f"/api/runs/{run_id}/telemetry")
        assert r_tel.status_code == 200
        _assert_utf8_clean(r_tel.content.decode("utf-8"))
        evs = r_tel.json()
        assert len(evs) == 1
        assert evs[0]["tool_input"]["payload"] == expected_clean
        assert evs[0]["metadata"]["raw"] == expected_clean
        assert evs[0]["tool_output"] == pad + "out"

        # GET /api/runs/{id}/log
        r_log = client.get(f"/api/runs/{run_id}/log")
        assert r_log.status_code == 200
        _assert_utf8_clean(r_log.content.decode("utf-8"))
        assert pad + "msg" in r_log.json()["log"]

        # GET /api/evaluations/runs/{id}/advisor
        r_adv = client.get(f"/api/evaluations/runs/{run_id}/advisor")
        assert r_adv.status_code == 200
        _assert_utf8_clean(r_adv.content.decode("utf-8"))
        assert r_adv.json()["summary"] == expected_clean
        assert r_adv.json()["unified_yaml_diff"] == expected_clean
    finally:
        delete_run(run_id)


def test_db_persistence_sanitizes_mutated_raw_surrogates_on_write() -> None:
    run_id = f"run-mutdb-{uuid.uuid4().hex[:8]}"
    pad = "x" * 4701
    mutated = pad + "\udc9d" + "tail"
    expected = pad + "\ufffd" + "tail"

    found_bp = get_blueprint("solo-generalist")
    assert found_bp is not None
    bp, _, _ = found_bp

    try:
        run = RunRecordSchema(
            id=run_id,
            architecture_id=bp.metadata.id,
            architecture_name=bp.metadata.name,
            architecture_version=bp.metadata.version,
            task_id="bugfix-auth-token",
            task_name="Mutated DB Write Test",
            harness="antigravity",
            mode="headless",
            status="completed",
            sandbox_path="/tmp/sb",
            cli_command="agy",
            started_at="2026-12-01T00:00:00Z",
        )
        run.git_diff = mutated
        run.error_message = "err\ud800"
        run.changed_files = ["file\udc9d.py"]
        save_run(run, blueprint_snapshot={"bad\udc9d": mutated})

        ev = TelemetryEvent(
            run_id=run_id,
            timestamp="2026-12-01T00:00:01Z",
            event_type="AssistantMessage",
            message="ok",
        )
        ev.message = mutated
        ev.tool_output = "out\ud83d"
        ev.tool_input = {"k\ud800": mutated}
        ev.metadata = {"step_index": 3, "note": "m\udc9d"}
        saved_ev = append_telemetry_event(ev)
        assert saved_ev.message == expected

        # Also exercise coalescing path with raw mutated surrogate
        ev2 = TelemetryEvent(
            run_id=run_id,
            timestamp="2026-12-01T00:00:02Z",
            event_type="AssistantMessage",
            message="ok",
        )
        ev2.message = "+chunk\udc9d"
        ev2.metadata = {"step_index": 3}
        append_telemetry_event(ev2)

        adv = AdvisorSuggestion(
            run_id=run_id,
            architecture_id=bp.metadata.id,
            base_version="1.0.0",
            proposed_version="1.1.0",
            generated_at="2026-12-01T00:02:00Z",
            provider_used="test",
            summary="ok",
            diagnoses=[],
            changes_made=[],
            proposed_blueprint=bp,
            unified_yaml_diff="ok",
        )
        adv.summary = mutated
        adv.unified_yaml_diff = "diff\udc9d"
        save_advisor_suggestion(adv)

        loaded_run = get_run(run_id)
        assert loaded_run is not None
        assert loaded_run.git_diff == expected
        assert loaded_run.error_message == "err\ufffd"
        assert loaded_run.changed_files == ["file\ufffd.py"]

        loaded_events = list_telemetry_events(run_id)
        assert len(loaded_events) == 1
        assert loaded_events[0].message == expected + "+chunk\ufffd"
        assert loaded_events[0].tool_output == "out\ufffd"

        loaded_adv = get_latest_advisor_suggestion(run_id)
        assert loaded_adv is not None
        assert loaded_adv.summary == expected
        assert loaded_adv.unified_yaml_diff == "diff\ufffd"
    finally:
        delete_run(run_id)


def test_http_exception_handler_sanitizes_surrogate_detail(client: TestClient) -> None:
    route_path = f"/_test_surrogate_http_exc_{uuid.uuid4().hex[:6]}"
    if not any(getattr(r, "path", None) == route_path for r in app.routes):
        @app.get(route_path)
        def _raise_surrogate_exc():
            raise HTTPException(status_code=400, detail="bad\udc9ddetail")

    res = client.get(route_path)
    assert res.status_code == 400
    _assert_utf8_clean(res.content.decode("utf-8"))
    assert res.json()["detail"] == "bad\ufffddetail"


def test_stream_parsers_and_local_jsonl_ingestion(tmp_path: Path) -> None:
    pad = "x" * 4701

    # 1. Antigravity text_delta > 4701 + \udc9d
    agy_line = '{"event": "step_update", "step_update": {"step_type": "agent_response", "step_index": 7, "text_delta": "' + pad + '\\udc9dtail"}}'
    agy_ev = parse_stream_json_line("r-agy", "antigravity", agy_line)
    assert agy_ev is not None
    assert agy_ev.message == pad + "\ufffdtail"
    _assert_utf8_clean(agy_ev.model_dump_json())

    # 2. Claude stream-json
    claude_line = '{"type": "assistant", "message": {"content": [{"type": "text", "text": "hello\\udc9dclaude"}]}}'
    claude_ev = parse_stream_json_line("r-claude", "claude_code", claude_line)
    assert claude_ev is not None
    assert claude_ev.message == "hello\ufffdclaude"
    _assert_utf8_clean(claude_ev.model_dump_json())

    # 3. OpenCode JSON event
    oc_line = '{"tokens": {"input": 10, "output": 5}, "text": "hello\\ud800opencode"}'
    oc_ev = parse_stream_json_line("r-oc", "opencode", oc_line)
    assert oc_ev is not None
    assert oc_ev.message == "hello\ufffdopencode"
    _assert_utf8_clean(oc_ev.model_dump_json())

    # 4. ingest_local_telemetry_jsonl with raw invalid UTF-8 bytes + \udc9d escape
    eval_dir = tmp_path / ".harness-eval"
    eval_dir.mkdir(parents=True)
    jsonl_path = eval_dir / "telemetry.jsonl"
    raw_bytes = (
        b'{"run_id": "ignored", "timestamp": "2026-12-01T00:00:00Z", "event_type": "AssistantMessage", "message": "raw-'
        + b"\xed\xb2\x9d"
        + b'-esc-\\udc9d"}\n'
    )
    jsonl_path.write_bytes(raw_bytes)
    ingested = ingest_local_telemetry_jsonl("r-local", tmp_path)
    assert len(ingested) == 1
    assert ingested[0].run_id == "r-local"
    assert "\ufffd" in (ingested[0].message or "")
    _assert_utf8_clean(ingested[0].model_dump_json())


def test_post_telemetry_raw_surrogate_escape_and_cleanup(client: TestClient) -> None:
    run_id = f"run-post-{uuid.uuid4().hex[:8]}"
    pad = "x" * 4701

    try:
        save_run(
            RunRecordSchema(
                id=run_id,
                architecture_id="solo-generalist",
                architecture_name="Solo Generalist",
                architecture_version="1.0.0",
                task_id="bugfix-auth-token",
                task_name="Test",
                harness="antigravity",
                mode="interactive",
                status="running",
                sandbox_path="",
                cli_command="agy",
                started_at="2026-12-01T00:00:00Z",
            )
        )
        raw_body = (
            b'{"run_id": "'
            + run_id.encode("utf-8")
            + b'", "timestamp": "2026-12-01T00:00:00Z", "source": "hook", '
            b'"event_type": "AssistantMessage", "agent_id": "root_orchestrator", '
            b'"message": "'
            + pad.encode("utf-8")
            + b'\\udc9dtail"}'
        )
        res = client.post(
            f"/api/runs/{run_id}/telemetry",
            content=raw_body,
            headers={"Content-Type": "application/json"},
        )
        assert res.status_code == 200
        _assert_utf8_clean(res.content.decode("utf-8"))
        assert res.json()["message"] == pad + "\ufffdtail"

        # Verify persisted reload is also clean
        tel_res = client.get(f"/api/runs/{run_id}/telemetry")
        assert tel_res.status_code == 200
        assert tel_res.json()[0]["message"] == pad + "\ufffdtail"
    finally:
        delete_run(run_id)


def test_compile_preview_with_corrupt_skill_dir_and_mcp_catalog_with_surrogates(
    client: TestClient, tmp_path: Path
) -> None:
    # 1. Folder-backed SkillSpec with raw non-UTF-8 bytes & \uDC9D frontmatter
    skill_dir = tmp_path / "dirty-skill"
    skill_dir.mkdir(parents=True)
    skill_md = skill_dir / "SKILL.md"
    skill_md.write_bytes(
        b'---\nname: dirty-skill\ndescription: "Skill \\uDC9D desc"\n---\n\nBody with raw bytes: '
        + b"\xed\xb2\x9d"
        + b" and tail.\n"
    )
    bp = AgentArchitecture(
        metadata=BlueprintMetadata(id="preview-unicode", name="Preview Unicode"),
        skills=[
            SkillSpec(
                id="dirty-skill",
                name="Dirty Skill",
                description="Desc",
                source_dir=str(skill_dir),
            )
        ],
    )
    comp_res = client.post(
        "/api/blueprints/compile-preview",
        json={"blueprint": bp.model_dump(mode="json"), "harness": "antigravity"},
    )
    assert comp_res.status_code == 200
    _assert_utf8_clean(comp_res.content.decode("utf-8"))
    comp_json = comp_res.json()
    skill_files = [f for f in comp_json["files"] if f["relative_path"].endswith("dirty-skill/SKILL.md")]
    assert len(skill_files) == 1
    assert "\ufffd" in skill_files[0]["content"]

    # 2. GET /api/blueprints/mcp-catalog with workspace mcp.json containing \udc9d
    ws_dir = tmp_path / "ws"
    ws_dir.mkdir()
    mcp_json_path = ws_dir / "mcp.json"
    mcp_json_path.write_text(
        '{"mcpServers": {"dirty-srv": {"command": "python", "args": ["x\\udc9dy.py"], "description": "desc\\ud800"}}}',
        encoding="utf-8",
    )
    cat_res = client.get("/api/blueprints/mcp-catalog", params={"workspace_dir": str(ws_dir)})
    assert cat_res.status_code == 200
    _assert_utf8_clean(cat_res.content.decode("utf-8"))
    srvs = {s["id"]: s for s in cat_res.json()["mcp_servers"]}
    assert "dirty-srv" in srvs
    assert srvs["dirty-srv"]["args"] == ["x\ufffdy.py"]
    assert srvs["dirty-srv"]["description"] == "desc\ufffd"


def test_generated_hook_runner_sanitizes_surrogate_stdin_to_telemetry_jsonl(tmp_path: Path) -> None:
    found = get_blueprint("planner-coder-verifier")
    assert found is not None
    bp, _, _ = found

    compiled_files = generate_harness_eval_files(bp, harness="claude_code", run_id="preview-run")
    for cf in compiled_files:
        dest = tmp_path / cf.relative_path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(cf.content, encoding="utf-8")

    hook_script = tmp_path / ".harness-eval" / "hook_runner.py"
    stdin_bytes = (
        b'{"tool_name": "Read", "tool_input": {"path": "'
        + b"x" * 4701
        + b'\\udc9d.py"}}'
    )
    proc = subprocess.run(
        [sys.executable, str(hook_script), "PreToolUse"],
        cwd=str(tmp_path),
        input=stdin_bytes,
        capture_output=True,
    )
    assert proc.returncode == 0

    telemetry_jsonl = tmp_path / ".harness-eval" / "telemetry.jsonl"
    assert telemetry_jsonl.exists()
    raw_text = telemetry_jsonl.read_text(encoding="utf-8", errors="strict")
    _assert_utf8_clean(raw_text)
    lines = [json.loads(ln) for ln in raw_text.splitlines() if ln.strip()]
    assert len(lines) == 1
    assert lines[0]["tool_input"]["path"] == ("x" * 4701) + "\ufffd.py"


async def test_yaml_storage_config_sse_and_deterministic_verifiers(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import app.config as cfg_mod

    # 1. YAML roundtrip with surrogate escape and mutated field
    bp = yaml_to_blueprint(
        'api_version: harnessforge/v1\nkind: AgentArchitecture\n'
        'metadata:\n  id: yml-uni\n  name: "Name\\uDC9D"\n  description: "ok"\n'
    )
    assert bp.metadata.name == "Name\ufffd"
    bp.metadata.description = "mut\ud800desc"
    dumped_bp_yaml = blueprint_to_yaml(bp)
    _assert_utf8_clean(dumped_bp_yaml)
    assert "mut\ufffddesc" in dumped_bp_yaml

    task = yaml_to_task(
        'api_version: harnessforge/v1\nkind: TaskSpec\nid: t-uni\n'
        'name: "Task\\uDC9D"\nprompt: "Do\\uD800"\n'
    )
    assert task.name == "Task\ufffd"
    task.prompt = "mut\udc9dprompt"
    dumped_task_yaml = task_to_yaml(task)
    _assert_utf8_clean(dumped_task_yaml)
    assert "mut\ufffdprompt" in dumped_task_yaml

    # 2. get_app_config with poisoned app_config.json
    temp_cfg_path = tmp_path / "app_config.json"
    temp_cfg_path.write_text(
        '{"target_harness": "antigravity", "harness_locked": false, '
        '"token_pricing": {"model_overrides": {"m\\udc9d": {"input_per_1m": 1.0, "output_per_1m": 2.0, "cache_read_per_1m": 0.1}}}}',
        encoding="utf-8",
    )
    monkeypatch.setattr(cfg_mod, "APP_CONFIG_PATH", temp_cfg_path)
    loaded_cfg = cfg_mod.get_app_config()
    assert "m\ufffd" in loaded_cfg.token_pricing.model_overrides
    _assert_utf8_clean(loaded_cfg.model_dump_json())

    # 3. Deterministic verifier reading file with invalid UTF-8 bytes
    sample_doc = tmp_path / "doc.md"
    sample_doc.write_bytes(b"# Title\nContent " + b"\xed\xb2\x9d" + b" ok\n")
    res_list, score, req_ok = run_deterministic_verifiers(
        [
            VerificationCheck(
                id="regex_chk",
                name="Regex Check",
                type="file_contains_regex",
                target_path="doc.md",
                pattern="Content",
            )
        ],
        tmp_path,
        git_diff="diff\udc9d",
    )
    assert req_ok is True
    assert score == 100.0
    _assert_utf8_clean(res_list[0].model_dump_json())

    # 4. SSE stream yields clean UTF-8 frame for poisoned SQLite telemetry row
    run_id = f"run-sse-{uuid.uuid4().hex[:8]}"
    try:
        save_run(
            RunRecordSchema(
                id=run_id,
                architecture_id="solo-generalist",
                architecture_name="Solo Generalist",
                architecture_version="1.0.0",
                task_id="bugfix-auth-token",
                task_name="SSE Test",
                harness="antigravity",
                mode="headless",
                status="completed",
                sandbox_path="",
                cli_command="agy",
                started_at="2026-12-01T00:00:00Z",
            )
        )
        with get_conn() as conn:
            conn.execute(
                """
                INSERT INTO telemetry_events (
                    run_id, timestamp, source, event_type, agent_id,
                    tool_name, tool_input_json, tool_output, status, duration_ms,
                    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                    cost_usd, message, metadata_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    "2026-12-01T00:00:01Z",
                    "transcript",
                    "AssistantMessage",
                    "root_orchestrator",
                    None,
                    '{"arg": "' + ("x" * 4701) + '\\udc9d"}',
                    None,
                    "ok",
                    5.0,
                    10,
                    5,
                    0,
                    0,
                    0.0,
                    "sse-msg",
                    "{}",
                ),
            )
        sse_resp = await api_stream_telemetry_sse(run_id)
        gen = sse_resp.body_iterator
        first_chunk = await anext(gen)
        await gen.aclose()
        chunk_str = first_chunk.decode("utf-8") if isinstance(first_chunk, bytes) else first_chunk
        _assert_utf8_clean(chunk_str)
        assert "\ufffd" in chunk_str
    finally:
        delete_run(run_id)

