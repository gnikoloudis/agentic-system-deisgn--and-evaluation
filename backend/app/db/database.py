"""SQLite persistence layer for Runs, Telemetry Events, Evaluations, and Advisor Suggestions."""

from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional

from app.config import DB_PATH, ensure_directories
from app.schemas.evaluation import (
    AdvisorSuggestion,
    EvaluationReport,
    RunRecordSchema,
    TelemetryEvent,
)
from app.utils.unicode import (
    json_dumps_sanitized,
    json_loads_sanitized,
    sanitize_surrogates,
    sanitize_unicode_data,
)

_db_lock = threading.RLock()


def _opt_str(value: Optional[str]) -> Optional[str]:
    return sanitize_surrogates(value) if value is not None else None


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_conn(db_path: Optional[Path] = None) -> Generator[sqlite3.Connection, None, None]:
    ensure_directories()
    target_path = db_path or DB_PATH
    with _db_lock:
        conn = sqlite3.connect(str(target_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()


def init_db(db_path: Optional[Path] = None) -> None:
    """Create SQLite tables if they do not already exist."""
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS runs (
                id TEXT PRIMARY KEY,
                architecture_id TEXT NOT NULL,
                architecture_name TEXT NOT NULL,
                architecture_version TEXT NOT NULL,
                task_id TEXT NOT NULL,
                task_name TEXT NOT NULL,
                harness TEXT NOT NULL,
                mode TEXT NOT NULL,
                status TEXT NOT NULL,
                sandbox_path TEXT NOT NULL,
                cli_command TEXT NOT NULL,
                started_at TEXT NOT NULL,
                completed_at TEXT,
                git_diff TEXT DEFAULT '',
                changed_files_json TEXT DEFAULT '[]',
                evaluation_json TEXT,
                blueprint_snapshot_json TEXT,
                error_message TEXT
            );

            CREATE TABLE IF NOT EXISTS telemetry_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                source TEXT NOT NULL,
                event_type TEXT NOT NULL,
                agent_id TEXT NOT NULL,
                tool_name TEXT,
                tool_input_json TEXT,
                tool_output TEXT,
                status TEXT NOT NULL,
                duration_ms REAL DEFAULT 0.0,
                input_tokens INTEGER DEFAULT 0,
                output_tokens INTEGER DEFAULT 0,
                cache_read_tokens INTEGER DEFAULT 0,
                cache_write_tokens INTEGER DEFAULT 0,
                cost_usd REAL DEFAULT 0.0,
                message TEXT,
                metadata_json TEXT DEFAULT '{}',
                FOREIGN KEY(run_id) REFERENCES runs(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_telemetry_run_id ON telemetry_events(run_id);

            CREATE TABLE IF NOT EXISTS advisor_suggestions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL,
                architecture_id TEXT NOT NULL,
                generated_at TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                FOREIGN KEY(run_id) REFERENCES runs(id) ON DELETE CASCADE
            );
            """
        )


def save_run(run: RunRecordSchema, blueprint_snapshot: Optional[Dict[str, Any]] = None) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO runs (
                id, architecture_id, architecture_name, architecture_version,
                task_id, task_name, harness, mode, status, sandbox_path,
                cli_command, started_at, completed_at, git_diff,
                changed_files_json, evaluation_json, blueprint_snapshot_json, error_message
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sanitize_surrogates(run.id),
                sanitize_surrogates(run.architecture_id),
                sanitize_surrogates(run.architecture_name),
                sanitize_surrogates(run.architecture_version),
                sanitize_surrogates(run.task_id),
                sanitize_surrogates(run.task_name),
                sanitize_surrogates(run.harness),
                sanitize_surrogates(run.mode),
                sanitize_surrogates(run.status),
                sanitize_surrogates(run.sandbox_path),
                sanitize_surrogates(run.cli_command),
                sanitize_surrogates(run.started_at),
                _opt_str(run.completed_at),
                sanitize_surrogates(run.git_diff),
                json_dumps_sanitized(run.changed_files),
                run.evaluation.model_dump_json() if run.evaluation else None,
                json_dumps_sanitized(blueprint_snapshot) if blueprint_snapshot else None,
                _opt_str(run.error_message),
            ),
        )


def update_run_status(
    run_id: str,
    status: str,
    completed_at: Optional[str] = None,
    git_diff: Optional[str] = None,
    changed_files: Optional[List[str]] = None,
    evaluation: Optional[EvaluationReport] = None,
    error_message: Optional[str] = None,
) -> Optional[RunRecordSchema]:
    run = get_run(run_id)
    if not run:
        return None
    run.status = status  # type: ignore[assignment]
    if completed_at is not None:
        run.completed_at = completed_at
    if git_diff is not None:
        run.git_diff = git_diff
    if changed_files is not None:
        run.changed_files = changed_files
    if evaluation is not None:
        run.evaluation = evaluation
    if error_message is not None:
        run.error_message = error_message
    save_run(run)
    return run


def _row_to_run(row: sqlite3.Row) -> RunRecordSchema:
    eval_data = json_loads_sanitized(row["evaluation_json"]) if row["evaluation_json"] else None
    return RunRecordSchema(
        id=sanitize_surrogates(row["id"]),
        architecture_id=sanitize_surrogates(row["architecture_id"]),
        architecture_name=sanitize_surrogates(row["architecture_name"]),
        architecture_version=sanitize_surrogates(row["architecture_version"]),
        task_id=sanitize_surrogates(row["task_id"]),
        task_name=sanitize_surrogates(row["task_name"]),
        harness=sanitize_surrogates(row["harness"]),
        mode=sanitize_surrogates(row["mode"]),
        status=sanitize_surrogates(row["status"]),
        sandbox_path=sanitize_surrogates(row["sandbox_path"]),
        cli_command=sanitize_surrogates(row["cli_command"]),
        started_at=sanitize_surrogates(row["started_at"]),
        completed_at=_opt_str(row["completed_at"]),
        git_diff=sanitize_surrogates(row["git_diff"] or ""),
        changed_files=json_loads_sanitized(row["changed_files_json"] or "[]"),
        evaluation=EvaluationReport.model_validate(eval_data) if eval_data else None,
        error_message=_opt_str(row["error_message"]),
    )


def get_run(run_id: str) -> Optional[RunRecordSchema]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        return _row_to_run(row) if row else None


def list_runs(
    architecture_id: Optional[str] = None,
    task_id: Optional[str] = None,
    harness: Optional[str] = None,
    limit: int = 100,
) -> List[RunRecordSchema]:
    query = "SELECT * FROM runs WHERE 1=1"
    params: List[Any] = []
    if architecture_id:
        query += " AND architecture_id = ?"
        params.append(architecture_id)
    if task_id:
        query += " AND task_id = ?"
        params.append(task_id)
    if harness:
        query += " AND harness = ?"
        params.append(harness)
    query += " ORDER BY COALESCE(completed_at, started_at) DESC, started_at DESC LIMIT ?"
    params.append(limit)
    with get_conn() as conn:
        rows = conn.execute(query, tuple(params)).fetchall()
        return [_row_to_run(r) for r in rows]


def list_runs_by_statuses(statuses: List[str], limit: int = 100) -> List[RunRecordSchema]:
    if not statuses:
        return []
    placeholders = ",".join("?" for _ in statuses)
    query = f"SELECT * FROM runs WHERE status IN ({placeholders}) ORDER BY started_at DESC LIMIT ?"
    params: List[Any] = [*statuses, limit]
    with get_conn() as conn:
        rows = conn.execute(query, tuple(params)).fetchall()
        return [_row_to_run(r) for r in rows]


def delete_run(run_id: str) -> bool:
    with get_conn() as conn:
        conn.execute("DELETE FROM telemetry_events WHERE run_id = ?", (run_id,))
        conn.execute("DELETE FROM advisor_suggestions WHERE run_id = ?", (run_id,))
        cur = conn.execute("DELETE FROM runs WHERE id = ?", (run_id,))
        return cur.rowcount > 0


def delete_all_runs() -> int:
    """Delete all runs, telemetry events, and advisor suggestions from SQLite."""
    with get_conn() as conn:
        conn.execute("DELETE FROM telemetry_events")
        conn.execute("DELETE FROM advisor_suggestions")
        cur = conn.execute("DELETE FROM runs")
        return cur.rowcount


def cleanup_orphaned_running_runs() -> int:
    """Mark any runs left in 'running' state after a server reload/restart as 'cancelled'."""
    with get_conn() as conn:
        cur = conn.execute(
            """
            UPDATE runs
            SET status = 'cancelled',
                completed_at = ?,
                error_message = 'Run interrupted by server reload or restart.'
            WHERE status IN ('running', 'preparing_sandbox', 'evaluating')
            """,
            (utc_now_iso(),),
        )
        return cur.rowcount


def append_telemetry_event(event: TelemetryEvent) -> TelemetryEvent:
    clean_run_id = sanitize_surrogates(event.run_id)
    clean_timestamp = sanitize_surrogates(event.timestamp)
    clean_source = sanitize_surrogates(event.source)
    clean_event_type = sanitize_surrogates(event.event_type)
    clean_agent_id = sanitize_surrogates(event.agent_id)
    clean_tool_name = _opt_str(event.tool_name)
    clean_tool_input = sanitize_unicode_data(event.tool_input) if event.tool_input is not None else None
    clean_tool_output = _opt_str(event.tool_output)
    clean_status = sanitize_surrogates(event.status)
    clean_message = _opt_str(event.message)
    clean_metadata = sanitize_unicode_data(event.metadata) if isinstance(event.metadata, dict) else {}

    with get_conn() as conn:
        step_idx = clean_metadata.get("step_index") if isinstance(clean_metadata, dict) else None

        # Coalesce streaming AssistantMessage text_delta chunks belonging to the same step_index
        if clean_event_type == "AssistantMessage" and step_idx is not None:
            existing = conn.execute(
                """
                SELECT id, message, metadata_json, input_tokens, output_tokens, cache_read_tokens, duration_ms, cost_usd
                FROM telemetry_events
                WHERE run_id = ? AND event_type = 'AssistantMessage'
                ORDER BY id DESC LIMIT 1
                """,
                (clean_run_id,),
            ).fetchone()
            if existing:
                ex_meta = json_loads_sanitized(existing["metadata_json"] or "{}")
                if ex_meta.get("step_index") == step_idx:
                    merged_msg = sanitize_surrogates((existing["message"] or "") + (clean_message or ""))
                    in_tok = max(int(existing["input_tokens"] or 0), event.input_tokens)
                    out_tok = max(int(existing["output_tokens"] or 0), event.output_tokens)
                    cache_tok = max(int(existing["cache_read_tokens"] or 0), event.cache_read_tokens)
                    dur_ms = max(float(existing["duration_ms"] or 0.0), event.duration_ms)
                    cost = max(float(existing["cost_usd"] or 0.0), event.cost_usd)
                    conn.execute(
                        """
                        UPDATE telemetry_events
                        SET message = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?,
                            duration_ms = ?, cost_usd = ?, timestamp = ?
                        WHERE id = ?
                        """,
                        (
                            merged_msg,
                            in_tok,
                            out_tok,
                            cache_tok,
                            dur_ms,
                            cost,
                            clean_timestamp,
                            existing["id"],
                        ),
                    )
                    event.id = existing["id"]
                    event.run_id = clean_run_id
                    event.timestamp = clean_timestamp
                    event.message = merged_msg
                    event.tool_output = clean_tool_output
                    event.tool_input = clean_tool_input
                    event.metadata = clean_metadata
                    event.input_tokens = in_tok
                    event.output_tokens = out_tok
                    event.cache_read_tokens = cache_tok
                    event.duration_ms = dur_ms
                    event.cost_usd = cost
                    return event

        # Deduplicate repeated PreToolUse / SubagentStart state ticks for the same (step_index, tool_name)
        if clean_event_type in ("PreToolUse", "SubagentStart") and step_idx is not None:
            existing_tool = conn.execute(
                """
                SELECT id, message, metadata_json, tool_input_json
                FROM telemetry_events
                WHERE run_id = ? AND event_type = ? AND tool_name = ?
                ORDER BY id DESC LIMIT 1
                """,
                (clean_run_id, clean_event_type, clean_tool_name),
            ).fetchone()
            if existing_tool:
                ex_meta = json_loads_sanitized(existing_tool["metadata_json"] or "{}")
                if ex_meta.get("step_index") == step_idx:
                    raw_msg = clean_message or existing_tool["message"]
                    new_msg = _opt_str(raw_msg)
                    if clean_tool_input:
                        new_input: Optional[str] = json_dumps_sanitized(clean_tool_input)
                    elif existing_tool["tool_input_json"]:
                        try:
                            new_input = json_dumps_sanitized(json_loads_sanitized(existing_tool["tool_input_json"]))
                        except Exception:
                            new_input = sanitize_surrogates(existing_tool["tool_input_json"])
                    else:
                        new_input = existing_tool["tool_input_json"]
                    conn.execute(
                        """
                        UPDATE telemetry_events
                        SET message = ?, tool_input_json = ?, duration_ms = MAX(duration_ms, ?),
                            input_tokens = MAX(input_tokens, ?), output_tokens = MAX(output_tokens, ?),
                            cost_usd = MAX(cost_usd, ?)
                        WHERE id = ?
                        """,
                        (
                            new_msg,
                            new_input,
                            event.duration_ms,
                            event.input_tokens,
                            event.output_tokens,
                            event.cost_usd,
                            existing_tool["id"],
                        ),
                    )
                    event.id = existing_tool["id"]
                    event.run_id = clean_run_id
                    event.timestamp = clean_timestamp
                    event.message = new_msg
                    event.tool_input = clean_tool_input
                    event.tool_output = clean_tool_output
                    event.metadata = clean_metadata
                    return event

        cur = conn.execute(
            """
            INSERT INTO telemetry_events (
                run_id, timestamp, source, event_type, agent_id,
                tool_name, tool_input_json, tool_output, status, duration_ms,
                input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                cost_usd, message, metadata_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                clean_run_id,
                clean_timestamp,
                clean_source,
                clean_event_type,
                clean_agent_id,
                clean_tool_name,
                json_dumps_sanitized(clean_tool_input) if clean_tool_input is not None else None,
                clean_tool_output,
                clean_status,
                event.duration_ms,
                event.input_tokens,
                event.output_tokens,
                event.cache_read_tokens,
                event.cache_write_tokens,
                event.cost_usd,
                clean_message,
                json_dumps_sanitized(clean_metadata),
            ),
        )
        event.id = cur.lastrowid
        event.run_id = clean_run_id
        event.timestamp = clean_timestamp
        event.agent_id = clean_agent_id
        event.tool_name = clean_tool_name
        event.tool_input = clean_tool_input
        event.tool_output = clean_tool_output
        event.message = clean_message
        event.metadata = clean_metadata
        return event


def list_telemetry_events(run_id: str) -> List[TelemetryEvent]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM telemetry_events WHERE run_id = ? ORDER BY id ASC",
            (sanitize_surrogates(run_id),),
        ).fetchall()
        events: List[TelemetryEvent] = []
        for r in rows:
            events.append(
                TelemetryEvent(
                    id=r["id"],
                    run_id=sanitize_surrogates(r["run_id"]),
                    timestamp=sanitize_surrogates(r["timestamp"]),
                    source=sanitize_surrogates(r["source"]),
                    event_type=sanitize_surrogates(r["event_type"]),
                    agent_id=sanitize_surrogates(r["agent_id"]),
                    tool_name=_opt_str(r["tool_name"]),
                    tool_input=json_loads_sanitized(r["tool_input_json"]) if r["tool_input_json"] else None,
                    tool_output=_opt_str(r["tool_output"]),
                    status=sanitize_surrogates(r["status"]),
                    duration_ms=r["duration_ms"] or 0.0,
                    input_tokens=r["input_tokens"] or 0,
                    output_tokens=r["output_tokens"] or 0,
                    cache_read_tokens=r["cache_read_tokens"] or 0,
                    cache_write_tokens=r["cache_write_tokens"] or 0,
                    cost_usd=r["cost_usd"] or 0.0,
                    message=_opt_str(r["message"]),
                    metadata=json_loads_sanitized(r["metadata_json"] or "{}"),
                )
            )
        return events


def save_advisor_suggestion(suggestion: AdvisorSuggestion) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO advisor_suggestions (run_id, architecture_id, generated_at, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            (
                sanitize_surrogates(suggestion.run_id),
                sanitize_surrogates(suggestion.architecture_id),
                sanitize_surrogates(suggestion.generated_at),
                suggestion.model_dump_json(),
            ),
        )


def get_latest_advisor_suggestion(run_id: str) -> Optional[AdvisorSuggestion]:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT payload_json FROM advisor_suggestions WHERE run_id = ? ORDER BY id DESC LIMIT 1",
            (sanitize_surrogates(run_id),),
        ).fetchone()
        if not row:
            return None
        return AdvisorSuggestion.model_validate(json_loads_sanitized(row["payload_json"]))
