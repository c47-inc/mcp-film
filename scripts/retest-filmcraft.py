#!/usr/bin/env python3
"""macOS, Python 3.9+. Run a disposable FilmCraft 0.21.1 stdio test.

With no argument this fetches the pinned macOS CLI zip from the developer's
GitHub release. With an argument it uses that copy of the same zip. The CLI
gets no network, no access to the user's home or mounted volumes and no
write access outside the test directory. No editor or user project is opened.
"""
import argparse
import base64
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import select
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile


VERSION = "0.21.1"
NAME = f"filmcraft-cli-{VERSION}-macos-universal"
URL = f"https://github.com/storytold/filmcraft/releases/download/v{VERSION}/{NAME}.zip"
ZIP_SHA256 = "97580c16a9ec5f45ca2748fd5d59d689317f947a4776b17a7e236401db877b75"
POLICY = """
(version 1)
(allow default)
(deny network*)
(deny appleevent-send)
(deny file-write*)
(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders")
                 (subpath "/private/tmp") (subpath "/private/var/tmp"))
(deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.security.agent")
                  (global-name "com.apple.SecurityServer") (global-name "com.apple.cfprefsd.agent"))
(allow file-read-metadata (literal "/private/tmp"))
(allow file-read* (subpath (param "ROOT")))
(allow file-write* (subpath (param "PLAY")) (literal "/dev/null"))
"""


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def unpack(root, archive):
    if archive is None:
        archive = root / "release.zip"
        subprocess.run(["/usr/bin/curl", "-q", "-fsSL", "--proto", "=https",
                        "--max-time", "180", "-o", str(archive), URL], check=True)
    with archive.open("rb") as src:
        digest = hashlib.sha256()
        for block in iter(lambda: src.read(1024 * 1024), b""):
            digest.update(block)
    check(digest.hexdigest() == ZIP_SHA256, "The release archive does not match the pinned digest.")
    cli = root / "filmcraft-cli"
    with ZipFile(archive) as z, z.open(NAME + "/filmcraft-cli") as src, cli.open("xb") as out:
        shutil.copyfileobj(src, out)
    cli.chmod(0o700)
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", "-R=notarized", str(cli)],
                   check=True)


@contextmanager
def client(root, *args):
    scratch = root / "scratch"
    env = {"HOME": str(scratch), "CFFIXED_USER_HOME": str(scratch),
           "TMPDIR": str(scratch) + "/", "PATH": f"{root}:/usr/bin:/bin", "LANG": "en_US.UTF-8"}
    command = ["/usr/bin/sandbox-exec", "-D", f"ROOT={root}", "-D", f"PLAY={scratch}",
               "-p", POLICY, str(root / "filmcraft-cli"), "mcp", *args]
    proc = subprocess.Popen(command, cwd=scratch, env=env, stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, bufsize=0)
    seq = 0

    def request(method, params=None, notify=False):
        nonlocal seq
        seq += 1
        msg = {"jsonrpc": "2.0", "method": method, "params": params or {}}
        if not notify:
            msg["id"] = seq
        proc.stdin.write((json.dumps(msg) + "\n").encode())
        if notify:
            return
        while True:
            check(select.select([proc.stdout], [], [], 25)[0], f"Timeout during {method}")
            line = proc.stdout.readline()
            check(line, f"Server exited during {method}")
            reply = json.loads(line)
            if reply.get("id") != seq:
                continue
            check("error" not in reply, str(reply.get("error")))
            return reply["result"]

    def call(name, **arguments):
        result = request("tools/call", {"name": name, "arguments": arguments})
        content = result["content"][0]
        check(not result.get("isError"), content.get("text", "Tool error"))
        if content["type"] == "image":
            return base64.b64decode(content["data"], validate=True)
        try:
            return json.loads(content["text"])
        except ValueError:
            return content["text"]

    try:
        response = request("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                          "clientInfo": {"name": "mcp-film-check", "version": "1"}})
        check(response["serverInfo"]["version"] == VERSION, "Unexpected server version")
        request("notifications/initialized", notify=True)
        tools = request("tools/list")["tools"]
        check(len(tools) == 17, "Unexpected tool count")
        yield call
    finally:
        proc.stdin.close()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        proc.stdout.close()


def test(root):
    project = root / "scratch" / "roundtrip.fcproj"
    marker = "mcp.film local check"
    with client(root) as call:
        check(call("project_inspect")["activeSequence"] is None, "Expected a blank session")
        print("PASS    17 tools available. The default command has no active sequence.")
    with client(root, "--demo") as call:
        before = call("sequence_inspect")
        check(before["name"] == "Main Edit" and before["durationFrames"] == 642, "Unexpected edit")
        frame = call("render_preview", seconds=1, max_side=720)
        check(frame[:8] == bytes.fromhex("89504e470d0a1a0a") and len(frame) > 1024, "Invalid PNG")
        print("PASS    Main Edit, 642 frames. Rendered a PNG.")
        args = dict(id="markers.add", params={"name": marker, "target": "program", "time": 254016000000})
        call("command_run", **args)
        changed = call("sequence_inspect")["markers"]
        check(len(changed) == len(before["markers"]) + 1 and any(m["name"] == marker for m in changed),
              "The new marker was missing")
        call("command_run", id="edit.undo", params={})
        check(call("sequence_inspect")["markers"] == before["markers"], "Undo failed")
        print("PASS    Added a marker, read it back and restored the original markers.")
        call("command_run", **args)
        call("command_run", id="file.saveAs", params={"path": str(project)})
    with client(root, "--project", str(project)) as call:
        saved = call("sequence_inspect")
        check(any(m["name"] == marker for m in saved["markers"]), "Saved marker missing")
        check(saved["durationFrames"] == 642, "Timeline duration changed")
        print("PASS    Reopened the temporary project in a fresh process and found the marker.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", nargs="?", type=Path, help="Local macOS 0.21.1 CLI release zip")
    options = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("This check uses the macOS CLI and macOS sandbox.")
    with tempfile.TemporaryDirectory(dir="/private/tmp", prefix="mcp-film-demo-") as directory:
        folder = Path(directory)
        (folder / "scratch").mkdir(mode=0o700)
        unpack(folder, options.zip)
        test(folder)
