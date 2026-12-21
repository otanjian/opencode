"""Build isolated, offline SAP gateways from a clean rsmCode/sap-connect checkout."""
import argparse
import hashlib
import re
import subprocess
import tarfile
import zipfile
from pathlib import Path

NODE = "24.22.1"
PYTHON = "3.12.15"
TARGETS = {
    "darwin-arm64": ("macos-aarch64", "aarch64-apple-darwin",
                     "89c682593d76cd44233fa53b1563264e7de9cbb189cad169135c5b4fadfbc0a7"),
    "darwin-x64": ("macos-x86_64", "x86_64-apple-darwin",
                   "d132557e7ee2b85af08b0c8c34338e65c6430f2238d01f727728ef42dc83b035"),
    "win-x64": ("windows-x86_64", "x86_64-pc-windows-msvc",
                "d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5"),
}


def tree(archive, base, prefix, skip=()):
    for file in sorted(base.rglob("*")):
        path = file.relative_to(base)
        if set(path.parts).intersection(("__pycache__", "tests", "test", ".git", *skip)):
            continue
        if not file.is_file() or file.is_symlink() or file.name.startswith("."):
            continue
        if file.suffix in (".pyc", ".pyo", ".key", ".pdb", ".lib") or file.name in (
                "RECORD", "direct_url.json", "pyvenv.cfg"):
            continue
        name = prefix + "/" + path.as_posix()
        if file.name.startswith("_sysconfigdata") and file.suffix == ".py":
            # uv rewrites the Python prefix to the build host's absolute path.
            prefix_path = re.search(r'"prefix": "([^"]+)"', file.read_text()).group(1)
            archive.writestr(name, file.read_text().replace(prefix_path, "."))
        else:
            archive.write(file, name)


def audit(file, work, source):
    paths = [str(root.resolve()).encode() for root in (Path.home(), work, source)]
    with zipfile.ZipFile(file) as archive:
        names = set()
        for entry in archive.infolist():
            name = entry.filename.casefold()
            if (name in names or name.endswith((".pyc", ".key", ".pfx", ".p12"))
                    or any(part.startswith((".env", ".git")) for part in name.split("/"))):
                raise ValueError(f"Unexpected package entry: {name}")
            names.add(name)
            data = archive.read(entry)  # Also checks each CRC.
            if any(path in data for path in paths):
                raise ValueError(f"Build host path in {name}")


def build(work, source, out, target):
    platform, triple, digest = TARGETS[target]
    windows = target == "win-x64"
    exe = ".exe" if windows else ""
    node = f"node-v{NODE}-{target}"
    origin = node + (".zip" if windows else ".tar.gz")
    download = work / "fetch" / origin
    download.parent.mkdir(parents=True, exist_ok=True)
    if not download.is_file():
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", download,
                        f"https://nodejs.org/dist/v{NODE}/{origin}"], check=True)
    if hashlib.sha256(download.read_bytes()).hexdigest() != digest:
        raise ValueError("Node archive digest mismatch")
    runtime = f"cpython-{PYTHON}-{platform}-none"
    py = work / "py" / runtime
    subprocess.run(["uv", "python", "install", "--no-bin", "--no-registry",
                    "-i", work / "py", runtime], check=True)
    site = work / target / "site"
    subprocess.run(["uv", "pip", "sync", "--no-config", "--only-binary", ":all:",
                    "--python-version", "3.12", "--python-platform", triple,
                    "--target", site, Path(__file__).with_name("sap-requirements.txt")], check=True)
    abap = source / "sap-abap"
    archive = out / (target + ".zip")
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=5) as z:
        if windows:
            with zipfile.ZipFile(download) as src:
                z.writestr("bin/node.exe", src.read(node + "/node.exe"))
                z.writestr("licenses/node.txt", src.read(node + "/LICENSE"))
            for name in ("python.exe", "python312.dll", "python3.dll", "vcruntime140.dll",
                         "vcruntime140_1.dll", "LICENSE.txt"):
                z.write(py / name, "py/" + name)
            tree(z, py / "DLLs", "py/DLLs")
            tree(z, py / "Lib", "py/Lib", ("site-packages", "ensurepip", "idlelib", "tkinter", "config-3.12-darwin"))
        else:
            with tarfile.open(download) as src:
                z.writestr("bin/node", src.extractfile(node + "/bin/node").read())
                z.writestr("licenses/node.txt", src.extractfile(node + "/LICENSE").read())
            # python-build-standalone links this interpreter statically. The optional shared library embeds build paths.
            z.write(py / "bin/python3.12", "py/bin/python3.12")
            tree(z, py / "lib/python3.12", "py/lib/python3.12", ("site-packages", "ensurepip", "idlelib", "tkinter", "config-3.12-darwin"))
        z.write(site / "erpl_adt/bin" / ("erpl-adt" + exe), "bin/erpl-adt" + exe)
        tree(z, site, "site", ("bin", "Scripts", "erpl_adt", "Pythonwin", "pythonwin", "demos"))
        z.write(work / "index.mjs", "sap-connect/sap-abap/src/index.mjs")
        z.write(abap / "tools-catalog.json", "sap-connect/sap-abap/tools-catalog.json")
        for lic in sorted((abap / "node_modules").rglob("LICENSE*")):
            if lic.is_file() and not lic.is_symlink():
                z.write(lic, "licenses/node/" + lic.relative_to(abap / "node_modules").as_posix())
        for src in (source / "sap-pyrfc/sap_pyrfc_mcp").glob("*.py"):
            if not src.is_symlink():
                z.write(src, "sap-connect/sap-pyrfc/sap_pyrfc_mcp/" + src.name)
    audit(archive, work, source)
    print(target, "ready", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="rsmCode/sap-connect")
    parser.add_argument("work", type=Path, help="private build scratch directory")
    parser.add_argument("output", type=Path, help="output directory named for the version")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    args.work.mkdir(parents=True, exist_ok=True)
    subprocess.run(["bun", "build", args.source / "sap-abap/src/index.mjs", "--target=node",
                    "--minify-whitespace", "--outfile", args.work / "index.mjs"], check=True)
    for item in TARGETS:
        build(args.work, args.source, args.output, item)
