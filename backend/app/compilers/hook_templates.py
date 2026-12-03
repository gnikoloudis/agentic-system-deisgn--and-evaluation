"""Generator for .harness-eval/hook_runner.py and topology state-machine configuration."""

from __future__ import annotations

from typing import List

from app.schemas.blueprint import AgentArchitecture, CompiledFile, HarnessType
from app.utils.unicode import json_dumps_sanitized


def generate_harness_eval_files(
    blueprint: AgentArchitecture,
    harness: HarnessType,
    run_id: str,
    server_url: str = "http://127.0.0.1:8765",
) -> List[CompiledFile]:
    """Generate the injected .harness-eval/ runtime scripts for dual-mode topology enforcement and real-time telemetry."""

    subagent_map = {
        sa.id: {
            "name": sa.name,
            "allow_write": sa.permissions.allow_write,
            "allow_shell": sa.permissions.allow_shell,
            "allowed_commands": sa.permissions.allowed_commands,
            "blocked_commands": sa.permissions.blocked_commands,
        }
        for sa in blueprint.subagents
    }

    pattern_cfg_dict = blueprint.topology.pattern_config.model_dump(mode="json")
    topology_config = {
        "run_id": run_id,
        "architecture_id": blueprint.metadata.id,
        "harness": harness,
        "server_url": server_url.rstrip("/"),
        "pattern": blueprint.topology.pattern,
        "pattern_config": pattern_cfg_dict,
        "enforcement_mode": blueprint.topology.enforcement_mode,
        "entry_node": blueprint.topology.entry_node,
        "orchestrator": {
            "id": blueprint.orchestrator.id,
            "allow_write": blueprint.orchestrator.permissions.allow_write,
            "allow_shell": blueprint.orchestrator.permissions.allow_shell,
            "allowed_commands": blueprint.orchestrator.permissions.allowed_commands,
            "blocked_commands": blueprint.orchestrator.permissions.blocked_commands,
        },
        "subagents": subagent_map,
        "edges": [e.model_dump() for e in blueprint.workflow_handoff_edges()],
        "hooks": [h.model_dump() for h in blueprint.hooks],
    }

    initial_state = {
        "run_id": run_id,
        "active_agent": blueprint.orchestrator.id,
        "visited_nodes": [blueprint.orchestrator.id],
        "edge_counts": {},
        "tool_calls_count": 0,
        "violations_blocked": 0,
        "iterations": 0,
        "repair_cycles": 0,
        "peer_handoffs": 0,
        "debate_rounds": 0,
        "last_gate_passed": None,
        "escalated": False,
    }

    hook_runner_script = '''#!/usr/bin/env python3
"""HarnessForge Runtime Topology Enforcer & Telemetry Emitter (.harness-eval/hook_runner.py)."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
# If executed from inside `.agents/.harness-eval/`, also mirror state/telemetry to workspace root `.harness-eval/`
ROOT_EVAL_DIR = (
    EVAL_DIR.parent.parent / ".harness-eval"
    if EVAL_DIR.parent.name in (".agents", ".agent")
    else EVAL_DIR
)
CONFIG_PATH = EVAL_DIR / "topology_config.json"
STATE_PATH = ROOT_EVAL_DIR / "state.json" if ROOT_EVAL_DIR.exists() else EVAL_DIR / "state.json"
TELEMETRY_LOG = ROOT_EVAL_DIR / "telemetry.jsonl" if ROOT_EVAL_DIR.exists() else EVAL_DIR / "telemetry.jsonl"

WRITE_TOOL_PATTERNS = re.compile(r"^(Write|Edit|MultiEdit|CreateFile|write_file|edit_file|patch)$", re.IGNORECASE)
SHELL_TOOL_PATTERNS = re.compile(r"^(Bash|run_command|shell|terminal|exec)$", re.IGNORECASE)
SUBAGENT_TOOL_PATTERNS = re.compile(r"^(Task|Agent|invoke_subagent|subagent|dispatch_agent)$", re.IGNORECASE)
_SURROGATE_RE = re.compile(r"[\\ud800-\\udfff]")


def _sanitize_surrogates(value: str) -> str:
    try:
        value.encode("utf-8")
        return value
    except UnicodeEncodeError:
        return _SURROGATE_RE.sub("\\ufffd", value)


def _sanitize_data(obj):
    if isinstance(obj, str):
        return _sanitize_surrogates(obj)
    if isinstance(obj, dict):
        return {_sanitize_data(k): _sanitize_data(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_sanitize_data(v) for v in obj]
    if isinstance(obj, tuple):
        return tuple(_sanitize_data(v) for v in obj)
    if isinstance(obj, set):
        return {_sanitize_data(v) for v in obj}
    return obj


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def load_json(path: Path, default: dict) -> dict:
    try:
        if path.exists():
            raw = _sanitize_surrogates(path.read_text(encoding="utf-8", errors="replace"))
            data = _sanitize_data(json.loads(raw))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return default


def save_json(path: Path, payload: dict) -> None:
    try:
        clean_payload = _sanitize_data(payload)
        path.parent.mkdir(parents=True, exist_ok=True)
        serialized = json.dumps(clean_payload, indent=2)
        path.write_text(serialized, encoding="utf-8", errors="replace")
        if path != EVAL_DIR / "state.json" and EVAL_DIR.exists():
            (EVAL_DIR / "state.json").write_text(serialized, encoding="utf-8", errors="replace")
    except Exception:
        pass


def emit_telemetry(config: dict, event_payload: dict) -> None:
    """Append event to local JSONL and fire-and-forget POST to HarnessForge server."""
    clean_payload = _sanitize_data(event_payload)
    try:
        TELEMETRY_LOG.parent.mkdir(parents=True, exist_ok=True)
        with TELEMETRY_LOG.open("a", encoding="utf-8", errors="replace") as f:
            f.write(json.dumps(clean_payload) + "\\n")
    except Exception:
        pass

    server_url = config.get("server_url")
    run_id = config.get("run_id")
    if not server_url or not run_id or run_id == "preview-run":
        return

    url = f"{server_url}/api/runs/{run_id}/telemetry"
    try:
        req = urllib.request.Request(
            url,
            data=json.dumps(clean_payload).encode("utf-8", errors="replace"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=1.5):
            pass
    except Exception:
        pass


def detect_target_subagent(tool_name: str, tool_input: dict, subagents: dict) -> str | None:
    """Detect if a tool invocation is actually invoking/delegating to a subagent (not merely defining or reading it)."""
    t_lower = (tool_name or "").lower()
    if SUBAGENT_TOOL_PATTERNS.match(t_lower):
        for key in ("subagent_type", "agent", "name", "Name", "TypeName", "recipient", "target", "Role"):
            val = tool_input.get(key)
            if isinstance(val, str) and val in subagents:
                return val
        raw = json.dumps(tool_input).lower()
        for sa_id in subagents:
            if sa_id.lower() in raw:
                return sa_id
    return None


def estimate_tool_tokens(tool_name: str, tool_input: dict) -> tuple[int, int, float]:
    """Estimate input/output tokens and cost for hook-captured tool steps."""
    raw_len = len(json.dumps(tool_input))
    in_tok = max(320, min(4800, 350 + raw_len // 3))
    t_lower = (tool_name or "").lower()
    if t_lower in ("write_file", "edit_file", "write", "edit", "createfile"):
        out_tok = max(450, min(6500, 300 + raw_len // 4))
    elif t_lower in ("invoke_subagent", "task", "agent"):
        out_tok = 620
    else:
        out_tok = 210
    cost_usd = round((in_tok * 3.0 + out_tok * 15.0) / 1_000_000, 6)
    return in_tok, out_tok, cost_usd


def print_hook_stdout(is_antigravity: bool, hook_event: str, decision: str = "allow", reason: str = "") -> None:
    """Emit official Antigravity JSON stdout contract when running under Antigravity hooks.json."""
    if not is_antigravity:
        return
    if hook_event == "PreToolUse":
        payload = {"decision": decision}
        if reason:
            payload["reason"] = reason
        sys.stdout.write(json.dumps(payload) + "\\n")
        sys.stdout.flush()
    elif hook_event == "PostToolUse":
        sys.stdout.write("{}\\n")
        sys.stdout.flush()
    elif hook_event == "Stop":
        payload = {"decision": decision}
        if reason:
            payload["reason"] = reason
        sys.stdout.write(json.dumps(payload) + "\\n")
        sys.stdout.flush()


def _block_violation(
    config: dict,
    state: dict,
    is_antigravity: bool,
    hook_event: str,
    agent_id: str,
    tool_name: str,
    tool_input: dict,
    elapsed_ms: float,
    msg: str,
    tool_output: str | None = None,
) -> int:
    state["violations_blocked"] = state.get("violations_blocked", 0) + 1
    save_json(STATE_PATH, state)
    ev = {
        "run_id": config.get("run_id", "preview-run"),
        "timestamp": utc_now(),
        "source": "hook",
        "event_type": "TopologyViolation",
        "agent_id": agent_id,
        "tool_name": tool_name or None,
        "tool_input": tool_input,
        "status": "blocked",
        "duration_ms": elapsed_ms,
        "message": msg,
    }
    if tool_output is not None:
        ev["tool_output"] = tool_output
    emit_telemetry(config, ev)
    if is_antigravity:
        print_hook_stdout(True, hook_event, decision="deny", reason=msg)
        return 0
    sys.stderr.write(msg + "\\n")
    return 2


def _select_target_edge(edges: list, active_agent: str, delegated_subagent: str, visited: set) -> dict | None:
    target_edges = [e for e in edges if e.get("target") == delegated_subagent]
    if not target_edges:
        return None
    exact = [e for e in target_edges if e.get("source") == active_agent]
    if exact:
        return exact[0]
    if delegated_subagent in visited:
        cyclic = [
            e
            for e in target_edges
            if e.get("edge_type") in ("loopback", "peer", "tool_signal") or not e.get("required", True)
        ]
        if cyclic:
            return cyclic[0]
    return target_edges[0]


def main() -> int:
    hook_event = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("HARNESS_HOOK_EVENT", "PreToolUse")
    config = load_json(CONFIG_PATH, {})
    orch_id = config.get("orchestrator", {}).get("id") or config.get("entry_node") or "root_orchestrator"
    pattern = str(config.get("pattern") or "generator-verifier-loop")
    pattern_config = config.get("pattern_config") if isinstance(config.get("pattern_config"), dict) else {}
    now_epoch = time.time()
    state = load_json(
        STATE_PATH,
        {
            "run_id": config.get("run_id", "unknown"),
            "active_agent": orch_id,
            "visited_nodes": [orch_id],
            "edge_counts": {},
            "tool_calls_count": 0,
            "violations_blocked": 0,
            "iterations": 0,
            "repair_cycles": 0,
            "peer_handoffs": 0,
            "debate_rounds": 0,
            "last_gate_passed": None,
            "escalated": False,
            "last_event_epoch": now_epoch,
        },
    )
    state.setdefault("iterations", 0)
    state.setdefault("repair_cycles", 0)
    state.setdefault("peer_handoffs", 0)
    state.setdefault("debate_rounds", 0)
    state.setdefault("last_gate_passed", None)
    state.setdefault("escalated", False)

    stdin_data = {}
    if not sys.stdin.isatty():
        try:
            if hasattr(sys.stdin, "reconfigure"):
                sys.stdin.reconfigure(encoding="utf-8", errors="replace")
            raw_in = _sanitize_surrogates(sys.stdin.read().strip()) if os.environ.get("HARNESS_READ_STDIN") != "0" else ""
            if raw_in:
                loaded_in = _sanitize_data(json.loads(raw_in))
                if isinstance(loaded_in, dict):
                    stdin_data = loaded_in
        except Exception:
            stdin_data = {}

    is_antigravity = (
        config.get("harness") == "antigravity"
        or "toolCall" in stdin_data
        or "hookEventName" in stdin_data
        or "conversationId" in stdin_data
    )

    # Support both Claude Code (`tool_name`, `tool_input`) and Antigravity (`toolCall.name`, `toolCall.args`)
    tool_call_obj = stdin_data.get("toolCall") if isinstance(stdin_data.get("toolCall"), dict) else {}
    tool_name = (
        stdin_data.get("tool_name")
        or stdin_data.get("tool")
        or tool_call_obj.get("name")
        or os.environ.get("HARNESS_TOOL_NAME")
        or ""
    )
    tool_input = (
        stdin_data.get("tool_input")
        or stdin_data.get("input")
        or tool_call_obj.get("args")
        or {}
    )
    if not isinstance(tool_input, dict):
        tool_input = {"raw": str(tool_input)}

    if stdin_data.get("transcriptPath"):
        state["transcript_path"] = stdin_data["transcriptPath"]

    last_epoch = float(state.get("last_event_epoch") or now_epoch)
    elapsed_ms = round(max(120.0, min(45000.0, (now_epoch - last_epoch) * 1000.0)), 2)
    state["last_event_epoch"] = now_epoch

    active_agent = state.get("active_agent", orch_id)
    subagents = config.get("subagents", {})
    enforce = config.get("enforcement_mode", "dual") in ("hook", "dual")

    # Check if this tool call delegates to a subagent
    delegated_subagent = detect_target_subagent(tool_name, tool_input, subagents)
    if hook_event == "PreToolUse" and delegated_subagent:
        edges = config.get("edges", [])
        visited = set(state.get("visited_nodes", [orch_id]))
        target_edge = _select_target_edge(edges, active_agent, delegated_subagent, visited) if edges else None

        if enforce and edges and SUBAGENT_TOOL_PATTERNS.match(tool_name or ""):
            if pattern == "swarm-p2p":
                next_handoffs = int(state.get("peer_handoffs", 0)) + 1
                state["peer_handoffs"] = next_handoffs
                max_handoffs = int(pattern_config.get("max_peer_handoffs", 8))
                if bool(pattern_config.get("deadlock_guard", True)) and next_handoffs > max_handoffs:
                    msg = (
                        f"[HarnessForge Swarm Deadlock Guard] Max peer handoffs ({max_handoffs}) exceeded "
                        f"on transition -> `{delegated_subagent}`."
                    )
                    return _block_violation(
                        config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
                    )
            elif target_edge is not None:
                target_order = target_edge.get("order", 1)
                edge_id = target_edge.get("id", f"e_{delegated_subagent}")
                max_loops = target_edge.get("max_loops", 3)
                current_loops = state.get("edge_counts", {}).get(edge_id, 0)

                if pattern == "gated-verification":
                    gate_visited = any("gate" in v.lower() for v in visited)
                    is_remediation = (
                        target_edge.get("edge_type") == "loopback"
                        or (delegated_subagent in visited and gate_visited and "gate" not in delegated_subagent.lower())
                    )
                    if is_remediation:
                        max_iter = int(pattern_config.get("max_iterations", 5))
                        curr_iter = int(state.get("iterations", 0))
                        if curr_iter >= max_iter:
                            state["escalated"] = True
                            esc_target = str(pattern_config.get("escalation_target") or "human_review")
                            msg = (
                                f"[HarnessForge Gated Verification] Max iterations ({max_iter}) reached; "
                                f"escalate `{delegated_subagent}` to Human Review (`{esc_target}`)."
                            )
                            return _block_violation(
                                config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
                            )
                        state["iterations"] = curr_iter + 1
                        max_loops = max(max_loops, max_iter)

                elif pattern == "debate-consensus":
                    is_debate_repeat = (
                        target_edge.get("edge_type") == "loopback"
                        or (delegated_subagent in visited and target_edge.get("edge_type") in ("peer", "loopback"))
                    )
                    if is_debate_repeat:
                        max_rounds = int(pattern_config.get("max_debate_rounds", 3))
                        curr_rounds = int(state.get("debate_rounds", 0))
                        if curr_rounds >= max_rounds:
                            msg = (
                                f"[HarnessForge Debate Guard] Max debate rounds ({max_rounds}) exceeded "
                                f"for transition -> `{delegated_subagent}`."
                            )
                            return _block_violation(
                                config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
                            )
                        state["debate_rounds"] = curr_rounds + 1
                        max_loops = max(max_loops, max_rounds)

                elif pattern == "neuro-symbolic":
                    harness_visited = any("harness" in v.lower() for v in visited)
                    is_repair = (
                        target_edge.get("edge_type") == "tool_signal"
                        or (delegated_subagent in visited and harness_visited and "harness" not in delegated_subagent.lower())
                    )
                    if is_repair:
                        max_cycles = int(pattern_config.get("max_repair_cycles", 5))
                        curr_cycles = int(state.get("repair_cycles", 0))
                        if curr_cycles >= max_cycles:
                            msg = (
                                f"[HarnessForge Neuro-Symbolic Guard] Max repair cycles ({max_cycles}) exceeded "
                                f"for transition -> `{delegated_subagent}`."
                            )
                            return _block_violation(
                                config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
                            )
                        state["repair_cycles"] = curr_cycles + 1
                        max_loops = max(max_loops, max_cycles)

                if current_loops >= max_loops:
                    msg = (
                        f"[HarnessForge Topology Guard] Max loop count ({max_loops}) exceeded "
                        f"for transition -> `{delegated_subagent}`."
                    )
                    return _block_violation(
                        config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
                    )

                is_cyclic_remediation = (
                    target_edge.get("edge_type") in ("loopback", "tool_signal", "gate_escalate")
                    or (not target_edge.get("required", True) and delegated_subagent in visited)
                )
                is_parallel_pattern = pattern in ("orchestrator-workers", "planner-worker", "parallel-swarm")
                upstream_feeders = {
                    e.get("source")
                    for e in edges
                    if e.get("target") == delegated_subagent and e.get("required", True)
                }

                if not is_cyclic_remediation:
                    for prior in edges:
                        if prior.get("order", 1) < target_order and prior.get("required", True):
                            req_target = prior.get("target")
                            if req_target and req_target in subagents and req_target not in visited:
                                if is_parallel_pattern:
                                    is_dependency = (
                                        req_target == target_edge.get("source")
                                        or req_target in upstream_feeders
                                        or prior.get("target") == delegated_subagent
                                    )
                                    if not is_dependency:
                                        continue
                                msg = (
                                    f"[HarnessForge Topology Guard] Out-of-order subagent call blocked: "
                                    f"Cannot invoke `{delegated_subagent}` (Step {target_order}) before required "
                                    f"subagent `{req_target}` (Step {prior.get('order')}) has run."
                                )
                                return _block_violation(
                                    config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
                                )

                state.setdefault("edge_counts", {})[edge_id] = current_loops + 1

        state["active_agent"] = delegated_subagent
        if delegated_subagent not in state.get("visited_nodes", []):
            state.setdefault("visited_nodes", []).append(delegated_subagent)
        save_json(STATE_PATH, state)
        in_tok, out_tok, cost_usd = estimate_tool_tokens(tool_name, tool_input)
        artifact_schema = None
        if target_edge is not None:
            artifact_schema = target_edge.get("artifact_schema")
        if not artifact_schema and pattern == "artifact-only-pipeline":
            schemas_map = pattern_config.get("artifact_schemas") or {}
            if isinstance(schemas_map, dict):
                artifact_schema = schemas_map.get(delegated_subagent)
        start_msg = f"Handoff to subagent `{delegated_subagent}`"
        if artifact_schema:
            start_msg += f" [Artifact Schema: `{artifact_schema}`]"
        emit_telemetry(
            config,
            {
                "run_id": config.get("run_id", "preview-run"),
                "timestamp": utc_now(),
                "source": "hook",
                "event_type": "SubagentStart",
                "agent_id": delegated_subagent,
                "tool_name": tool_name,
                "tool_input": tool_input,
                "status": "ok",
                "duration_ms": elapsed_ms,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "cost_usd": cost_usd,
                "message": start_msg,
            },
        )
        print_hook_stdout(is_antigravity, "PreToolUse", decision="allow")
        return 0

    # Check custom architecture hooks & permission boundaries on PreToolUse
    if hook_event == "PreToolUse" and enforce:
        agent_cfg = (
            config.get("orchestrator", {})
            if active_agent == orch_id
            else subagents.get(active_agent, {})
        )
        if WRITE_TOOL_PATTERNS.match(tool_name) and not agent_cfg.get("allow_write", True):
            msg = (
                f"[HarnessForge Guardrail] Agent `{active_agent}` has `allow_write: false` "
                f"and cannot invoke `{tool_name}`. Delegate file modifications to an authorized coding subagent."
            )
            return _block_violation(
                config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
            )

        if SHELL_TOOL_PATTERNS.match(tool_name):
            if not agent_cfg.get("allow_shell", True):
                msg = f"[HarnessForge Guardrail] Agent `{active_agent}` has `allow_shell: false`."
                return _block_violation(
                    config, state, is_antigravity, "PreToolUse", active_agent, tool_name, tool_input, elapsed_ms, msg
                )

            cmd_str = str(tool_input.get("command") or tool_input.get("CommandLine") or "")
            for blocked_sub in agent_cfg.get("blocked_commands", []):
                if blocked_sub and blocked_sub in cmd_str:
                    msg = f"[HarnessForge Guardrail] Blocked dangerous command substring: `{blocked_sub}`"
                    if is_antigravity:
                        print_hook_stdout(True, "PreToolUse", decision="deny", reason=msg)
                        return 0
                    sys.stderr.write(msg + "\\n")
                    return 2

        for hook in config.get("hooks", []):
            if hook.get("event") == "PreToolUse" and hook.get("action") == "block":
                target_ag = hook.get("target_agent", "*")
                if target_ag in ("*", active_agent):
                    matcher = hook.get("matcher", ".*")
                    if re.search(matcher, tool_name, re.IGNORECASE):
                        if target_ag == active_agent and not agent_cfg.get("allow_write", True):
                            msg = f"[HarnessForge Hook `{hook.get('id')}`] {hook.get('message')}"
                            if is_antigravity:
                                print_hook_stdout(True, "PreToolUse", decision="deny", reason=msg)
                                return 0
                            sys.stderr.write(msg + "\\n")
                            return 2

    if hook_event == "SubagentStop":
        finished_agent = active_agent
        state["active_agent"] = orch_id
        save_json(STATE_PATH, state)
        emit_telemetry(
            config,
            {
                "run_id": config.get("run_id", "preview-run"),
                "timestamp": utc_now(),
                "source": "hook",
                "event_type": "SubagentStop",
                "agent_id": finished_agent,
                "status": "ok",
                "duration_ms": elapsed_ms,
                "message": f"Subagent `{finished_agent}` returned control to `{orch_id}`",
            },
        )
        return 0

    if hook_event == "Stop":
        visited = set(state.get("visited_nodes", []))
        last_input = str(stdin_data.get("lastUserInput") or "").lower()
        is_health_check_turn = (
            "verify-setup" in last_input
            or "verify setup" in last_input
            or "evaluate-project" in last_input
        )

        if enforce and not is_health_check_turn:
            # 1. Debate-consensus requires a Consensus Judge node visitation
            if pattern == "debate-consensus":
                judge_ids = [sid for sid in subagents if "judge" in sid.lower()]
                if not judge_ids:
                    req_targets = [
                        e.get("target")
                        for e in config.get("edges", [])
                        if e.get("required", True) and e.get("target") in subagents
                    ]
                    if req_targets:
                        judge_ids = [req_targets[-1]]
                if judge_ids and not any(jid in visited for jid in judge_ids):
                    msg = (
                        f"[HarnessForge Debate Consensus Guard] Cannot complete session before "
                        f"Consensus Judge (`{', '.join(judge_ids)}`) has adjudicated."
                    )
                    return _block_violation(
                        config, state, is_antigravity, "Stop", orch_id, "Stop", {}, elapsed_ms, msg
                    )

            # 2. Executable deterministic gate for gated-verification & neuro-symbolic
            verif_cmds = [
                str(c).strip()
                for c in (pattern_config.get("verification_commands") or [])
                if str(c).strip()
            ]
            if (
                pattern in ("gated-verification", "neuro-symbolic")
                and not state.get("escalated")
                and bool(pattern_config.get("run_deterministic_gate"))
                and verif_cmds
            ):
                workspace_root = ROOT_EVAL_DIR.parent
                for cmd in verif_cmds:
                    try:
                        proc = subprocess.run(
                            cmd,
                            shell=True,
                            cwd=str(workspace_root),
                            capture_output=True,
                            text=True,
                            encoding="utf-8",
                            errors="replace",
                            timeout=120,
                        )
                        rc = proc.returncode
                        out_txt = _sanitize_surrogates((proc.stdout or "")[-500:])
                        err_txt = _sanitize_surrogates((proc.stderr or "")[-500:])
                    except Exception as exc:
                        rc = 1
                        out_txt = ""
                        err_txt = _sanitize_surrogates(str(exc))

                    if rc != 0:
                        state["last_gate_passed"] = False
                        if pattern == "gated-verification":
                            next_iter = int(state.get("iterations", 0)) + 1
                            state["iterations"] = next_iter
                            max_iter = int(pattern_config.get("max_iterations", 5))
                            esc_note = ""
                            if next_iter >= max_iter:
                                state["escalated"] = True
                                esc_target = str(pattern_config.get("escalation_target") or "human_review")
                                esc_note = f" Iteration cap ({max_iter}) reached — escalate to `{esc_target}`."
                            msg = (
                                f"[HarnessForge Deterministic Gate] Command `{cmd}` failed (exit_code={rc})."
                                f"{esc_note} stdout: {out_txt.strip()} | stderr: {err_txt.strip()}"
                            )
                        else:
                            next_cyc = int(state.get("repair_cycles", 0)) + 1
                            state["repair_cycles"] = next_cyc
                            max_cyc = int(pattern_config.get("max_repair_cycles", 5))
                            msg = (
                                f"[HarnessForge Neuro-Symbolic Signal] Command `{cmd}` failed (exit_code={rc}, "
                                f"repair_cycle={next_cyc}/{max_cyc}). stdout: {out_txt.strip()} | stderr: {err_txt.strip()}"
                            )
                        return _block_violation(
                            config,
                            state,
                            is_antigravity,
                            "Stop",
                            orch_id,
                            "Bash",
                            {"command": cmd, "exit_code": rc},
                            elapsed_ms,
                            msg,
                            tool_output=f"exit_code={rc}\\n{out_txt}\\n{err_txt}".strip()[:800],
                        )
                state["last_gate_passed"] = True
                save_json(STATE_PATH, state)

            # 3. Standard required-subagent check for non-antigravity harnesses (preserving legacy behavior)
            if not is_antigravity and pattern != "swarm-p2p":
                for edge in config.get("edges", []):
                    target = edge.get("target")
                    if edge.get("required", True) and target in subagents and target not in visited:
                        if not state.get("stop_warned"):
                            state["stop_warned"] = True
                            save_json(STATE_PATH, state)
                            msg = (
                                f"[HarnessForge Topology Guard] Cannot complete task yet: required subagent "
                                f"`{target}` has not been invoked."
                            )
                            emit_telemetry(
                                config,
                                {
                                    "run_id": config.get("run_id", "preview-run"),
                                    "timestamp": utc_now(),
                                    "source": "hook",
                                    "event_type": "TopologyViolation",
                                    "agent_id": orch_id,
                                    "status": "blocked",
                                    "duration_ms": elapsed_ms,
                                    "message": msg,
                                },
                            )
                            sys.stderr.write(msg + "\\n")
                            return 2

        emit_telemetry(
            config,
            {
                "run_id": config.get("run_id", "preview-run"),
                "timestamp": utc_now(),
                "source": "hook",
                "event_type": "SessionStop",
                "agent_id": orch_id,
                "status": "ok",
                "duration_ms": elapsed_ms,
                "message": "Harness session completed",
            },
        )
        print_hook_stdout(is_antigravity, "Stop", decision="allow")
        return 0

    # Record standard PreToolUse / PostToolUse telemetry
    if hook_event in ("PreToolUse", "PostToolUse"):
        # When an invoke_subagent / Task / Agent call completes in PostToolUse, return active_agent to orchestrator
        if hook_event == "PostToolUse" and SUBAGENT_TOOL_PATTERNS.match(tool_name or ""):
            finished_agent = state.get("active_agent", orch_id)
            state["active_agent"] = orch_id
            save_json(STATE_PATH, state)
            emit_telemetry(
                config,
                {
                    "run_id": config.get("run_id", "preview-run"),
                    "timestamp": utc_now(),
                    "source": "hook",
                    "event_type": "SubagentStop",
                    "agent_id": finished_agent,
                    "tool_name": tool_name,
                    "status": "ok",
                    "duration_ms": elapsed_ms,
                    "message": f"Subagent `{finished_agent}` completed delegation",
                },
            )
            print_hook_stdout(is_antigravity, "PostToolUse", decision="allow")
            return 0

        in_tok, out_tok, cost_usd = (0, 0, 0.0)
        if hook_event == "PreToolUse":
            state["tool_calls_count"] = state.get("tool_calls_count", 0) + 1
            save_json(STATE_PATH, state)
            in_tok, out_tok, cost_usd = estimate_tool_tokens(tool_name, tool_input)
        emit_telemetry(
            config,
            {
                "run_id": config.get("run_id", "preview-run"),
                "timestamp": utc_now(),
                "source": "hook",
                "event_type": hook_event,
                "agent_id": active_agent,
                "tool_name": tool_name or "tool",
                "tool_input": tool_input,
                "status": "ok",
                "duration_ms": elapsed_ms if hook_event == "PreToolUse" else 45.0,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "cost_usd": cost_usd,
            },
        )
        print_hook_stdout(is_antigravity, hook_event, decision="allow")

    return 0


if __name__ == "__main__":
    sys.exit(main())
'''

    files: List[CompiledFile] = [
        CompiledFile(
            relative_path=".harness-eval/topology_config.json",
            content=json_dumps_sanitized(topology_config, indent=2),
            description="Compiled topology state machine, permissions, and telemetry endpoint config",
        ),
        CompiledFile(
            relative_path=".harness-eval/state.json",
            content=json_dumps_sanitized(initial_state, indent=2),
            description="Initial runtime state for tracking active node, visited subagents, and loop counters",
        ),
        CompiledFile(
            relative_path=".harness-eval/hook_runner.py",
            content=hook_runner_script,
            description="Dual-mode runtime topology guardrail and real-time telemetry hook emitter",
            executable=True,
        ),
    ]

    if (
        blueprint.topology.pattern == "swarm-p2p"
        and blueprint.topology.pattern_config.blackboard_enabled
    ):
        bb_path = (
            blueprint.topology.pattern_config.blackboard_path or ".harness-eval/blackboard.md"
        ).strip().removeprefix("./").lstrip("/")
        if not bb_path:
            bb_path = ".harness-eval/blackboard.md"
        peer_list = ", ".join(
            [f"`{blueprint.orchestrator.id}`", *[f"`{sa.id}`" for sa in blueprint.subagents]]
        )
        blackboard_seed = (
            f"# Swarm Shared Blackboard — {blueprint.metadata.name}\n\n"
            f"- **Run ID**: `{run_id}`\n"
            f"- **Entry Peer**: `{blueprint.orchestrator.id}`\n"
            f"- **Active Peers**: {peer_list}\n"
            f"- **Max Peer Handoffs**: `{blueprint.topology.pattern_config.max_peer_handoffs}` "
            f"(Deadlock Guard: `{blueprint.topology.pattern_config.deadlock_guard}`)\n\n"
            "## Shared Pub/Sub Findings & Handoff Log\n\n"
            "_Peers append concise discoveries, blockers, and verification status below._\n"
        )
        files.append(
            CompiledFile(
                relative_path=bb_path,
                content=blackboard_seed,
                description="Seed pub/sub shared blackboard for decentralized swarm-p2p coordination",
            )
        )

    return files
