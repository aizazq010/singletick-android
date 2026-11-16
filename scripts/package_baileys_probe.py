#!/usr/bin/env python3
"""Package only npm dependency artifacts for offline Android module-import diagnostics."""
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PKG = ROOT / "engine-preflight"
MODULES = PKG / "node_modules"
SCRIPT = ROOT / "scripts" / "baileys-import-preflight.mjs"
LINK_SCRIPT = ROOT / "scripts" / "whatsapp-link-pilot.mjs"
POLICY_SCRIPT = ROOT / "scripts" / "link-policy.mjs"
VERSION_SCRIPT = ROOT / "scripts" / "wa-web-version.mjs"
QR_SCRIPT = ROOT / "scripts" / "qr-display.mjs"
TRACE_SCRIPT = ROOT / "scripts" / "safe-pairing-trace.mjs"
HEALTH_SCRIPT = ROOT / "scripts" / "runtime-health.mjs"
EXTRA_SCRIPTS = ("message-service.mjs", "api-server.mjs", "baileys-hold-patch.mjs", "voice-encoder.mjs")
HOLD_SCRIPT = ROOT / "scripts" / "hold-engine.mjs"
OUT = ROOT / "app" / "src" / "main" / "assets" / "baileys-preflight.zip"
MAX_FILES = 25000
MAX_SIZE = 160 * 1024 * 1024

def main():
    assert (MODULES / "@whiskeysockets/baileys/package.json").is_file(), "Baileys not installed"
    assert SCRIPT.is_file(), "Import test script absent"
    assert LINK_SCRIPT.is_file(), "Linking pilot script absent"
    assert POLICY_SCRIPT.is_file(), "Link policy script absent"
    assert VERSION_SCRIPT.is_file(), "WA Web version script absent"
    assert QR_SCRIPT.is_file(), "LAN QR display script absent"
    assert TRACE_SCRIPT.is_file(), "Safe pairing trace script absent"
    assert HEALTH_SCRIPT.is_file(), "Runtime health script absent"
    assert HOLD_SCRIPT.is_file(), "Hold engine script absent"
    recv = MODULES / "@whiskeysockets/baileys/lib/Socket/messages-recv.js"
    assert "SINGLETICK_HOLD" in recv.read_text(encoding="utf8"), "Baileys HOLD patch not applied"
    paths = []
    total = 0
    for file in sorted(MODULES.rglob("*")):
        if file.is_symlink() or ".bin" in file.parts:
            continue
        if not file.is_file():
            continue
        rel = file.relative_to(PKG).as_posix()
        if any(p in (".", "..") for p in rel.split("/")):
            raise ValueError("Invalid dependency path")
        size = file.stat().st_size
        total += size
        paths.append((file, rel))
        if len(paths) > MAX_FILES or total > MAX_SIZE or size > 32*1024*1024:
            raise ValueError("Dependency bundle exceeds Android extraction limits")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUT, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=7) as archive:
        archive.write(SCRIPT, "baileys-import-preflight.mjs")
        archive.write(LINK_SCRIPT, "whatsapp-link-pilot.mjs")
        archive.write(POLICY_SCRIPT, "link-policy.mjs")
        archive.write(VERSION_SCRIPT, "wa-web-version.mjs")
        archive.write(QR_SCRIPT, "qr-display.mjs")
        archive.write(TRACE_SCRIPT, "safe-pairing-trace.mjs")
        archive.write(HEALTH_SCRIPT, "runtime-health.mjs")
        archive.write(HOLD_SCRIPT, "hold-engine.mjs")
        for extra in EXTRA_SCRIPTS:
            archive.write(ROOT / "scripts" / extra, extra)
        archive.write(ROOT / "scripts" / "ui" / "index.html", "ui/index.html")
        for file, rel in paths:
            archive.write(file, rel)
    with zipfile.ZipFile(OUT) as verify:
        required = ("baileys-import-preflight.mjs", "whatsapp-link-pilot.mjs", "link-policy.mjs", "wa-web-version.mjs", "qr-display.mjs", "safe-pairing-trace.mjs", "runtime-health.mjs", "hold-engine.mjs", "message-service.mjs", "api-server.mjs", "baileys-hold-patch.mjs", "voice-encoder.mjs", "ui/index.html", "node_modules/@whiskeysockets/baileys/package.json", "node_modules/qrcode/package.json", "node_modules/opusscript/package.json", "node_modules/opusscript/build/opusscript_native_wasm.wasm")
        for name in required:
            if name not in verify.namelist():
                raise ValueError("Missing file in output: " + name)
    print("Created Android offline Baileys bundle:", len(paths)+1,
          "files; expanded", total, "bytes; ZIP", OUT.stat().st_size, "bytes")

if __name__ == "__main__":
    try: main()
    except (ValueError, AssertionError, OSError, zipfile.BadZipFile) as error:
        print("BUNDLE REJECTED:", error, file=sys.stderr)
        sys.exit(1)

