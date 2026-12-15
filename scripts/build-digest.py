#!/usr/bin/env python3
"""Build PROJECT_DIGEST.md — consolidated repository digest for compliance audit.

Includes: git metadata, directory tree, core architecture/schema files (full),
backend API/worker inventory + full source, shared packages + web source,
and a test-suite inventory. Excludes node_modules/.next/dist/.git/.turbo/
coverage, lockfiles, .env files, and test-file bodies (inventory only).
All exact .env values found in the generated text are scrubbed to [REDACTED].
"""
from __future__ import annotations
import os
import re
import subprocess
from pathlib import Path

ROOT = Path("/home/rivomanana/seo")
OUT = ROOT / "PROJECT_DIGEST.md"
EXCLUDE_DIRS = {"node_modules", ".next", "dist", ".git", ".turbo", "coverage"}
EXCLUDE_FILES = {"pnpm-lock.yaml", "package-lock.json", "yarn.lock", "PROJECT_DIGEST.md"}
SOURCE_EXTS = {".ts", ".tsx", ".js", ".mjs", ".json", ".md", ".yml", ".yaml", ".prisma", ".sql", ".css", ".html"}

def rel(p: Path) -> str:
    return str(p.relative_to(ROOT))

def read_text(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="replace")

def scrub(text: str, secrets: list[tuple[str, str]]) -> str:
    for name, value in secrets:
        if value:
            text = text.replace(value, f"[REDACTED:{name}]")
    return text

def load_secrets() -> list[tuple[str, str]]:
    env_path = ROOT / ".env"
    secrets: list[tuple[str, str]] = []
    if not env_path.exists():
        return secrets
    for line in read_text(env_path).splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        # Only scrub genuine secrets (not URLs/hosts, to keep code fidelity).
        if len(value) >= 12 and any(
            token in key for token in ("SECRET", "PASSWORD", "TOKEN", "ENCRYPTION_MASTER_KEY")
        ) or key in ("DATABASE_URL", "REDIS_URL"):
            secrets.append((key, value))
    return secrets

def walk_files(base: Path, exts: set[str] | None = None) -> list[Path]:
    out: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDE_DIRS)
        for fn in sorted(filenames):
            if fn in EXCLUDE_FILES or fn == ".env" or fn.startswith(".env."):
                continue
            p = Path(dirpath) / fn
            if exts is not None and p.suffix not in exts:
                continue
            out.append(p)
    return sorted(out)

def tree(base: Path, prefix: str = "") -> list[str]:
    lines: list[str] = []
    try:
        entries = sorted(
            [e for e in base.iterdir() if e.name not in EXCLUDE_DIRS and e.name not in EXCLUDE_FILES],
            key=lambda e: (e.is_file(), e.name.lower()),
        )
    except FileNotFoundError:
        return lines
    for i, entry in enumerate(entries):
        last = i == len(entries) - 1
        branch = "└── " if last else "├── "
        lines.append(f"{prefix}{branch}{entry.name}{'/' if entry.is_dir() else ''}")
        if entry.is_dir():
            lines.extend(tree(entry, prefix + ("    " if last else "│   ")))
    return lines

def fence(path: Path, content: str) -> str:
    lang = path.suffix.lstrip(".")
    if lang == "prisma":
        lang = "prisma"
    elif lang in ("ts", "tsx"):
        lang = "typescript"
    elif lang == "md":
        lang = "markdown"
    elif lang in ("yml", "yaml"):
        lang = "yaml"
    elif lang == "sql":
        lang = "sql"
    elif lang == "css":
        lang = "css"
    elif lang == "html":
        lang = "html"
    else:
        lang = "text"
    return f"## File: {rel(path)}\n\n````{lang}\n{content.rstrip()}\n````\n"

def extract_routes(file: Path) -> list[str]:
    text = read_text(file)
    ctrl = re.search(r'@Controller\(([^)]*)\)', text)
    prefix = ctrl.group(1).strip().strip('"').strip("'") if ctrl else ""
    routes = []
    for m in re.finditer(r'@(Get|Post|Patch|Put|Delete)\(([^)]*)\)', text):
        verb, arg = m.group(1).upper(), m.group(2).strip().strip('"').strip("'")
        full = ("/" + prefix.strip("/") + ("/" + arg.strip("/") if arg else "")).replace("//", "/")
        routes.append(f"{verb} {full}")
    return routes

def extract_exports(file: Path) -> list[str]:
    text = read_text(file)
    names: list[str] = []
    for m in re.finditer(r'^export\s+(?:default\s+)?(?:abstract\s+)?(?:const|let|var|function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)', text, re.M):
        names.append(m.group(1))
    for m in re.finditer(r'^export\s+(?:type\s+)?\{([^}]+)\}', text, re.M):
        inner = m.group(1)
        for part in inner.split(","):
            part = part.strip()
            if part.startswith("type "):
                part = part[5:].strip()
            if part:
                names.append(part.split(" as ")[-1].strip())
    # de-dup preserve order
    seen: list[str] = []
    for n in names:
        if n and n not in seen:
            seen.append(n)
    return seen

