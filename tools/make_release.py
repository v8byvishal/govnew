"""Assemble the distributable folder + ZIP + SHA-256 checksums.

Usage: python tools/make_release.py [--exe dist/GovClaim Studio.exe] [--out release]
Produces:
  release/GovClaim Studio/GovClaim Studio.exe
  release/GovClaim Studio/GovClaim Studio_Data/<empty structure, created on first run anyway>
  release/GovClaim Studio/USER_GUIDE.md, RAG_ARCHITECTURE.md, VERSION.txt
  release/GovClaim-Studio-<version>-windows.zip
  release/SHA256SUMS.txt
Works on Windows (the real build) and Linux (for verification builds).
"""
import argparse
import hashlib
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = "GovClaim Studio"
DATA = "GovClaim Studio_Data"
SUBDIRS = ["Database", "RateCatalogues", "Documents", "Backups", "RAG/Sources", "Logs", "Configuration", "Cache/Temp"]


def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exe", default=str(ROOT / "dist" / "GovClaim Studio.exe"))
    ap.add_argument("--out", default=str(ROOT / "release"))
    ap.add_argument("--version", default="1.7.0")
    args = ap.parse_args()

    exe = Path(args.exe)
    if not exe.exists():
        raise SystemExit(f"EXE not found: {exe} (build it first with build_windows.bat)")
    out = Path(args.out)
    folder = out / APP
    data = folder / DATA
    for d in SUBDIRS:
        (data / d).mkdir(parents=True, exist_ok=True)
    (folder / "GovClaim Studio.exe").write_bytes(exe.read_bytes())
    # Ship the three authoritative workbooks inside the data folder too
    # (not only seeded from the EXE bundle on first launch). Copies are
    # byte-identical to resources/RateCatalogues; verified by SHA-256.
    workbook_lines = []
    for name in ("Cghs_Rate_GENERAL_WARD.xlsx", "CGHS_SEMI_PRIVATE_WARD.xlsx",
                 "CGHS_PRIVATE_WARD.xlsx"):
        src = ROOT / "resources" / "RateCatalogues" / name
        if not src.exists():
            raise SystemExit(f"authoritative workbook missing: {src}")
        dest = data / "RateCatalogues" / name
        dest.write_bytes(src.read_bytes())
        assert sha256(dest) == sha256(src), f"workbook copy mismatch: {name}"
        workbook_lines.append(f"  RateCatalogues/{name} ({dest.stat().st_size} bytes, sha256 {sha256(dest)})")
    for src, dst in [("USER_GUIDE.md", "USER_GUIDE.md"),
                     ("docs/RAG_ARCHITECTURE.md", "RAG_ARCHITECTURE.md"),
                     ("docs/BACKUP_AND_RESTORE.md", "BACKUP_AND_RESTORE.md")]:
        p = ROOT / src
        if p.exists():
            (folder / dst).write_bytes(p.read_bytes())

    exe_rel = folder / "GovClaim Studio.exe"
    rag_json = ROOT / "resources" / "rates.json"
    version_text = (
        f"{APP} {args.version}\n"
        f"Build platform: {'Windows' if exe.suffix.lower()=='.exe' else 'other'}\n"
        f"EXE: GovClaim Studio.exe ({exe_rel.stat().st_size} bytes, sha256 {sha256(exe_rel)})\n"
        f"Data folder (created on first run, workbooks pre-seeded in this ZIP): {DATA}/\n"
        f"  Database, RateCatalogues, Documents, Backups, RAG, Logs, Configuration, Cache\n"
        + "\n".join(workbook_lines) + "\n"
        f"Bundled rates.json: {rag_json.stat().st_size if rag_json.exists() else 0} bytes\n"
        f"Bundled procedure eligibility workbook (read-only, Railway optional rule): resources/CGHS_Procedure_Codes_Gen_Semi_Private.xlsx\n"
        f"Bundled PDF.js: pdf.min.js + pdf.worker.min.js (Apache-2.0, local files)\n"
        f"Runtime: none (no Python/Node/Docker/internet needed)\n"
    )
    (folder / "VERSION.txt").write_text(version_text, encoding="utf-8")

    sums = []
    for p in sorted(folder.rglob("*")):
        if p.is_file():
            sums.append(f"{sha256(p)}  {p.relative_to(folder).as_posix()}")
    (folder / "SHA256SUMS.txt").write_text("\n".join(sums) + "\n", encoding="utf-8")

    zip_path = out / f"GovClaim-Studio-{args.version}-windows.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(folder.rglob("*")):
            arc = Path(APP) / p.relative_to(folder)
            if p.is_dir():
                z.writestr(str(arc) + "/", "")
            else:
                z.write(p, arc)
    zip_sha = sha256(zip_path)
    (out / "SHA256SUMS.txt").write_text(
        f"{zip_sha}  {zip_path.name}\n" +
        "\n".join(f"{sha256(folder / 'GovClaim Studio.exe')}  GovClaim Studio.exe") + "\n",
        encoding="utf-8")
    print(f"EXE: {exe_rel.stat().st_size} bytes")
    print(f"ZIP: {zip_path} ({zip_path.stat().st_size} bytes)")
    print(f"ZIP sha256: {zip_sha}")
    print(version_text)


if __name__ == "__main__":
    main()
