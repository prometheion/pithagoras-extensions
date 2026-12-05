"""The Blender server's own code, run with a stand-in for bpy: what does not need Blender to be told apart. How the
agent's code is run and told (execute_code), how a job of the HTTP threads is run on the main thread, where the log
goes, which files an export says it wrote and how the portal fetches them, and that the tools it lists are the ones
server/tools.json has. What needs Blender, its scenes and its frames, is
the image's to show (scripts/viewport-blender.py).

    python3 blender/test/server_test.py
"""
import http.client
import http.server
import importlib.util
import io
import json
import linecache
import os
import sys
import tempfile
import threading
import types
import unittest
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "..", "server", "server.py")

# bpy and mathutils as far as the module needs them to load; nothing here asks more of them.
bpy = types.ModuleType("bpy")
bpy.app = types.SimpleNamespace(version_string="5.2.2", handlers=types.SimpleNamespace(persistent=lambda fn: fn))
sys.modules["bpy"] = bpy
sys.modules["mathutils"] = types.ModuleType("mathutils")
os.environ.update(BLENDER_SERVER_TOKEN="token", BLENDER_DATA_DIR=tempfile.mkdtemp(prefix="blender-server-test-"),
                  BLENDER_AUTO_PREVIEW="0")
spec = importlib.util.spec_from_file_location("server", SERVER)
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


def setUpModule():
    # What the server logs goes to the process's own output (see the last test): kept out of the tests' report.
    sys.__stdout__ = io.StringIO()


def tearDownModule():
    sys.__stdout__ = sys.stdout


def call(kind, **params):
    return server.handle({"token": "token", "type": kind, "params": params})


class ExecuteCode(unittest.TestCase):
    def setUp(self):
        server.set_project(None, dirty=False)

    def test_code_that_ends_itself_is_told_so_and_the_server_goes_on(self):
        for code, error in (("import sys\nsys.exit(0)", "SystemExit: 0"), ("import sys\nsys.exit()", "SystemExit"),
                            ("raise SystemExit('done')", "SystemExit: done"), ("raise KeyboardInterrupt", "KeyboardInterrupt"),
                            ("class Stop(BaseException):\n    pass\nraise Stop()", "Stop")):
            with self.subTest(code=code):
                answer = call("execute_code", code="print('before')\n" + code + "\nprint('after')")
                self.assertEqual(answer["status"], "error")
                self.assertIn("It printed, before the error:\nbefore", answer["message"])
                self.assertIn(error + "\n", answer["message"])
                self.assertTrue(answer["message"].endswith("what came after it did not run. Blender keeps running.)"), answer["message"])
                self.assertNotIn("after\n", answer["message"])
                self.assertTrue(server.STATE["project"]["dirty"], "what ran before it is in the scene")

    def test_a_job_that_raises_systemexit_does_not_end_the_main_loop(self):
        box = {}
        asker = threading.Thread(target=lambda: box.update(server.run_on_main(lambda: sys.exit(3), timeout=10)))
        asker.start()
        while asker.is_alive():
            server.drain_jobs()   # raises, as Blender's main loop would, if the job let SystemExit through
            asker.join(0.01)
        self.assertEqual(box, {"error": "SystemExit: 3"})

    def test_what_a_script_raises_names_its_file_and_line_and_its_text_is_not_kept(self):
        answer = call("execute_code", code="x = 1\nraise ValueError(x)\n", script_name="scripts/broken.py")
        self.assertIn('File "scripts/broken.py", line 2, in <module>\n    raise ValueError(x)\nValueError: 1', answer["message"])
        self.assertEqual(call("execute_code", code="print(2)\n", script_name="scripts/fine.py")["status"], "success")
        call("execute_code", code="print(3)\n")
        kept = [name for name in ("scripts/broken.py", "scripts/fine.py", "<request>") if name in linecache.cache]
        self.assertEqual(kept, [], "another chat's code could read these")

    def test_a_call_refused_before_any_code_ran_changes_nothing(self):
        for params in ({}, {"code": "print(1)", "args": [1]}, {"code": "def (:"}):
            with self.subTest(params=params):
                self.assertEqual(call("execute_code", **params)["status"], "error")
                self.assertFalse(server.STATE["project"]["dirty"], "nothing ran: the project is as it was")
        answer = call("execute_code", code="def (:", script_name="scripts/typo.py")
        self.assertIn('File "scripts/typo.py", line 1', answer["message"])
        self.assertEqual(call("execute_code", code="raise ValueError('half way')")["status"], "error")
        self.assertTrue(server.STATE["project"]["dirty"], "code that ran and failed may have changed the scene")

    def test_the_log_goes_to_the_container_log_also_while_the_code_runs(self):
        # refresh_view() here logs that the scene could not be summarized, there being no scene: from inside the code.
        answer = call("execute_code", code="refresh_view()\nprint('the code')")
        self.assertEqual(answer["result"], {"output": "the code\n"})
        self.assertIn("scene summary failed", sys.__stdout__.getvalue())
        self.assertTrue(any("scene summary failed" in line for line in server.STATE["log"]), "and to the viewer's log")


