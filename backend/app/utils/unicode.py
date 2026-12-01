"""Centralized UTF-8 / lone UTF-16 surrogate sanitization helpers and Pydantic/FastAPI base classes.

NOTE: This module intentionally performs ZERO internal `app.*` imports to prevent circular imports.
"""

from __future__ import annotations

import json
import re
from itertools import islice
from pathlib import Path
from typing import Any

import yaml
from fastapi.responses import JSONResponse
from pydantic import BaseModel, SerializerFunctionWrapHandler, model_serializer, model_validator

_SURROGATE_RE = re.compile(r"[\ud800-\udfff]")


def sanitize_surrogates(value: str) -> str:
    """Replace lone UTF-16 surrogates (U+D800..U+DFFF) with U+FFFD while keeping clean strings untouched.

    Fast path avoids allocations and preserves `str` subclasses (e.g. `(str, Enum)`).
    """
    try:
        value.encode("utf-8")
        return value
    except UnicodeEncodeError:
        return _SURROGATE_RE.sub("\ufffd", value)


def sanitize_unicode_data(obj: Any) -> Any:
    """Recursively sanitize surrogates inside strings, dicts, lists, tuples, and sets using copy-on-write.

    Returns the original container object unchanged when no descendant string was modified,
    and leaves non-string scalars (`int`, `float`, `bool`, `None`, `datetime`, etc.) untouched.
    """
    if isinstance(obj, str):
        return sanitize_surrogates(obj)

    if isinstance(obj, dict):
        new_dict: dict[Any, Any] | None = None
        for idx, (k, v) in enumerate(obj.items()):
            new_k = sanitize_unicode_data(k)
            new_v = sanitize_unicode_data(v)
            if new_k is not k or new_v is not v:
                if new_dict is None:
                    new_dict = dict(islice(obj.items(), idx))
                new_dict[new_k] = new_v
            elif new_dict is not None:
                new_dict[k] = v
        return new_dict if new_dict is not None else obj

    if isinstance(obj, list):
        new_list: list[Any] | None = None
        for idx, item in enumerate(obj):
            new_item = sanitize_unicode_data(item)
            if new_item is not item:
                if new_list is None:
                    new_list = list(obj[:idx])
                new_list.append(new_item)
            elif new_list is not None:
                new_list.append(item)
        return new_list if new_list is not None else obj

    if isinstance(obj, tuple):
        new_items: list[Any] | None = None
        for idx, item in enumerate(obj):
            new_item = sanitize_unicode_data(item)
            if new_item is not item:
                if new_items is None:
                    new_items = list(obj[:idx])
                new_items.append(new_item)
            elif new_items is not None:
                new_items.append(item)
        if new_items is None:
            return obj
        if hasattr(obj, "_fields"):
            return type(obj)(*new_items)
        return tuple(new_items)

    if isinstance(obj, set):
        new_set: set[Any] | None = None
        for idx, item in enumerate(obj):
            new_item = sanitize_unicode_data(item)
            if new_item is not item:
                if new_set is None:
                    new_set = set(islice(obj, idx))
                new_set.add(new_item)
            elif new_set is not None:
                new_set.add(item)
        return new_set if new_set is not None else obj

    return obj


def json_loads_sanitized(raw: str, **kwargs: Any) -> Any:
    """Parse JSON and sanitize any lone surrogates decoded from `\\uD800`..`\\uDFFF` escapes or raw text."""
    return sanitize_unicode_data(json.loads(sanitize_surrogates(raw), **kwargs))


def json_dumps_sanitized(obj: Any, **kwargs: Any) -> str:
    """Sanitize `obj` recursively and serialize to a JSON string."""
    return json.dumps(sanitize_unicode_data(obj), **kwargs)


def yaml_safe_load_sanitized(raw: str) -> Any:
    """Parse YAML via `yaml.safe_load` and recursively sanitize any decoded surrogate characters."""
    return sanitize_unicode_data(yaml.safe_load(sanitize_surrogates(raw)))


def read_text_sanitized(path: Path) -> str:
    """Read a UTF-8 text file with replacement error handling and surrogate sanitization."""
    return sanitize_surrogates(path.read_text(encoding="utf-8", errors="replace"))


class SanitizedBaseModel(BaseModel):
    """Pydantic v2 BaseModel that sanitizes lone UTF-16 surrogates on input validation and serialization."""

    @model_validator(mode="before")
    @classmethod
    def _sanitize_input_unicode(cls, data: Any) -> Any:
        return sanitize_unicode_data(data)

    @model_serializer(mode="wrap")
    def _sanitize_serialized_unicode(self, handler: SerializerFunctionWrapHandler) -> Any:
        return sanitize_unicode_data(handler(self))


class SanitizedJSONResponse(JSONResponse):
    """FastAPI/Starlette JSONResponse that sanitizes lone surrogates before UTF-8 encoding."""

    def render(self, content: Any) -> bytes:
        return super().render(sanitize_unicode_data(content))
