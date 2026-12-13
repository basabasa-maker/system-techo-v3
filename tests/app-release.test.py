"""Exercise the real release writer in isolated static-app fixtures only."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'build/write-version.py'
BUILD = '20261129-133857'


class AppReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='system-techo-release-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'build').mkdir()
        shutil.copyfile(SCRIPT, self.root / 'build/write-version.py')
        files = {
            'app-release.json': '{"version":"1.0.0"}\n',
            'index.html': f'<!doctype html>\n<head>\n  <meta name="app-build" content="{BUILD}" />\n</head>\n',
            'sw.js': f'const BUILD_VERSION = "{BUILD}";\n',
            'manifest.json': '{}', 'privacy.html': 'privacy', 'support.html': 'support', 'native-transfer.html': 'transfer entry',
            'js/app.js': '// app', 'css/style.css': 'body{}', 'icons/test.png': 'image',
            'vendor/editor.js': '// vendor',
            'shortcuts/health-bridge/system-techo-health.shortcut': 'signed fixture',
            'shortcuts/health-bridge/system-techo-health.zip': 'zip fixture',
            'version.json': '{"existing":"descriptor must survive failure"}\n',
        }
        for name, content in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding='utf-8')

    def run_writer(self, wrapper=None):
        command = [sys.executable, 'build/write-version.py'] if wrapper is None else [sys.executable, '-c', wrapper]
        return subprocess.run(command, cwd=self.root, capture_output=True, text=True)

    def snapshot(self):
        return {name: (self.root / name).read_bytes() for name in ['index.html', 'version.json', 'app-release.json']}

    def assert_failure_preserves_outputs(self, result, before):
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.snapshot(), before)
        self.assertFalse(list(self.root.glob('.release-*')))

    def test_generates_semver_meta_descriptor_and_actual_static_hashes(self):
        original_build = (self.root / 'sw.js').read_bytes()
        result = self.run_writer()
        self.assertEqual(result.returncode, 0, result.stderr)
        page = (self.root / 'index.html').read_text()
        self.assertIn('<meta name="app-version" content="1.0.0" />', page)
        self.assertIn(f'name="app-build" content="{BUILD}"', page)
        descriptor = json.loads((self.root / 'version.json').read_text())
        self.assertEqual(descriptor['version'], '1.0.0')
        self.assertEqual(descriptor['build'], BUILD)
        hashes = {asset['path']: asset['sha256'] for asset in descriptor['assets']}
        self.assertIn('app-release.json', hashes)
        self.assertIn('native-transfer.html', hashes)
        self.assertEqual(len(hashes), len(descriptor['assets']))
        self.assertNotIn('version.json', hashes)
        for name, digest in hashes.items():
            self.assertEqual(digest, hashlib.sha256((self.root / name).read_bytes()).hexdigest(), name)
        self.assertEqual((self.root / 'sw.js').read_bytes(), original_build)
        first = self.snapshot()
        self.assertEqual(self.run_writer().returncode, 0)
        self.assertEqual(self.snapshot(), first, 'rebuilding must not bump semver or change bytes')

    def test_existing_stale_meta_is_updated_from_only_the_release_source(self):
        path = self.root / 'index.html'
        path.write_text(path.read_text().replace('<head>', '<head>\n  <meta name="app-version" content="0.9.0" />'))
        (self.root / 'app-release.json').write_text('{"version":"2.10.3"}\n')
        result = self.run_writer()
        self.assertEqual(result.returncode, 0, result.stderr)
        page = path.read_text()
        self.assertEqual(page.count('name="app-version"'), 1)
        self.assertIn('content="2.10.3"', page)
        self.assertEqual(json.loads((self.root / 'version.json').read_text())['version'], '2.10.3')

    def test_nested_cover_images_are_verified_for_offline_startup(self):
        cover = self.root / 'icons/covers/cover-black.png'
        cover.parent.mkdir(parents=True)
        cover.write_bytes(b'isolated cover image bytes')
        result = self.run_writer()
        self.assertEqual(result.returncode, 0, result.stderr)
        assets = {asset['path']: asset['sha256'] for asset in json.loads((self.root / 'version.json').read_text())['assets']}
        self.assertIn('icons/covers/cover-black.png', assets)
        self.assertEqual(assets['icons/covers/cover-black.png'], hashlib.sha256(cover.read_bytes()).hexdigest())

    def test_invalid_or_missing_release_version_leaves_both_outputs_unchanged(self):
        for value in ['{', '{}', '[]', '{"version":1}', '{"version":"01.0.0"}', '{"version":"1.0"}', '{"version":"20261129-133857"}']:
            with self.subTest(value=value):
                (self.root / 'app-release.json').write_text(value)
                before = self.snapshot()
                self.assert_failure_preserves_outputs(self.run_writer(), before)
        (self.root / 'app-release.json').unlink()
        original_page = (self.root / 'index.html').read_bytes()
        original_descriptor = (self.root / 'version.json').read_bytes()
        self.assertNotEqual(self.run_writer().returncode, 0)
        self.assertEqual((self.root / 'index.html').read_bytes(), original_page)
        self.assertEqual((self.root / 'version.json').read_bytes(), original_descriptor)

    def test_mismatched_build_rejects_before_page_meta_is_changed(self):
        (self.root / 'sw.js').write_text('const BUILD_VERSION = "20261130-000000";')
        before = self.snapshot()
        self.assert_failure_preserves_outputs(self.run_writer(), before)

    def test_missing_static_asset_rejects_before_page_or_descriptor_changes(self):
        (self.root / 'shortcuts/health-bridge/system-techo-health.zip').unlink()
        before = self.snapshot()
        self.assert_failure_preserves_outputs(self.run_writer(), before)

    def test_duplicate_version_meta_rejects_instead_of_leaving_ambiguous_versions(self):
        path = self.root / 'index.html'
        path.write_text(path.read_text().replace('<head>', '<head>\n<meta name="app-version" content="0.1.0" />\n<meta name="app-version" content="0.2.0" />'))
        before = self.snapshot()
        self.assert_failure_preserves_outputs(self.run_writer(), before)

    def test_asset_count_limit_is_checked_before_outputs_change(self):
        for number in range(130):
            (self.root / f'js/additional-{number}.js').write_text('// fixture')
        before = self.snapshot()
        self.assert_failure_preserves_outputs(self.run_writer(), before)

    def test_second_replace_failure_rolls_back_first_output_and_cleans_staging(self):
        # Inject an I/O failure in the actual script; no production file is read/written.
        wrapper = '''import os, runpy
original = os.replace
count = 0
def fail_second(source, target):
    global count
    count += 1
    if count == 2:
        raise OSError("fixture descriptor replacement failed")
    return original(source, target)
os.replace = fail_second
runpy.run_path("build/write-version.py", run_name="__main__")
'''
        before = self.snapshot()
        self.assert_failure_preserves_outputs(self.run_writer(wrapper), before)


if __name__ == '__main__':
    unittest.main()
