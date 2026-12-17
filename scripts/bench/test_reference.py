"""Synthetic collector inputs. No device, network, or checked-in performance numbers."""
import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import mobile_reference as mobile
from reference import PIN, check_baseline, compare, reduce_run, report

URL = 'http://192.168.1.2:4567'
CONTENT = ('b' * 64, 'c' * 64)


def fixture(tag, candidate=False, platform='Android'):
    sha = ('2' if candidate else '1') * 40
    kwargs = dict(tag=tag, platform=platform, sha=sha, device='synthetic', preview=URL, content=CONTENT,
                  preflight=dict(state='nominal', celsius=32, wait_s=0))
    scene = dict(source=URL + '/content/contents/', files=40, content=CONTENT[0], models=12,
                 player_mm=[2500, 500, 6700], camera_mm=[2500, 2000, 9700],
                 finished=True, viewport=[1920, 1080], scale=1, lod=2, far=300, fov=75,
                 profile=3, sky=.625, dynamic=False)
    thermal = [dict(state='nominal', power='plugged', celsius=33 if platform == 'Android' else None)
               for _ in range(60)]
    ref = dict(model='Fixture only', os='Test OS', build=f'2.0.0.{2 if candidate else 1}-{sha[:7]}-staging',
               sha=sha, guest=True, cold_ms=1200, jump_ms=6300 if candidate else 5200,
               thermal=thermal, valid_frames=True, before=scene, after=scene.copy())
    raw = dict(tag=tag, platform=platform, build_mode='release', reference=ref, genesis_plaza_commit=PIN,
               toggles=dict(disable_transforms=False, disable_tweens=False), sample_seconds=30,
               warmup_seconds=30, samples=[])
    elapsed = 0
    while elapsed < 30_000_000:
        tail = len(raw['samples']) % 50 == 0
        us = (50000 if candidate else 40000) if tail else (18000 if candidate else 20000)
        elapsed += us
        raw['samples'].append(dict(frame_us=us, t_ms=elapsed // 1000, engine_max_fps=0, vsync_mode=0,
                                   loaded_scene_count=1, visible_draws=80, visible_prim=1000,
                                   process_rss_mb=1200 if tail else (980 if candidate else 1000),
                                   texture_mem_mb=None))
    raw['samples_collected'] = len(raw['samples'])
    return raw, kwargs


def record(label):
    runs = []
    for i, jitter in enumerate((.99, 1, 1.01)):
        raw, args = fixture(f'{label}-{i}', candidate=label == 'candidate')
        raw['reference']['cold_ms'] *= jitter * (1.02 if label == 'repeat' else 1)
        build, conditions, run = reduce_run(raw, **args)
        runs.append(run)
    result = dict(schema=1, kind='fixture', build=build, conditions=conditions, runs=runs,
                  sha=args['sha'], discarded=[])
    if label == 'candidate':
        for key, value in [('process_rss_mb', 0), ('engine_max_fps', 18)]:
            raw, args = fixture(f'invalid-{key}', True)
            raw['samples'][10][key] = value
            try:
                reduce_run(raw, **args)
            except ValueError as exc:
                result['discarded'].append(str(exc))
    return result


