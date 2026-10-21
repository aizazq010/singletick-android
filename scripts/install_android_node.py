#!/usr/bin/env python3
"""Install only pinned, 16 KB-page-compatible Android ARM64 libnode and matching headers."""
from pathlib import Path
import argparse, hashlib, re, struct, sys, zipfile, stat

APP = Path(__file__).resolve().parents[1] / "app"

def check_elf(binary):
    if len(binary) < 64 or binary[:4] != b"\\x7fELF" or binary[4:6] != b"\\x02\\x01":
        raise ValueError("Expected ELF64 little-endian native library")
    kind, arch = struct.unpack_from("<HH", binary, 16)
    if kind != 3 or arch != 183:
        raise ValueError("Expected AArch64 ET_DYN")
    phoff = struct.unpack_from("<Q", binary, 32)[0]
    phsize, count = struct.unpack_from("<HH", binary, 54)
    if phsize < 56 or count == 0 or count > 400 or phoff + count * phsize > len(binary):
        raise ValueError("Malformed ELF program header table")
    loads = 0
    for i in range(count):
        p = phoff + i * phsize
        typ = struct.unpack_from("<I", binary, p)[0]
        if typ != 1:
            continue
        loads += 1
        offset, va = struct.unpack_from("<QQ", binary, p+8)
        filelen = struct.unpack_from("<Q", binary, p+32)[0]
        align = struct.unpack_from("<Q", binary, p+48)[0]
        if offset+filelen > len(binary) or align < 16384 or (va-offset)%16384:
            raise ValueError("Native library PT_LOAD must be aligned for 16 KB pages")
    if not loads:
        raise ValueError("Missing ELF load segments")

def install(zip_path, sha256):
    if not re.fullmatch("[a-fA-F0-9]{64}", sha256):
        raise ValueError("Missing pinned SHA256")
    if hashlib.file_digest(open(zip_path, "rb"), "sha256").hexdigest() != sha256.lower():
        raise ValueError("Runtime archive SHA-256 mismatch")
    with zipfile.ZipFile(zip_path) as z:
        libs = []
        headers = []
        for item in z.infolist():
            name = item.filename.replace("\\\\", "/")
            parts = name.split("/")
            if item.is_dir():
                continue
            if name.startswith("/") or any(part in ("", ".", "..") for part in parts):
                raise ValueError("Unsafe ZIP entry")
            if ((item.external_attr >> 16) & 0o170000) == stat.S_IFLNK:
                raise ValueError("ZIP symlink forbidden")
            if len(parts) >= 2 and parts[-2:] == ["arm64-v8a", "libnode.so"]:
                libs.append(item)
            for i in range(len(parts)-2):
                if parts[i:i+2] == ["include", "node"] and parts[-1].endswith((".h", ".gypi", ".json")):
                    rel = "/".join(parts[i+2:])
                    headers.append((rel, item))
                    break
        if len(libs) != 1 or not any(rel == "node.h" for rel, _ in headers):
            raise ValueError("Archive must include ARM64 libnode.so and matching include/node/node.h")
        if len(headers) > 2000 or sum(i.file_size for _,i in headers) > 30000000:
            raise ValueError("Unexpected native header count/size")
        if libs[0].file_size > 250000000:
            raise ValueError("Native binary unexpectedly large")
        lib = z.read(libs[0])
        check_elf(lib)
        libout = APP/"src/main/jniLibs/arm64-v8a/libnode.so"
        libout.parent.mkdir(parents=True, exist_ok=True)
        libout.write_bytes(lib)
        for relative, item in headers:
            out = APP/"libnode/include/node"/relative
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(z.read(item))
        print("Imported verified ARM64 Node runtime:",len(lib),"bytes;",len(headers),"headers")

if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("archive",type=Path)
    parser.add_argument("--sha256",required=True)
    args=parser.parse_args()
    try:
        install(args.archive,args.sha256)
    except (OSError,ValueError,zipfile.BadZipFile) as error:
        print("REJECTED:",error,file=sys.stderr)
        sys.exit(1)
