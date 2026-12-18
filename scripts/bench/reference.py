#!/usr/bin/env python3
"""Validate FIXED mobile runs and compare compact, device-specific records (#3419)."""
import argparse
import json
import math
import re
import statistics
import sys
import uuid
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
PIN = json.loads((ROOT / 'godot/bench/genesis_plaza.config.json').read_text())['genesis_plaza_commit']
SDK = '7.35.2'
FIXED = '0d8fac3cff78d254cca3842f04c1bbbe3b3790b7de8f95035f00214c783e6c20'
N = 1
# Minimum practical change (%), before accounting for observed reference noise.
FLOORS = {'fps_median': 5, 'fps_p1': 10, 'frame_p99_ms': 10, 'rss_peak_mib': 5,
          'rss_steady_mib': 5, 'cold_ms': 10, 'jump_ms': 10}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def positive(x):
    return type(x) in (int, float) and math.isfinite(x) and x > 0


def percentile(sorted_values, p):
    i = (len(sorted_values) - 1) * p
    lo = math.floor(i)
    return sorted_values[lo] + (i - lo) * (sorted_values[math.ceil(i)] - sorted_values[lo])


def release(build, sha):
    require(re.fullmatch('[0-9a-f]{40}', sha), 'expected full CI SHA')
    match = re.fullmatch(r'2\.\d+\.\d+(?:\.\d+)?-([0-9a-f]{7})-(staging|prod|dev)', build)
    require(match and sha.startswith(match[1]), 'expected release build with matching SHA')
    return match[2]


def normalized_conditions(c):
    if not isinstance(c, dict):
        return c
    out = dict(c)
    if isinstance(out.get('fov'), (int, float)):
        out['fov'] = round(float(out['fov']), 3)
    return out