class ReferenceTests(unittest.TestCase):
    def test_intervals_not_hud_and_rss_not_allocator(self):
        for platform in ('Android', 'iOS'):
            raw, args = fixture('A', platform=platform)
            raw['samples'][0].update(fps=1, memory_rss_mb=0, texture_mem_mb=2**44)
            _, _, run = reduce_run(raw, **args)
            self.assertIsNone(run['texture_mib'])
            self.assertEqual(run['metrics'], dict(fps_median=50, fps_p1=25, frame_p99_ms=40,
                                                  rss_peak_mib=1200, rss_steady_mib=1000,
                                                  cold_ms=1200, jump_ms=5200))

    def test_invalid_conditions_and_missing_values(self):
        for key, value in [('process_rss_mb', 0), ('process_rss_mb', None), ('frame_us', float('nan')),
                           ('frame_us', -1), ('engine_max_fps', 18), ('loaded_scene_count', 0),
                           ('visible_prim', 0)]:
            raw, args = fixture('bad')
            raw['samples'][11][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                reduce_run(raw, **args)
        for key, value in [('cold_ms', None), ('jump_ms', 0), ('valid_frames', False), ('guest', False),
                           ('sha', '1' * 39 + '2'), ('build', '2.0.0-1111111-dev')]:
            raw, args = fixture('bad')
            raw['reference'][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                reduce_run(raw, **args)
        raw, args = fixture('bad')
        raw['reference']['thermal'][20]['state'] = 'fair'
        with self.assertRaisesRegex(ValueError, 'thermal'):
            reduce_run(raw, **args)
        for key, value in [('source', 'https://peer.decentraland.org'), ('profile', 0), ('far', 200),
                           ('camera_mm', [0, 0, 0]), ('dynamic', True), ('sky', 0), ('finished', False), ('content', 'wrong')]:
            raw, args = fixture('bad')
            for side in ('before', 'after'):
                raw['reference'][side][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                reduce_run(raw, **args)

    def test_noise_and_direction(self):
        a, b = record('reference'), record('candidate')
        self.assertEqual([r[-1] for r in compare(a, b)],
                         ['better', 'regression', 'regression', 'no change', 'no change', 'no change', 'regression'])
        self.assertEqual(len(b['discarded']), 2)
        repeat = record('repeat')
        self.assertTrue(all(r[-1] == 'no change' for r in compare(a, repeat)))
        for run in repeat['runs']:
            run['metrics']['cold_ms'] *= .75
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(ValueError, 'A/A'):
            report(a, repeat)
        b['runs'][0]['metrics']['rss_peak_mib'] *= 2
        with self.assertRaisesRegex(ValueError, 'unstable'):
            compare(a, b)

    def test_no_false_comparisons(self):
        a, b = record('reference'), record('candidate')
        with self.assertRaisesRegex(ValueError, 'reused'):
            compare(a, a)
        for key in ('device', 'content', 'os', 'power', 'viewport', 'pose'):
            with patch.dict(b['conditions'], {key: 'changed'}), self.assertRaisesRegex(ValueError, key):
                compare(a, b)
        b['runs'][0]['metrics'].pop('fps_p1')
        with self.assertRaisesRegex(ValueError, 'unavailable'):
            compare(a, b)

    def test_fixture_is_never_a_baseline(self):
        a = record('reference')
        a['repeat'] = record('repeat')
        with self.assertRaisesRegex(ValueError, 'device baseline'):
            check_baseline(a)

    def test_series_retries_discard_but_aborts_transport_failures(self):
        results = [ValueError('invalid process RSS')]
        for i in range(3):
            raw, args = fixture(f'trial-{i}')
            args.update(device='0' * 16, content=(CONTENT[0], mobile.FIXED))
            results.append(reduce_run(raw, **args))
        identity = results[1][:2]
        phone = mobile.Phone('Android', 'unused', None)
        with patch.object(phone, 'measure', side_effect=results), contextlib.redirect_stdout(io.StringIO()):
            block = mobile.series(phone, URL, CONTENT, args['sha'], identity)
        self.assertEqual(block['discarded'], ['invalid process RSS'])
        self.assertEqual(len(block['runs']), 3)
        with patch.object(phone, 'measure', side_effect=RuntimeError('timeout')), self.assertRaises(RuntimeError):
            mobile.series(phone, URL, CONTENT, args['sha'], identity)

    def test_stale_tag_truncation_and_identity(self):
        for key, value in [('tag', 'stale'), ('sample_seconds', 10), ('build_mode', 'debug'),
                           ('genesis_plaza_commit', 'wrong'), ('samples_collected', 10)]:
            raw, args = fixture('test')
            raw[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                reduce_run(raw, **args)

    def test_deeplink_and_selected_phone(self):
        params = parse_qs(urlsplit(mobile.deeplink(URL, 'A')).query)
        self.assertEqual(params['preview'], [URL])
        self.assertNotIn('realm', params)
        self.assertEqual(params['position'], ['0,0'])
        self.assertEqual(params['gp-benchmark'], ['true'])
        with patch.object(mobile, 'command') as call:
            mobile.Phone('Android', 'USB-test', None).adb('get-state')
            call.assert_called_once_with('adb', '-s', 'USB-test', 'get-state', timeout=180)
        with tempfile.TemporaryDirectory() as tmp:
            phone = mobile.Phone('iOS', '00008101-1234567890123456', Path(tmp))
            def copy(*args, **kwargs):
                self.assertIn(phone.serial, args)
                self.assertIn('Documents/output/gp-benchmark/A.json', args)
                args[-1].write_text('{"tag":"A"}')
            with patch.object(mobile, 'command', side_effect=copy):
                self.assertEqual(phone.pull('output/gp-benchmark/A.json', 1), {'tag': 'A'})

    def test_cooling_and_no_replacement(self):
        phone = mobile.Phone('Android', 'USB-test', None)
        readings = ['Thermal Status: 1', 'temperature: 360', 'Thermal Status: 0', 'temperature: 328']
        with patch.object(phone, 'adb', side_effect=readings), patch.object(mobile.time, 'sleep') as wait:
            self.assertEqual(phone.wait_cool()['celsius'], 32.8)
            wait.assert_called_once_with(30)
        with patch.object(phone, 'adb', side_effect=['device', '0', 'package:' + mobile.APP]), \
                self.assertRaisesRegex(ValueError, 'replace'):
            phone.prepare(Path('unused.apk'))


if __name__ == '__main__':
    import sys
    if len(sys.argv) == 3 and sys.argv[1] == '--fixtures':
        folder = Path(sys.argv[2])
        folder.mkdir(parents=True, exist_ok=True)
        for label in ('reference', 'repeat', 'candidate'):
            (folder / f'{label}.json').write_text(json.dumps(record(label), indent=2) + '\n')
        print('FIXTURE ONLY | synthetic inputs, not a device pass or baseline')
    else:
        unittest.main()
