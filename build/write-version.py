#!/usr/bin/env python3
"""Generate public release metadata from app-release.json; never read user data."""
from pathlib import Path
import hashlib
import json
import os
import re
import stat
import tempfile

SEMVER = re.compile(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)')
VERSION_META = re.compile(r'''<meta\b(?=[^>]*\bname\s*=\s*["']app-version["'])[^>]*>''', re.IGNORECASE)
BUILD_META = re.compile(r'<meta name="app-build" content="(\d{8}-\d{6})"[^>]*>')


def stage(root, content, mode):
    """Prepare each replacement and rollback file before changing public outputs."""
    descriptor, name = tempfile.mkstemp(prefix='.release-', dir=root)
    path = Path(name)
    try:
        with os.fdopen(descriptor, 'wb') as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        path.chmod(mode)
        return path
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def write_outputs(root, outputs):
    prepared, replaced = [], []
    try:
        for path, content in outputs:
            existed = path.exists()
            old = path.read_bytes() if existed else None
            if old == content:
                continue
            mode = stat.S_IMODE(path.stat().st_mode) if existed else 0o644
            backup = stage(root, old, mode) if existed else None
            # Record the backup immediately so a later staging failure cleans it up.
            prepared.append({'path': path, 'backup': backup, 'next': None})
            prepared[-1]['next'] = stage(root, content, mode)
        for output in prepared:
            os.replace(output['next'], output['path'])
            replaced.append(output)
    except BaseException:
        for output in reversed(replaced):
            if output['backup'] is None:
                output['path'].unlink(missing_ok=True)
            else:
                os.replace(output['backup'], output['path'])
        raise
    finally:
        for output in prepared:
            for key in ['backup', 'next']:
                if output[key] is not None:
                    output[key].unlink(missing_ok=True)


def main():
    root = Path(__file__).resolve().parents[1]
    release = json.loads((root / 'app-release.json').read_text(encoding='utf-8'))
    version = release.get('version') if isinstance(release, dict) else None
    if not isinstance(version, str) or not SEMVER.fullmatch(version):
        raise ValueError('app-release.json version must be MAJOR.MINOR.PATCH without leading zeros')
    sw_builds = re.findall(r'const BUILD_VERSION = "(\d{8}-\d{6})"', (root / 'sw.js').read_text(encoding='utf-8'))
    index_path = root / 'index.html'
    page = index_path.read_text(encoding='utf-8')
    page_builds = list(BUILD_META.finditer(page))
    if len(sw_builds) != 1 or len(page_builds) != 1 or sw_builds[0] != page_builds[0][1]:
        raise ValueError('index.html and sw.js must have matching build versions')
    version_tags = list(VERSION_META.finditer(page))
    if len(version_tags) > 1:
        raise ValueError('index.html must not contain duplicate app-version metadata')
    tag = f'<meta name="app-version" content="{version}" />'
    if version_tags:
        page = VERSION_META.sub(lambda _: tag, page)
    else:
        position = page_builds[0].start()
        prefix = page[page.rfind('\n', 0, position) + 1:position]
        indent = prefix if not prefix.strip() else ''
        page = page[:position] + tag + '\n' + indent + page[position:]
    page_bytes = page.encode('utf-8')

    paths = [root / name for name in ['app-release.json', 'index.html', 'sw.js', 'manifest.json', 'privacy.html', 'support.html', 'native-transfer.html']]
    paths += list((root / 'js').rglob('*.js')) + list((root / 'css').glob('*.css'))
    paths += [path for path in (root / 'icons').rglob('*') if path.is_file()]
    paths += list((root / 'vendor').rglob('*.js'))
    paths += [root / 'shortcuts/health-bridge' / name for name in ['system-techo-health.shortcut', 'system-techo-health.zip']]
    paths = sorted(set(paths))
    if len(paths) > 128:
        raise ValueError('release descriptor must contain at most 128 static assets')
    # Read/hash every required asset before writing either output. Hash the exact
    # generated index bytes, not the old index still on disk during validation.
    assets = [{'path': path.relative_to(root).as_posix(), 'sha256': hashlib.sha256(page_bytes if path == index_path else path.read_bytes()).hexdigest()} for path in paths]
    descriptor = json.dumps({'version': version, 'build': sw_builds[0], 'assets': assets}, ensure_ascii=False, indent=2) + '\n'
    write_outputs(root, [(index_path, page_bytes), (root / 'version.json', descriptor.encode('utf-8'))])
    print(f'[version] {version} (build {sw_builds[0]}): {len(assets)} static files hashed')


if __name__ == '__main__':
    main()