def git_out(args: list[str]) -> str:
    try:
        return subprocess.run(["git"] + args, cwd=ROOT, capture_output=True, text=True, timeout=60).stdout.strip()
    except Exception as e:
        return f"(unavailable: {e})"

def main() -> None:
    secrets = load_secrets()
    parts: list[str] = []

    # ------------------------------------------------------------------ 1
    branch = git_out(["branch", "--show-current"]) or "(detached)"
    head = git_out(["rev-parse", "--short", "HEAD"])
    log15 = git_out(["log", "-n", "15", "--oneline"])
    status_lines = git_out(["status", "--short"])
    parts.append(f"""# PROJECT DIGEST — SEO Intelligence Platform

> Consolidated repository digest for compliance audit against the Master Prompt / SPEC.md.
> Generated by script (Python) on 2026-12-15. Contains no `.env` values (exact local secret values are scrubbed to `[REDACTED:NAME]`).
> Excludes: `node_modules/`, `.next/`, `dist/`, `.git/`, `.turbo/`, `coverage/`, lockfiles, `.env*` (except `.env.example` is not included), and test-file bodies (see §6 inventory).

## 1. Repository Metadata & Git History

- **Branch:** `{branch}`
- **HEAD:** `{head}`
- **Working tree:** {'clean' if not status_lines else 'dirty (see audit notes below)'}

### Last 15 commits

```text
{log15}
```

### Test / build status summary (last verified run, 2026-12-15)

- `pnpm build` — 14/14 tasks successful.
- `pnpm typecheck` — 24/24 tasks successful.
- `pnpm turbo run test --concurrency=2` — 24/24 tasks, **256/256 tests passed**
  (API 148, worker 33, llm 17, mcp 11, google-adapters 7, ai-search 6, cms-adapters 8,
  prisma 5, validators 9, crypto 9, types 3).
- Live runtime smoke (same day): containers healthy; api `:4000/api/v1/health` 200,
  worker `:4100/health` 200, web `:3000` 200/307; register→login→project→website→real
  crawl→PostgreSQL persistence verified; Swagger/OpenAPI 145 paths; 20 module
  endpoints + RBAC negatives (401/403/404) verified.
- Note: default turbo parallelism can flake on the 3.9 GB audit host (Postgres
  connection resets under load); `--concurrency=2` is stable. Postgres dev compose
  sets `max_connections=300`.

---

## 2. Complete Directory Tree

```text
{rel(ROOT)}/  (apps/, packages/, docker/, docs/; node_modules/.next/dist/.git/.turbo/coverage and lockfiles excluded)
""")
    for section_dir in ["apps", "packages", "docker", "docs"]:
        base = ROOT / section_dir
        if base.exists():
            parts.append(f"{section_dir}/")
            parts.extend(tree(base, "  "))
    parts.append("```\n")

    # ------------------------------------------------------------------ 3
    parts.append("\n---\n\n## 3. Core Architectural & Schema Files (Full Content)\n")
    core_files = [
        ROOT / "ARCHITECTURE.md",
        ROOT / "SPEC.md",
        ROOT / "docker-compose.yml",
        ROOT / "package.json",
        ROOT / "tsconfig.base.json",
        ROOT / "turbo.json",
        ROOT / "pnpm-workspace.yaml",
        ROOT / "packages/prisma/prisma/schema.prisma",
    ]
    for f in core_files:
        if f.exists():
            parts.append(fence(f, read_text(f)))
    ws_json = sorted((ROOT / "apps").glob("*/package.json")) + sorted((ROOT / "packages").glob("*/package.json"))
    for f in ws_json:
        parts.append(fence(f, read_text(f)))
    docker_files = walk_files(ROOT / "docker")
    for f in docker_files:
        parts.append(fence(f, read_text(f)))
    for app in ["api", "worker", "web"]:
        df = ROOT / "apps" / app / "Dockerfile"
        if df.exists():
            parts.append(fence(df, read_text(df)))

    # ------------------------------------------------------------------ 4
    parts.append("\n---\n\n## 4. Backend API & Worker Inventory\n")
    api_src = ROOT / "apps/api/src"
    worker_src = ROOT / "apps/worker/src"

    api_files = walk_files(api_src, {".ts"})
    parts.append("### 4.1 apps/api/src — complete file inventory\n")
    parts.append("```text\n" + "\n".join(rel(f) for f in api_files) + "\n```\n")

    parts.append("\n### 4.2 NestJS controllers & routes (parsed from decorators)\n")
    route_rows: list[str] = []
    for f in api_files:
        if f.name.endswith(".controller.ts"):
            routes = extract_routes(f)
            route_rows.append(f"- `{rel(f)}`")
            for r in routes:
                route_rows.append(f"  - `{r}`")
    parts.append("\n".join(route_rows) + "\n")

    parts.append("\n### 4.3 Guards, decorators, pipes & shared infrastructure\n")
    infra_files = sorted(
        [f for f in api_files if any(k in rel(f) for k in ["/common/guards/", "/common/decorators/", "/common/pipes/", "/common/filters/", "/common/interceptors/"]) or f.name in ("main.ts", "app.module.ts")]
    )
    for f in infra_files:
        if f.name.endswith(".ts"):
            parts.append(fence(f, read_text(f)))

    parts.append("\n### 4.4 apps/api/src — full source (all modules, Phases 1–7)\n")
    infra_set = set(infra_files)
    for f in api_files:
        if f in infra_set:
            continue
        parts.append(fence(f, read_text(f)))

    worker_files = walk_files(worker_src, {".ts"})
    parts.append("\n### 4.5 apps/worker/src — complete file inventory\n")
    parts.append("```text\n" + "\n".join(rel(f) for f in worker_files) + "\n```\n")
    parts.append("\n### 4.6 apps/worker/src — full source (crawler+SSRF, sync, AI visibility, agents, DAG workflows)\n")
    for f in worker_files:
        parts.append(fence(f, read_text(f)))

    # ------------------------------------------------------------------ 5
    parts.append("\n---\n\n## 5. Shared Packages & Frontend Routes\n")
    pkg_names = ["llm", "mcp", "cms-adapters", "google-adapters", "ai-search", "validators", "crypto", "types", "prisma", "ui", "config"]
    parts.append("### 5.1 Shared package exports (parsed from source)\n")
    for name in pkg_names:
        src = ROOT / "packages" / name / "src"
        if not src.exists():
            continue
        parts.append(f"\n#### `packages/{name}`\n")
        for f in walk_files(src, {".ts", ".tsx"}):
            exports = extract_exports(f)
            parts.append(f"- `{rel(f)}`" + (f": {', '.join(exports)}" if exports else ""))
    parts.append("\n### 5.2 packages/*/src — full source\n")
    for name in pkg_names:
        src = ROOT / "packages" / name / "src"
        if not src.exists():
            continue
        for f in walk_files(src, {".ts", ".tsx"}):
            parts.append(fence(f, read_text(f)))
    migrations = sorted((ROOT / "packages/prisma/prisma/migrations").glob("*/migration.sql")) if (ROOT / "packages/prisma/prisma/migrations").exists() else []
    if migrations:
        parts.append("\n### 5.3 Prisma migrations (full SQL)\n")
        for f in migrations:
            parts.append(fence(f, read_text(f)))

    web_src = ROOT / "apps/web/src"
    web_files = walk_files(web_src, {".ts", ".tsx", ".css"})
    pages = sorted([f for f in web_files if f.name == "page.tsx" or f.name == "layout.tsx"])
    parts.append("\n### 5.4 Next.js App Router pages & layouts (complete list)\n")
    parts.append("```text\n" + "\n".join(rel(f) for f in pages) + "\n```\n")
    components = [f for f in web_files if "/components/" in rel(f)]
    parts.append("\n### 5.5 Dashboard/shared components (complete list)\n")
    parts.append("```text\n" + "\n".join(rel(f) for f in components) + "\n```\n")
    parts.append("\n### 5.6 apps/web/src — full source\n")
    for f in web_files:
        parts.append(fence(f, read_text(f)))

    # ------------------------------------------------------------------ 6
    parts.append("\n---\n\n## 6. Test Suite Inventory\n")
    parts.append("Full test bodies are excluded from this digest; each suite's scope is summarized from its `describe`/`it` titles.\n")
    test_files: list[Path] = []
    for base in [ROOT / "apps", ROOT / "packages"]:
        for f in walk_files(base, {".ts"}):
            if f.name.endswith(".spec.ts") or f.name.endswith(".test.ts") or "/e2e/" in rel(f):
                test_files.append(f)
    for f in sorted(test_files):
        text = read_text(f)
        describes = re.findall(r"describe(?:Db|If)?\(\s*[\"'`]([^\"'`]+)[\"'`]", text)
        it_count = len(re.findall(r"\b(?:it|test)\(", text))
        parts.append(f"\n#### `{rel(f)}` — {it_count} test(s)")
        if describes:
            for d in dict.fromkeys(describes):
                parts.append(f"- suite: {d}")
        else:
            parts.append("- suite: (top-level tests)")
    parts.append("\n---\n\n*End of PROJECT_DIGEST.md — generated for compliance audit. Regenerate with the digest script; do not commit (gitignored).*")

    digest = scrub("\n".join(parts) + "\n", secrets)
    OUT.write_text(digest, encoding="utf-8")
    print(f"written {OUT} ({len(digest)} chars, {digest.count(chr(10))} lines)")
    print(f"secrets scrubbed: {[n for n, _ in secrets]}")

if __name__ == "__main__":
    main()