def reduce_run(raw, *, tag, platform, sha, device, preview, content, preflight):
    require(raw.get('tag') == tag, 'stale result')
    require(not raw.get('error'), raw.get('error'))
    require(raw.get('build_mode') == 'release' and raw.get('platform') == platform, 'platform/build')
    require(raw.get('genesis_plaza_commit') == PIN, 'different GP pin')
    require(raw.get('sample_seconds') == raw.get('warmup_seconds') == 30, 'window')
    require(raw.get('toggles') == {'disable_tweens': False, 'disable_transforms': False}, 'toggles')
    ref = raw.get('reference')
    require(isinstance(ref, dict), 'no reference telemetry: incompatible build')
    require(ref.get('sha') == sha, 'wrong CI commit')
    env = release(ref['build'], sha)
    require(ref.get('guest') is True, 'not a dedicated guest')
    require(ref.get('valid_frames') is True, 'pose, focus, profile, sky or world drift')
    c = ref.get('before')
    require(c and normalized_conditions(c) == normalized_conditions(ref.get('after')), 'render conditions changed')
    source = urlsplit(c['source'])
    require((source.scheme, source.netloc) == ('http', urlsplit(preview).netloc), 'not FIXED preview')
    require(c['content'] == content[0] and c['files'] > 0, 'loaded content differs from preview')
    require(c['models'] > 0 and c.get('finished') is True, 'incomplete models')
    require(c['player_mm'] == [2500, 500, 6700] and c['camera_mm'] == [2500, 2000, 9700], 'pose')
    require(c['profile'] == 3 and c['dynamic'] is False and c['scale'] == 1 and c['lod'] == 2
            and c['far'] == 300 and c['sky'] == 0.625, 'not High / fixed 15:00')
    require(len(c['viewport']) == 2 and c['viewport'][0] > c['viewport'][1] > 0 and positive(c['fov']),
            'viewport or camera')
    require(ref['model'] and ref['os'], 'missing device info')
    readings = ref['thermal']
    allowed = ('nominal',) if platform == 'Android' else ('nominal', 'fair', 'serious')
    require(preflight['state'] == 'nominal' and len(readings) >= 30
            and all(r['state'] in allowed for r in readings), 'thermal not nominal')
    states = [r['state'] for r in readings]
    peak = 'serious' if 'serious' in states else ('fair' if 'fair' in states else 'nominal')
    power = readings[0]['power']
    require(power in ('full', 'plugged', 'usb', 'wireless', 'unplugged') and
            all(r['power'] == power for r in readings), 'power changed or unknown')
    thermal = {'state': peak, 'checks': len(readings), 'wait_s': preflight['wait_s']}
    if platform == 'Android':
        temps = [r['celsius'] for r in readings]
        require(positive(preflight['celsius']) and preflight['celsius'] <= 38 and
                all(positive(t) and t < 40 for t in temps), 'battery temperature')
        thermal.update(start_c=preflight['celsius'], max_c=max(temps))

    samples = raw['samples']
    require(len(samples) == raw['samples_collected'] and len(samples) >= 100, 'short sample')
    frames, rss, textures = [], [], []
    last = -1
    for s in samples:
        require(s['t_ms'] > last, 'non-monotonic samples')
        last = s['t_ms']
        require(s['engine_max_fps'] == 0 and s['vsync_mode'] == samples[0]['vsync_mode'], 'FPS cap/vsync')
        require(s['loaded_scene_count'] == 1 and positive(s['visible_draws']) and positive(s['visible_prim']),
                'scene count or empty frame')
        require(positive(s.get('frame_us')), 'invalid frame interval')
        require(positive(s.get('process_rss_mb')) and s['process_rss_mb'] < 65536, 'invalid process RSS')
        frames.append(s['frame_us'])
        rss.append(s['process_rss_mb'])
        textures.append(s.get('texture_mem_mb'))
    require(30000 <= last < 31000 and abs(sum(frames) / 1000 - last) < 250, 'truncated window')
    frames.sort()
    fps = [1e6 / us for us in reversed(frames)]
    metrics = dict(fps_median=statistics.median(fps), fps_p1=percentile(fps, .01),
                   frame_p99_ms=percentile(frames, .99) / 1000, rss_peak_mib=max(rss),
                   rss_steady_mib=statistics.median(rss), cold_ms=ref.get('cold_ms'), jump_ms=ref.get('jump_ms'))
    require(all(map(positive, metrics.values())), 'missing timing')
    texture = statistics.median(textures) if all(positive(t) and t < 65536 for t in textures) else None
    conditions = {k: v for k, v in normalized_conditions(c).items() if k != 'source'}
    conditions.update(content=content[1], device=device, platform=platform, model=ref['model'], os=ref['os'], env=env,
                      pin=PIN, sdk=SDK, power=power, vsync=samples[0]['vsync_mode'], pose='plaza-v1',
                      cache='single', window_s=30, warmup_s=30)
    run = dict(tag=tag, frames=len(frames), thermal=thermal, texture_mib=texture,
               metrics={k: round(v, 4) for k, v in metrics.items()})
    return ref['build'], conditions, run


def aggregate(record):
    require(record['schema'] == 1 and record['kind'] in ('fixture', 'device'), 'record type')
    c = record['conditions']
    if record['kind'] == 'device':
        require(c['content'] == FIXED and c['platform'] in ('Android', 'iOS')
                and re.fullmatch('[0-9a-f]{16}', c['device']), 'missing device or content evidence')
    require(release(record['build'], record['sha']) == c['env'], 'build environment')
    require(c['pin'] == PIN and c['sdk'] == SDK and c['finished'] is True
            and re.fullmatch('[0-9a-f]{64}', c['content']) and c['models'] > 0
            and c['profile'] == 3 and c['scale'] == 1 and c['sky'] == 0.625 and c['dynamic'] is False
            and c['lod'] == 2 and c['far'] == 300 and c['window_s'] == c['warmup_s'] == 30
            and c['pose'] == 'plaza-v1' and c['cache'] == 'single', 'not FIXED')
    runs = record['runs']
    require(len(runs) == N and len({r['tag'] for r in runs}) == N, 'need independent runs')
    for run in runs:
        thermal = run['thermal']
        require(thermal['state'] in ('nominal', 'fair', 'serious') and thermal['checks'] >= 30 and run['frames'] >= 100,
                'invalid thermal or frame evidence')
        if c['platform'] == 'Android':
            require(0 < thermal['start_c'] <= 38 and 0 < thermal['max_c'] < 40, 'battery temperature')
    summary = {}
    for key, floor in FLOORS.items():
        values = [r['metrics'].get(key) for r in runs]
        require(all(map(positive, values)), f'unavailable: {key}')
        center = statistics.median(values)
        spread = max(abs(v - center) for v in values) * 100 / center
        require(spread <= 2 * floor, f'unstable {key}: {spread:.2f}% spread; repeat')
        summary[key] = center, max(floor, spread)
    return summary


