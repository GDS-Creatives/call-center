"""Rebuild the graphify code graph, forcing the overwrite.

WHY THIS EXISTS
---------------
`graphify update .` refuses to overwrite `graphify-out/graph.json` when the
newly extracted graph has FEWER nodes than the existing one. That guard
protects semantic (LLM-extracted) chunks from being lost -- but in THIS repo
every phase deletes code on purpose (Phase D2 deleted the agency pool wallet:
its repository, two API routes, a dashboard page and three test files). A
smaller graph is therefore the CORRECT result, and the plain command refuses
to write it. The result: the mandatory `graphify update .` step after every
code change fails and the knowledge graph silently goes stale.

This wrapper forces the write and keeps every other step identical (same
detection, same AST extraction, same clustering, same report, same HTML).

Usage (from the repo root):
    python scripts/graphify-update.py
"""
import sys
from pathlib import Path

import graphify.export as export

_orig = export.to_json


def to_json_force(G, communities, output_path, *, force=False, **kwargs):
    """Always overwrite graph.json (the node-count guard is bypassed)."""
    return _orig(G, communities, output_path, force=True, **kwargs)


export.to_json = to_json_force

from graphify.watch import _rebuild_code  # noqa: E402

ok = _rebuild_code(Path("."))
sys.exit(0 if ok else 1)
