#!/usr/bin/env python3
"""Debug loopback is app-bound only in Debug; production's list stays exact."""
from pathlib import Path
import plistlib
root = Path(__file__).resolve().parent
source = root / 'BasabasaTecho' / 'Info.plist'
data = plistlib.loads(source.read_bytes())
assert data['WKAppBoundDomains'] == ['basabasa-maker.github.io']
data['WKAppBoundDomains'] = ['basabasa-maker.github.io', '127.0.0.1']
data['NSAppTransportSecurity'] = {'NSAllowsLocalNetworking': True}
(root / 'BasabasaTecho' / 'Info-Debug.plist').write_bytes(plistlib.dumps(data))