def compare(a, b):
    require(a['kind'] == b['kind'], 'fixture/device mismatch')
    changed = sorted(k for k in a['conditions'].keys() | b['conditions'].keys()
                     if a['conditions'].get(k) != b['conditions'].get(k))
    require(not changed, 'incomparable: ' + ', '.join(changed))
    require(not {r['tag'] for r in a['runs']}.intersection(r['tag'] for r in b['runs']), 'reused runs')
    left, right = aggregate(a), aggregate(b)
    if a['conditions']['platform'] == 'Android':
        starts = [run['thermal']['start_c'] for run in a['runs'] + b['runs']]
        require(max(starts) - min(starts) <= 3, 'starting temperatures differ by more than 3 C')
    rows = []
    for key, (base, noise) in left.items():
        value = right[key][0]
        delta = 100 * (value - base) / base
        gain = delta if key.startswith('fps_') else -delta
        verdict = 'no change' if abs(delta) <= noise else ('better' if gain > 0 else 'regression')
        rows.append((key, base, value, delta, noise, verdict))
    return rows


def report(a, b):
    rows = compare(a, b)
    same_build = a['sha'] == b['sha'] and a['build'] == b['build']
    c = a['conditions']
    title = 'Same build: repeatability check' if same_build else 'Saved reference vs current build'
    print(f"{a['kind'].upper()} | {title} | {c['model']} | FIXED {c['content'][:12]}")
    print(f"{c['pose']} | High | fixed 15:00 | {c['window_s']}s | {c['power']} | nominal")
    current = 'repeat' if same_build else 'current'
    for label, record in [('reference', a), (current, b)]:
        print(f"{label}: {record['build']}  {record['sha']}  discarded: {len(record['discarded'])}")
        if not all(positive(r.get('texture_mib')) and r['texture_mib'] < 65536 for r in record['runs']):
            print('  texture memory unavailable (not scored)')
        for reason in record['discarded']:
            print('  -', reason)
    print(f"{'metric':17} {'reference':>10} {current:>10} {'delta':>9} {'noise':>8}  verdict")
    for key, base, value, delta, noise, verdict in rows:
        print(f'{key:17} {base:10.2f} {value:10.2f} {delta:+8.2f}% {noise:7.2f}%  {verdict}')
    if same_build:
        require(all(row[-1] == 'no change' for row in rows), 'repeat outside noise; no baseline')
    return rows


def check_baseline(record, kind='device'):
    require(record['kind'] == kind, f'need a verified {kind} baseline')
    require(record['conditions'].get('device') == 'synthetic' or re.fullmatch('[0-9a-f]{16}', record['conditions'].get('device', '')), 'missing device')
    aggregate(record)


def save(path, record):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('x') as out:
        json.dump(record, out, indent=2, allow_nan=False)
        out.write('\n')
    print(f'Saved: {path}')


