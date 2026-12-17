"""Physical-device transport for reference.py. No auto-selection, clearing data or LIVE fallback."""
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import shutil
import socket
import subprocess
import tempfile
import time
import uuid
from contextlib import contextmanager
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from reference import (FIXED, N, PIN, ROOT, SDK, aggregate, check_baseline, compare_commits,
                       reduce_run, report, require, save)

APP = 'org.decentraland.godotexplorer'
LOCK_DIR = Path('/tmp')
IOS_ID = re.compile(r'[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}|[0-9A-Fa-f]{40}')


def command(*args, timeout=60, **kwargs):
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=timeout, **kwargs)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(f'{args[0]} timeout') from exc
    if result.returncode:
        raise RuntimeError(f'{args[0]}: {(result.stderr or result.stdout)[-500:]}')
    return result.stdout.strip()


def fingerprint(url, scene):
    request = Request(url + '/content/entities/active', b'{"pointers":["0,0"]}',
                      {'Content-Type': 'application/json'})
    with urlopen(request, timeout=10) as response:
        entities = json.load(response)
    require(len(entities) == 1 and '0,0' in entities[0]['pointers'], 'wrong preview scene')
    files = {f['file'].lower(): f['hash'] for f in entities[0]['content']}
    require('bin/index.js' in files and 'main.crdt' in files, 'missing built content')

    def digest(mapping):
        data = json.dumps(mapping, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()
        return hashlib.sha256(data).hexdigest()

    # SDK preview IDs contain absolute paths, mtimes and the host name. They prove which
    # mapping the client loaded *this time*. Compare bytes, not these IDs, across builds.
    local = {p.relative_to(scene).as_posix().lower(): p for p in scene.rglob('*')
             if 'node_modules' not in p.parts and p.is_file()}
    hashes = {}
    for name in files:
        with local[name].open('rb') as f:
            hashes[name] = hashlib.file_digest(f, 'sha256').hexdigest()
    return digest(files), digest(hashes)


@contextmanager
def preview_server(work, host):
    # A fresh snapshot avoids dirty files, stale dist/ and sharing a running preview by accident.
    scene = work / 'central-plaza'
    archive = work / 'fixed.tar.gz'
    with archive.open('xb') as out:
        try:
            subprocess.run(['gh', 'api', f'repos/decentraland-scenes/Genesis-Plaza-2025/tarball/{PIN}'],
                           stdout=out, check=True, timeout=600)
        except subprocess.SubprocessError as exc:
            raise RuntimeError('cannot obtain FIXED scene; check gh repository access') from exc
    command('tar', '-xzf', archive, '--strip-components', '1', '-C', work, timeout=180)
    env = dict(os.environ, npm_config_cache=str(work / 'npm'), CI='true', DCL_DISABLE_ANALYTICS='true')
    command('npm', 'install', '--no-save', '--no-audit', '--no-fund', '--ignore-scripts',
            f'@dcl/sdk-commands@{SDK}', '@dcl/asset-packs@2.15.3', cwd=scene, env=env, timeout=360)
    sdk = scene / 'node_modules/.bin/sdk-commands'
    command(sdk, 'build', '--production', '--skip-install', cwd=scene, env=env, timeout=180)
    with socket.socket() as sock:
        sock.bind(('0.0.0.0', 0))
        port = sock.getsockname()[1]
    url = f'http://{host}:{port}'
    with (work / 'preview.log').open('w') as log:
        proc = subprocess.Popen([sdk, 'start', '--no-client', '--skip-build', '--no-watch', '--port', str(port)], cwd=scene,
                                stdout=log, stderr=subprocess.STDOUT, env=env, start_new_session=True)
        try:
            deadline = time.monotonic() + 180
            while time.monotonic() < deadline and proc.poll() is None:
                try:
                    content = fingerprint(url, scene)
                except (OSError, ValueError):
                    time.sleep(1)
                    continue
                require(proc.poll() is None, 'preview exited')
                require(content[1] == FIXED,
                        f'published bytes differ from FIXED: {content[1]}')
                print(f'FIXED {PIN} | sdk {SDK} | content {content[1]}', flush=True)
                yield url, content
                return
            raise RuntimeError('FIXED preview failed: ' + (work / 'preview.log').read_text()[-500:])
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait()


def check_content():
    digests = []
    for _ in range(2):
        with tempfile.TemporaryDirectory() as tmp, preview_server(Path(tmp), '127.0.0.1') as (url, pair):
            require(pair == fingerprint(url, Path(tmp) / 'central-plaza'), 'preview changed while serving')
            digests.append(pair[1])
    require(digests[0] == digests[1], 'FIXED bytes differ across clean builds')
    print('PASS: same published bytes across two clean previews (host only, no device)')


def deeplink(url, tag):
    return 'decentraland://open?' + urlencode({
        'preview': url, 'position': '0,0', 'gp-benchmark': 'true', 'bench-reference': 1,
        'pulse': 'false', 'bench-tag': tag, 'bench-warmup': 30, 'bench-sample': 30,
        'force-graphic-profile': 3, 'fixed-skybox-time': 'true',
    })


class Phone:
    def __init__(self, platform, serial, work):
        self.platform = platform
        self.serial = serial
        self.key = hashlib.sha256(serial.encode()).hexdigest()[:16]
        self.android = platform == 'Android'
        self.work = work

    def adb(self, *args):
        return command('adb', '-s', self.serial, *args, timeout=180)

    def ios(self, action, sub, *args):
        return command('xcrun', 'devicectl', 'device', action, sub, '--device', self.serial,
                       *args, timeout=180 if action == 'install' else 30)

    def installation(self):
        if self.android:
            require(self.adb('get-state') == 'device', 'adb not ready')
            require(self.adb('shell', 'getprop ro.kernel.qemu') != '1', 'emulator')
            packages = self.adb('shell', f'pm list packages {APP}').splitlines()
            require(all(line.startswith('package:') for line in packages), 'cannot list installed apps')
            if f'package:{APP}' not in packages:
                return None
            path = self.adb('shell', f'pm path {APP}')
            updated = re.search(r'lastUpdateTime=([^\n]+)', self.adb('shell', f'dumpsys package {APP}'))
            require(path.startswith('package:') and updated, 'unknown installed package identity')
            identity = path + updated[1]
        else:
            require(IOS_ID.fullmatch(self.serial), 'use hardware UDID, not device name or CoreDevice UUID')
            apps = self.work / f'apps-{uuid.uuid4().hex}.json'
            self.ios('info', 'apps', '--json-output', apps)
            entries = json.loads(apps.read_text())['result']['apps']
            app = next((a for a in entries if a['bundleIdentifier'] == APP), None)
            if not app:
                return None
            require(app.get('url') and app.get('bundleVersion'), 'unknown installed app identity')
            identity = app['url'] + app['bundleVersion']
        return hashlib.sha256(identity.encode()).hexdigest()

    def prepare(self, install, managed=None):
        installed = self.installation()
        if not install:
            require(installed, 'CI app not installed')
            return
        require(not installed or (managed and managed == installed),
                'refusing to replace an existing app not installed by this runner')
        if self.android:
            require(command('apkanalyzer', 'manifest', 'application-id', install) == APP, 'wrong APK')
            require('Success' in self.adb('install', '-r' if installed else '-R', str(install.resolve())),
                    'install failed')
        else:
            info = plistlib.loads((install / 'Info.plist').read_bytes())
            require(info['CFBundleIdentifier'] == APP, 'wrong app')
            self.ios('install', 'app', str(install.resolve()))

    def provision(self, sha, builds, folder):
        receipt = folder / 'installation.json'
        previous = json.loads(receipt.read_text()) if receipt.exists() else {}
        installed = self.installation()
        if installed:
            require(previous.get('identity') == installed,
                    'refusing to replace an unmanaged installation; use a clean lab phone')
            if previous['sha'] == sha:
                return
        if builds:
            artifact = builds / (sha + ('.apk' if self.android else '.app'))
            require(artifact.exists(), f'missing CI artifact: {artifact}')
        else:
            require(self.android, 'iOS requires --builds with signed <sha>.app directories')
            artifact = self.work / f'{sha}.apk'
            url = f'https://mobile-artifacts.dclregenesislabs.xyz/android/main/{sha}/decentraland.godot.client.apk'
            print(f'Fetching main CI APK for {sha}', flush=True)
            try:
                with urlopen(url, timeout=180) as source, artifact.open('xb') as target:
                    shutil.copyfileobj(source, target)
            except OSError as exc:
                raise RuntimeError(f'cannot fetch CI APK for {sha}: {exc}; supply --builds') from exc
        # Recheck ownership after the download; never uninstall or request a downgrade.
        self.prepare(artifact, installed)
        identity = self.installation()
        require(identity, 'cannot verify installation')
        folder.mkdir(parents=True, exist_ok=True)
        receipt.write_text(json.dumps(dict(identity=identity, sha=sha)) + '\n')

    def pull(self, name, timeout):
        deadline = time.monotonic() + timeout
        error = 'no result'
        throttled = False
        while time.monotonic() < deadline:
            if self.android:
                throttled |= self.thermal_status() != 0
            target = self.work / uuid.uuid4().hex
            try:
                if self.android:
                    self.adb('pull', f'/sdcard/Android/data/{APP}/files/gp-benchmark/{name}', target)
                else:
                    self.ios('copy', 'from', '--domain-type', 'appDataContainer', '--domain-identifier',
                             APP, '--source', 'Documents/' + name, '--destination', target)
                require(not throttled, 'thermalservice rose during run')
                text = target.read_text().strip()
                return json.loads(text) if name.endswith('.json') else text
            except (OSError, RuntimeError, json.JSONDecodeError) as exc:
                error = str(exc)
                time.sleep(3)
        raise RuntimeError(f'{name} timeout: check foreground, permissions and release support: {error}')

    def thermal_status(self):
        status = self.adb('shell', 'dumpsys thermalservice')
        level = re.search(r'Thermal Status:\s*(\d+)', status)
        require(level, 'missing thermalservice')
        return int(level[1])

    def wait_cool(self):
        start = time.monotonic()
        while time.monotonic() - start < 900:
            if self.android:
                level = self.thermal_status()
                temp = re.search(r'temperature:\s*(\d+)', self.adb('shell', 'dumpsys battery'))
                require(temp and int(temp[1]) > 0, 'missing battery temperature')
                celsius = int(temp[1]) / 10
                cool = level == 0 and celsius <= 35
            else:
                token = str(uuid.uuid4()).upper()
                self.ios('process', 'launch', '--terminate-existing', APP, '--', f'--gp-thermal={token}')
                state = self.pull(f'gp-thermal-{token}.txt', 30)
                require(state in ('nominal', 'fair', 'serious', 'critical'), 'unknown iOS thermal state')
                cool, celsius = state == 'nominal', None
            if cool:
                return dict(state='nominal', celsius=celsius, wait_s=round(time.monotonic() - start))
            print('Waiting for nominal thermal state...', flush=True)
            time.sleep(30)
        raise RuntimeError('device did not cool within 15 min')

    def measure(self, url, content, sha):
        tag = 'ref-' + uuid.uuid4().hex
        link = deeplink(url, tag)
        preflight = self.wait_cool()
        if self.android:
            self.adb('shell', 'am force-stop ' + APP)
            result = self.adb('shell', f"am start -W -a android.intent.action.VIEW -d '{link}' {APP}")
            require('Status: ok' in result, 'launch failed')
        else:
            self.ios('process', 'launch', '--terminate-existing', '--payload-url', link, APP)
        name = tag + '.json'
        raw = self.pull(name if self.android else 'output/gp-benchmark/' + name, 360)
        require(fingerprint(url, self.work / 'central-plaza') == content, 'preview changed')
        return reduce_run(raw, tag=tag, platform=self.platform, sha=sha, preview=url, content=content,
                          device=self.key, preflight=preflight)


def series(phone, url, content, sha, identity):
    runs, discarded = [], []
    for _ in range(N + 2):
        try:
            build, conditions, run = phone.measure(url, content, sha)
            require((build, conditions) == identity, 'build or conditions differ from prime')
        except (KeyError, TypeError, ValueError) as exc:
            print(f'Discard: {exc}', flush=True)
            discarded.append(str(exc))
            continue
        print(f"{len(runs)+1}/{N} {run['metrics']}", flush=True)
        runs.append(run)
        if len(runs) == N:
            record = dict(schema=1, kind='device', sha=sha, build=build, conditions=conditions,
                          runs=runs, discarded=discarded)
            aggregate(record)
            return record
    raise ValueError('not enough valid runs: ' + '; '.join(discarded))


def commit_sha(value):
    require(re.fullmatch('[0-9a-fA-F]{7,40}', value), 'expected commit SHA, not branch name')
    if len(value) == 40:
        return value.lower()
    return command('git', 'rev-parse', '--verify', value + '^{commit}', cwd=ROOT)


def capture(args):
    require(re.fullmatch('[a-zA-Z0-9_-]+', args.device), 'USB serial required')
    platform = args.platform or ('iOS' if IOS_ID.fullmatch(args.device) else 'Android')
    if platform == 'iOS':
        require(IOS_ID.fullmatch(args.device), 'expected iOS hardware UDID')
        args.device = args.device.upper() if '-' in args.device else args.device.lower()
    pair = args.command == 'commits'
    baseline = None
    if pair:
        base, current = commit_sha(args.base), commit_sha(args.current)
        require(platform == 'Android' or args.builds or args.installed, 'iOS needs --builds or --installed')
    else:
        require(re.fullmatch('[0-9a-f]{40}', args.sha), 'expected full CI SHA')
        require(not args.out.exists(), 'output exists')
        if args.against:
            baseline = json.loads(args.against.read_text())
            check_baseline(baseline)
    if not args.host:
        # UDP connect selects an interface without sending any packets.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(('192.0.2.1', 9))
            args.host = sock.getsockname()[0]
    address = ipaddress.IPv4Address(args.host)
    require(address.is_private and not address.is_loopback and not address.is_unspecified,
            'pass --host with a reachable LAN IPv4')
    lock = LOCK_DIR / f'pi-s32-device-{args.device}.lock'
    lock.mkdir()
    try:
        with tempfile.TemporaryDirectory() as tmp, preview_server(Path(tmp), args.host) as (url, content):
            phone = Phone(platform, args.device, Path(tmp))
            folder = ROOT / 'bench-results' / phone.key

            def measure(sha, repeat):
                if pair and not args.installed:
                    phone.provision(sha, args.builds, folder)
                else:
                    require(not (pair and repeat and base != current), '--installed needs a saved reference')
                    phone.prepare(None if pair else args.install)
                print(f'Priming {sha} (guest and cache, not scored)', flush=True)
                build, conditions, _ = phone.measure(url, content, sha)
                if baseline:
                    require(conditions == baseline['conditions'], 'prime differs from reference conditions')
                params = (phone, url, content, sha, (build, conditions))
                record = series(*params)
                if repeat:
                    record['repeat'] = series(*params)
                return record

            if pair:
                compare_commits(base, current, phone.key, folder, measure)
            else:
                record = measure(args.sha, args.baseline)
                if args.baseline:
                    report(record, record['repeat'])
                    check_baseline(record)
                else:
                    report(baseline, record)
                save(args.out, record)
    finally:
        lock.rmdir()