class Export(unittest.TestCase):
    """What an export says it wrote: the file, and beside it what the exporter wrote with it, and nothing else."""

    def setUp(self):
        self.folder = os.path.join(server.DATA, "exports")
        os.makedirs(self.folder, exist_ok=True)
        self.addCleanup(lambda: __import__("shutil").rmtree(self.folder))
        self.addCleanup(lambda: delattr(bpy, "ops"))

    def exporter(self, *names):
        """An exporter that writes the file it is given and, beside it, `names`."""
        def write(filepath, **_):
            for name in (os.path.basename(filepath),) + names:
                full = os.path.join(os.path.dirname(filepath), name)
                os.makedirs(os.path.dirname(full), exist_ok=True)
                with open(full, "wb") as f:
                    f.write(name.encode())
        return write

    def test_an_export_names_the_file_and_what_it_wrote_beside_it(self):
        bpy.ops = types.SimpleNamespace(export_scene=types.SimpleNamespace(gltf=self.exporter("scene.bin", "textures/wood.png")))
        # Files that were there and that the export leaves as they are: not its own. One it writes over is.
        for name, data in (("old.glb", b"old"), ("scene.bin", b"stale"), (".hidden", b"h")):
            with open(os.path.join(self.folder, name), "wb") as f:
                f.write(data)
        answer = call("export", format="gltf", path="exports/scene.gltf")
        self.assertEqual(answer["status"], "success", answer)
        self.assertEqual(answer["result"], {"path": os.path.join(os.path.realpath(server.DATA), "exports", "scene.gltf"), "bytes": 10, "files": [
            {"path": "exports/scene.gltf", "bytes": 10}, {"path": "exports/scene.bin", "bytes": 9},
            {"path": "exports/textures/wood.png", "bytes": 17}]})

    def test_an_export_of_one_file_names_that_one_also_where_it_wrote_over_one_alike(self):
        bpy.ops = types.SimpleNamespace(export_scene=types.SimpleNamespace(gltf=self.exporter()))
        call("export", format="glb", path="exports/cube.glb")
        answer = call("export", format="glb", path="exports/cube.glb")
        self.assertEqual(answer["result"]["files"], [{"path": "exports/cube.glb", "bytes": 8}])


class Download(unittest.TestCase):
    """GET /api/files/download: a file of the data folder as it is, for the portal, with the token; nothing outside it."""

    @classmethod
    def setUpClass(cls):
        cls.http = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.Viewer)
        threading.Thread(target=cls.http.serve_forever, daemon=True).start()
        os.makedirs(os.path.join(server.DATA, "exports"), exist_ok=True)
        with open(os.path.join(server.DATA, "exports", "cube glb.glb"), "wb") as f:
            f.write(b"glTF\x02\x00\x00\x00\xff\n\r\x00")

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()

    def get(self, path, token="token"):
        c = http.client.HTTPConnection("127.0.0.1", self.http.server_address[1], timeout=10)
        c.request("GET", "/api/files/download?path=" + urllib.parse.quote(path), headers={"Authorization": f"Bearer {token}"})
        r = c.getresponse()
        return r.status, dict(r.getheaders()), r.read()

    def test_a_file_of_the_data_folder_comes_as_it_is(self):
        status, headers, body = self.get("exports/cube glb.glb")
        self.assertEqual(status, 200)
        self.assertEqual(body, b"glTF\x02\x00\x00\x00\xff\n\r\x00")
        self.assertEqual(headers["Content-Type"], "application/octet-stream")
        self.assertEqual(headers["Content-Length"], str(len(body)))
        self.assertEqual(headers["Content-Disposition"], "attachment; filename*=UTF-8''cube%20glb.glb")

    def test_nothing_outside_the_data_folder_no_folder_and_nothing_without_the_token(self):
        outside = tempfile.NamedTemporaryFile(dir=os.path.dirname(server.DATA), delete=False)
        self.addCleanup(os.remove, outside.name)
        for path in ("../" + os.path.basename(outside.name), outside.name, "exports", "", "exports/none.glb"):
            with self.subTest(path=path):
                status, _, body = self.get(path)
                self.assertEqual(status, 404)
                self.assertEqual(json.loads(body), {"error": f"no such file: {path}"})
        self.assertEqual(self.get("exports/cube glb.glb", token="wrong")[0], 401)


class Tools(unittest.TestCase):
    def test_the_server_lists_the_tools_and_instructions_server_tools_json_has(self):
        with open(os.path.join(HERE, "..", "server", "tools.json"), encoding="utf8") as f:
            kept = json.load(f)
        listed = server.mcp_dispatch({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})["result"]["tools"]
        self.assertEqual(listed, kept["tools"])
        self.assertEqual(server.MCP_INSTRUCTIONS, kept["instructions"])


if __name__ == "__main__":
    unittest.main()
