#!/usr/bin/env python3
"""List physically connected Android and iOS phones and the shared lab queue. Read-only: never installs, launches or selects a device."""
import json
import re
import subprocess
import sys
from pathlib import Path


def out(*args):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=30).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ''


def main():
    android = []
    for line in out('adb', 'devices', '-l').splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[1] == 'device' and not parts[0].startswith('emulator-'):
            model = next((p.split(':', 1)[1] for p in parts if p.startswith('model:')), 'unknown')
            android.append(dict(serial=parts[0], model=model))

    ios = []
    for line in out('xcrun', 'xctrace', 'list', 'devices').split('== Simulators ==')[0].splitlines():
        match = re.match(r'^(.*?) \(([^()]*)\) \(([0-9A-Fa-f][0-9A-Fa-f-]{7,39})\)$', line)
        if match and 'Simulator' not in match.group(1):
            ios.append(dict(name=match.group(1).strip(), os=match.group(2), udid=match.group(3)))

    queue = None
    cli = Path.home() / '.local/bin/dcl-phone'
    if cli.is_file():
        queue = out(str(cli), 'status').strip()

    result = dict(android=android, ios=ios, queue=queue)
    if '--json' in sys.argv:
        print(json.dumps(result, indent=2))
        return
    print('Android phones (adb serials):')
    for phone in android:
        print(f"  {phone['serial']}  {phone['model']}")
    if not android:
        print('  none')
    print('iPhone hardware UDIDs (xcrun xctrace):')
    for phone in ios:
        print(f"  {phone['udid']}  {phone['name']}  iOS {phone['os']}")
    if not ios:
        print('  none')
    if queue is not None:
        print('Lab queue:')
        for line in queue.splitlines():
            print('  ' + line)


if __name__ == '__main__':
    main()
