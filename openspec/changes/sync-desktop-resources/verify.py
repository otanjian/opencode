"""Run from rsmagent with its Python environment. All data and credentials are temporary."""

import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import closing
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch
from urllib.parse import urlsplit


def verify(home):
    # Resolve the selected local server checkout before it reads its test environment.
    os.environ.update(HOME=home, USERPROFILE=home, TMPDIR=home,
                      COW_CREDENTIAL_MASTER_KEY=secrets.token_urlsafe(32))
    tempfile.tempdir = home
    sys.path.insert(0, os.getcwd())
    from tests._desktop_runtime import (
        SETTINGS, load_builtin_tools, open_runtime, roster_entry, shared_skill_dir,
        status_of, write_shared_skill,
    )
    from tests._helpers import WebAppHarness, assign_agents_to_connection
    from tests.test_desktop_auth_flow import _consent_fields, _location
    from tests.test_external_mcp_adapter import FakeClient
    from agent.tools.mcp import external
    from integrations.external import tools
    from integrations.external.adapters import mcp
    from integrations.external.service import ExternalConnectionService

    upstream = FakeClient(tools=[{
        "name": "query", "description": "Only audit",
        "inputSchema": {"type": "object", "properties": {"tool": {"type": "string"}},
                        "required": ["tool"], "additionalProperties": False},
    }], call_result="Audit sample")
    settings = {
        **SETTINGS, "desktop_runtime_distribution_mode": "workbench",
        "desktop_server_tools_enabled": True,
        "external_connections": {"readiness": {"mcp": {"read_execute": True}}},
    }

    with (
        patch.object(mcp, "build_client", lambda ctx: upstream),
        open_runtime(),
        closing(WebAppHarness(Path(home) / "sandbox", settings=settings)) as app,
    ):
        load_builtin_tools()
        shared = write_shared_skill(app, "invoice", extra_files={"scripts/check.txt": b"first version"})
        extra = write_shared_skill(app, "catalog-only")
        # Keep the default Agent's implicit access separate from the two grants we revoke.
        app.add_agent("default-help")
        agents = ["audit", "finance"]
        for agent in agents:
            app.add_agent(agent)
            roster_entry(app, agent, skills=[shared], desktop_plugins=["preview-" + agent],
                         tools_allowlist=["read", "skill"],
                         workspace=str(Path(app.shared_root) / "agents" / agent))
            private = Path(app.agent_workspace(agent)) / "skills" / "review"
            private.mkdir(parents=True)
            (private / "SKILL.md").write_text(
                "---\nname: review\ndescription: private definition\n---\n\n" + agent + " only.\n")
        app.service.appoint_tenant_default_agent(
            tenant_id=app.tenant_id, agent_id="default-help", actor_user_id=app.admin_id)
        reader = app.role("reader", ["skill.read", "skill.use", "tool.read"], grants=[
            ("skill", shared, "read"), ("skill", shared, "use"),
            ("skill", extra, "read"), ("tool", "builtin:read", "read"),
        ])
        operator = app.role("operator", ["agent.read", "agent.use", "chat.use", "tool.execute"],
                            grants=[("agent", "agent:" + agent, action)
                                    for agent in agents for action in ("read", "use")])
        member = app.member("tester", ["reader", "operator"])
        service = ExternalConnectionService(app.service)
        connection = service.create_connection(
            actor_user_id=app.admin_id, scope="tenant", tenant_id=app.tenant_id,
            kind="mcp", name="Audit Reports",
            config={"transport": "streamable_http", "url": "https://mcp.example.com/mcp"})
        assign_agents_to_connection(app.service, app.tenant_id, connection["id"], "audit")
        external._reset_for_tests()
        deadline = time.monotonic() + 10
        while True:
            bindings = tools.authorized_tools(
                tenant_id=app.tenant_id, actor_user_id=member, agent_id="audit", identity=app.service)
            query = next((b for b in bindings if b.tool.metadata.get("remote_tool") == "query"), None)
            if query:
                break
            if time.monotonic() > deadline:
                raise TimeoutError("The fixture MCP binding did not load")
            time.sleep(0.05)
        roster_entry(app, "audit", tools_allowlist=["read", "skill", query.tool.name])

        token = app.login("tester")
        secret = secrets.token_urlsafe(24)
        downloads = []

        class Bridge(BaseHTTPRequestHandler):
            """Exercise the web routes on loopback. Only the harness can consent or change fixtures."""

            def log_message(self, *args):
                pass

            def do_GET(self):
                self.forward()

            def do_POST(self):
                self.forward()

            def forward(self):
                route = urlsplit(self.path).path
                fixture = self.headers.get("X-Fixture") == secret
                body = self.rfile.read(int(self.headers.get("Content-Length", "0"))) or None
                location = None
                if fixture and route.startswith("/fixture/"):
                    if route == "/fixture/update":
                        path = Path(shared_skill_dir(app, "invoice")) / "scripts/check.txt"
                        path.write_bytes(b"second version")
                    if route == "/fixture/revoke":
                        app.revoke_grants(reader)
                    if route == "/fixture/deny":
                        app.revoke_grants(operator)
                    data = json.dumps({"downloads": len(downloads)}).encode()
                    code = 200
                elif fixture and route == "/auth/desktop/authorize":
                    consent = app.get(self.path, token=token)
                    assert status_of(consent) == "200"
                    request_id, csrf = _consent_fields(consent.data.decode())
                    response = app.post(route, {"request_id": request_id, "csrf": csrf,
                                                "decision": "allow"}, token=token)
                    location = _location(response)
                    assert location.startswith("http://127.0.0.1:")
                    data, code = b"", 302
                else:
                    headers = {name: self.headers[name] for name in ("Authorization", "X-Tenant-ID")
                               if self.headers.get(name)}
                    response = app.request(self.path, self.command, body=body.decode() if body else None,
                                           headers=headers, tenant=False)
                    data, code = response.data, int(status_of(response))
                    if body and b"body_base64" in data and json.loads(body).get("resource_id") == shared:
                        downloads.append(route)
                    print(self.command, route, code, flush=True)
                self.send_response(code)
                if location:
                    self.send_header("Location", location)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(data)

        with HTTPServer(("127.0.0.1", 0), Bridge) as listener:
            thread = threading.Thread(target=listener.serve_forever, daemon=True)
            thread.start()
            env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "TMPDIR", "USERPROFILE", "LC_ALL")
                   if k in os.environ}
            env.update(OPENCODE_RSM_DESKTOP_ORIGIN="http://127.0.0.1:%d" % listener.server_port,
                       OPENCODE_FLAGS="rsm_desktop", OPENCODE_DISABLE_MODELS_FETCH="1",
                       OPENCODE_DISABLE_AUTOUPDATE="1", OPENCODE_DISABLE_DEFAULT_PLUGINS="1",
                       RSM_FIXTURE_NONCE=secret)
            script = Path(__file__).resolve().with_name("verify.ts")
            try:
                subprocess.run([shutil.which("bun") or "bun", str(script)], check=True, timeout=180,
                               cwd=script.parents[3] / "packages" / "desktop", env=env)
            finally:
                listener.shutdown()
                thread.join()
            assert upstream.calls == [("query", {"tool": "payload"})], upstream.calls
            assert len(downloads) == 2, downloads
            print("PASS. One public download per revision, one authorized upstream call.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    with tempfile.TemporaryDirectory(prefix="rdai-resource-check-") as root:
        verify(root)
