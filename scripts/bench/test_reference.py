"""Synthetic collector inputs. No device, network, or checked-in performance numbers."""
import contextlib
import io
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import mobile_reference as mobile
from reference import PIN, check_baseline, compare, compare_commits, demo, reduce_run, report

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
    raw, args = fixture(f'{label}-0', candidate=label == 'candidate')
    raw['reference']['cold_ms'] *= 1.02 if label == 'repeat' else 1
    build, conditions, run = reduce_run(raw, **args)
    result = dict(schema=1, kind='fixture', build=build, conditions=conditions, runs=[run],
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
                           ('sha', '1' * 39 + '2'), ('build', '2.0.0.1-2222222-staging')]:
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
        repeat['runs'][0]['metrics']['cold_ms'] *= .75
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(ValueError, 'outside noise'):
            report(a, repeat)
        b['runs'][0]['metrics']['rss_peak_mib'] *= 2
        verdicts = {row[0]: row[-1] for row in compare(a, b)}
        self.assertEqual(verdicts['rss_peak_mib'], 'regression')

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

    def test_first_comparison_builds_reference_then_only_current_is_measured(self):
        base, current = '1' * 40, '2' * 40
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            folder = Path(tmp)
            with patch('test_reference.record', wraps=record) as generate:
                demo(folder)
                self.assertEqual([c.args[0] for c in generate.call_args_list],
                                 ['reference', 'candidate'])
                path = folder / base / 'baseline.json'
                data = path.read_bytes()
                check_baseline(json.loads(data), 'fixture')
                generate.reset_mock()
                demo(folder)
                generate.assert_called_once_with('candidate')
                self.assertEqual(path.read_bytes(), data)
                self.assertEqual(len(list((folder / current).glob('run-*.json'))), 2)
                generate.reset_mock()
                with self.assertRaisesRegex(ValueError, 'device baseline'):
                    compare_commits(base, current, 'synthetic', folder, generate)
                generate.assert_not_called()

    def test_invalid_baseline_is_not_cached_and_corrupt_cache_is_not_replaced(self):
        base, current = '1' * 40, '2' * 40
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            folder = Path(tmp)
            path = folder / base / 'baseline.json'
            bad = record('reference')
            bad['runs'][0]['metrics']['fps_median'] = 0
            with self.assertRaisesRegex(ValueError, 'unavailable'):
                compare_commits(base, base, 'synthetic', folder, lambda *_: bad, kind='fixture')
            self.assertFalse(path.exists())
            path.parent.mkdir()
            path.write_text(json.dumps(bad))
            with self.assertRaisesRegex(ValueError, 'unavailable'):
                compare_commits(base, current, 'synthetic', folder, lambda *_: record('candidate'), kind='fixture')
            self.assertEqual(json.loads(path.read_text()), bad)

    def test_commits_saves_baseline_once_and_only_measures_current_afterwards(self):
        base, current = '1' * 40, '2' * 40
        args = SimpleNamespace(command='commits', device='usb-test', platform=None, host='192.168.1.2',
                               base=base, current=base, builds=None, installed=False)
        calls = []

        def sample(phone, url, content, sha):
            calls.append(sha)
            raw, params = fixture(f'{sha[:7]}-launch-{len(calls)}', candidate=sha == current)
            params.update(device=phone.key, content=content)
            return reduce_run(raw, **params)

        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            root = Path(tmp)
            with (patch.object(mobile, 'ROOT', root),
                  patch.object(mobile, 'preview_server', side_effect=lambda *_: contextlib.nullcontext(
                      (URL, (CONTENT[0], mobile.FIXED)))),
                  patch.object(mobile.Phone, 'provision') as install,
                  patch.object(mobile.Phone, 'measure', sample)):
                mobile.capture(args)
                self.assertEqual(calls, [base])
                self.assertEqual([c.args[0] for c in install.call_args_list], [base])
                calls.clear()
                install.reset_mock()
                args.current = current
                mobile.capture(args)
                self.assertEqual(calls, [current])
                self.assertEqual([c.args[0] for c in install.call_args_list], [current])
                calls.clear()
                install.reset_mock()
                mobile.capture(args)
                self.assertEqual(calls, [current])
                self.assertEqual([c.args[0] for c in install.call_args_list], [current])

    def test_managed_install_can_advance_but_not_replace_a_changed_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            phone = mobile.Phone('Android', 'USB-test', root)
            for sha in ('1' * 40, '2' * 40):
                (root / f'{sha}.apk').touch()
            with patch.object(phone, 'installation', side_effect=[None, None, 'first', 'first',
                              'first', 'first', 'second', 'foreign']), patch.object(phone, 'adb', return_value='Success') as adb, \
                    patch.object(mobile, 'command', return_value=mobile.APP):
                phone.provision('1' * 40, root, root)
                phone.provision('1' * 40, root, root)
                phone.provision('2' * 40, root, root)
                with self.assertRaisesRegex(ValueError, 'unmanaged'):
                    phone.provision('1' * 40, root, root)
                self.assertEqual([c.args[:2] for c in adb.call_args_list],
                                 [('install', '-R'), ('install', '-r')])

    def test_fixture_is_never_a_baseline(self):
        with self.assertRaisesRegex(ValueError, 'device baseline'):
            check_baseline(record('reference'))

    def test_series_measures_one_launch_and_aborts_failures(self):
        raw, args = fixture('trial')
        args.update(device='0' * 16, content=(CONTENT[0], mobile.FIXED))
        result = reduce_run(raw, **args)
        identity = result[:2]
        phone = mobile.Phone('Android', 'unused', None)
        with patch.object(phone, 'measure', return_value=result), contextlib.redirect_stdout(io.StringIO()):
            block = mobile.series(phone, URL, CONTENT, args['sha'], identity)
        self.assertEqual(len(block['runs']), 1)
        with patch.object(phone, 'measure', side_effect=RuntimeError('timeout')), self.assertRaises(RuntimeError):
            mobile.series(phone, URL, CONTENT, args['sha'], identity)
        with patch.object(phone, 'measure', side_effect=ValueError('invalid process RSS')), self.assertRaisesRegex(ValueError, 'invalid process RSS'):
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
        readings = ['Thermal Status: 1', 'temperature: 390', 'Thermal Status: 0', 'temperature: 328']
        with patch.object(phone, 'adb', side_effect=readings), patch.object(mobile.time, 'sleep') as wait:
            self.assertEqual(phone.wait_cool()['celsius'], 32.8)
            wait.assert_called_once_with(30)
        with patch.object(phone, 'adb', side_effect=['device', '0', 'package:' + mobile.APP,
                                                     'package:/app/base.apk', 'lastUpdateTime=1']), \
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