def compare_commits(base, current, device, folder, measure, *, kind='device'):
    # A checked-in reference takes precedence over scratch data on another workstation.
    reference = folder / base / 'baseline.json'
    if kind == 'device':
        reviewed = ROOT / 'docs/bench/references' / device / base / 'baseline.json'
        if reviewed.is_file():
            reference = reviewed
    if reference.exists():
        baseline = json.loads(reference.read_text())
        check_baseline(baseline, kind)
        require(baseline['sha'] == base and baseline['conditions']['device'] == device,
                'cached baseline is for another commit or phone')
        print(f'Using saved reference: {reference} (skipping reference build)', flush=True)
        if base == current:
            print('Reference already saved for this build; nothing to measure', flush=True)
            return
    else:
        require(base == current, 'no saved reference: run the baseline first (BASE BASE)')
        print('No saved reference: measuring the baseline in one launch', flush=True)
        baseline = measure(base)
        require(baseline['sha'] == base and baseline['conditions']['device'] == device,
                'wrong reference commit or phone')
        check_baseline(baseline, kind)
        save(reference, baseline)
        return
    print('Measuring current build: one launch', flush=True)
    result = measure(current)
    require(result['sha'] == current, 'wrong current commit')
    report(baseline, result)
    save(folder / current / f'run-{uuid.uuid4().hex[:12]}.json', result)


def demo(folder):
    from test_reference import record

    base, current = '1' * 40, '2' * 40
    print('FIXTURE ONLY: no phone or release measurements')
    compare_commits(base, base, 'synthetic', folder, lambda sha: record('reference'), kind='fixture')
    compare_commits(base, current, 'synthetic', folder, lambda sha: record('candidate'), kind='fixture')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest='command', required=True)
    cmds.add_parser('check-content', help='build and serve two fresh previews, without a phone')
    diff = cmds.add_parser('compare')
    diff.add_argument('reference', type=Path)
    diff.add_argument('candidate', type=Path)
    example = cmds.add_parser('demo', help='exercise baseline creation and reuse with synthetic samples')
    example.add_argument('--out', type=Path, default=Path('bench-results/demo'))
    pair = cmds.add_parser('commits', help='measure two commits; reuse a verified reference on this phone')
    pair.add_argument('base', help='reference commit SHA')
    pair.add_argument('current', help='current commit SHA')
    pair.add_argument('--device', required=True, help='USB serial or hardware UDID of a dedicated lab phone')
    pair.add_argument('--platform', choices=['Android', 'iOS'], help='override hardware ID detection')
    pair.add_argument('--host', help='LAN IPv4 if the default route is not the phone network')
    source = pair.add_mutually_exclusive_group()
    source.add_argument('--builds', type=Path, help='directory of <full-sha>.apk or signed <full-sha>.app')
    source.add_argument('--installed', action='store_true', help='use existing app with cached reference or two identical SHAs')
    run = cmds.add_parser('run', help='explicit single-build capture')
    run.add_argument('--platform', required=True, choices=['Android', 'iOS'])
    run.add_argument('--device', required=True, help='dedicated adb serial or iOS hardware UDID')
    run.add_argument('--host', required=True, help='reachable LAN IPv4 of this computer')
    run.add_argument('--sha', required=True, help='full CI commit')
    mode = run.add_mutually_exclusive_group(required=True)
    mode.add_argument('--baseline', action='store_true', help='require an independent repeat')
    mode.add_argument('--against', type=Path)
    app = run.add_mutually_exclusive_group(required=True)
    app.add_argument('--install', type=Path, help='CI APK or signed .app; refuses replacement')
    app.add_argument('--installed', action='store_true', help='dedicated device with CI release present')
    run.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    if args.command == 'compare':
        baseline = json.loads(args.reference.read_text())
        if baseline['kind'] == 'device':
            check_baseline(baseline)
        report(baseline, json.loads(args.candidate.read_text()))
    elif args.command == 'demo':
        demo(args.out)
    elif args.command == 'check-content':
        from mobile_reference import check_content
        check_content()
    else:
        from mobile_reference import capture
        capture(args)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, RuntimeError) as error:
        sys.exit(f'REJECTED: {error}')
