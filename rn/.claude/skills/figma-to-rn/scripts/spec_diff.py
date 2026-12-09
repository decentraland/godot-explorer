#!/usr/bin/env python3
"""Node-by-node Figma-vs-RN diff (§8.6): positions, sizes, colours, strokes, radii and type, no eyeballing.

  python3 -I spec_diff.py --figma figma_spec.json --rn <capture dir> [--ids a,b] [--json out.json] [--tol 2]
                          [--aliases aliases.json]

--aliases maps copy the Figma still uses to the current string ({"Last Played": "Jump back in"}): renamed copy is
compared as the current one.

--figma is the return of `figma_spec.js` ({frame id: {w, h, nodes}}); --rn holds `ci_capture.sh ... --dom` output
(`<gallery id>.json`, whose id ends in `__<node with ->`). Both are in frame px (720x1600). Every Figma leaf is paired
with the nearest RN element of the same kind (text, icon, image/box), preferring the same text, and each pair prints
what differs beyond the tolerance. Unpaired Figma leaves are "missing", unpaired painted RN boxes "extra". Sample text
(Figma "000", "Casai") is data, so text width and content are only compared when both strings are equal. In a frame
with a bottom sheet only the sheet is compared: the dimmed home behind it is the standard screen.
"""
import argparse, json, os, re, sys

WEIGHT = {'thin': 100, 'extralight': 200, 'light': 300, 'regular': 400, 'medium': 500, 'semibold': 600,
          'bold': 700, 'extrabold': 800, 'black': 900}
GROUP = {'text': 'text', 'icon': 'icon', 'image': 'area', 'box': 'area'}


def weight(n):
    style = n.get('ff', '').split('-')[-1] if n.get('ff', '').startswith('Inter-') else n.get('fw', '')
    key = str(style).lower().replace(' ', '').replace('italic', '') or 'regular'
    return WEIGHT.get(key, int(key) if key.isdigit() else 400)


def rgb(c):
    m = re.match(r's?#([0-9a-f]{6})(?:@([\d.]+))?$', str(c))
    return (tuple(int(m.group(1)[i:i + 2], 16) for i in (0, 2, 4)), float(m.group(2) or 1)) if m else None


def same_colour(a, b, tol=4):
    pa, pb = rgb(a), rgb(b)
    if not pa or not pb:
        return str(a).upper() == str(b).upper()
    return max(abs(x - y) for x, y in zip(pa[0], pb[0])) <= tol and abs(pa[1] - pb[1]) <= 0.03


def colours_equal(fa, fb):
    sa = [c for c in fa or [] if rgb(c)]
    sb = [c for c in fb or [] if rgb(c)]
    return len(sa) == len(sb) and all(any(same_colour(a, b) for b in sb) for a in sa)


ALIASES = {}


def norm_text(s, case=None):
    s = re.sub(r'\s+', ' ', s or '').strip()
    s = ALIASES.get(s.upper(), s)
    return s.upper() if case in ('UPPER', 'uppercase') else s


def kind(n, frame_area):
    k = n['k']
    if k == 'icon' and not n.get('c') and n['b'][2] * n['b'][3] > 80 * 80:
        return 'image'  # an SVG without solid paint: a gradient placeholder image
    return k


def cost(f, r):
    fb, rb = f['b'], r['b']
    dx = abs(fb[0] - rb[0])
    if f['k'] == 'text' and fb[2] > rb[2]:
        dx = min(dx, abs(fb[0] + fb[2] / 2 - rb[0] - rb[2] / 2))
    c = dx + abs(fb[1] - rb[1]) + 0.5 * ((0 if f['k'] == 'text' else abs(fb[2] - rb[2])) + abs(fb[3] - rb[3]))
    if f['k'] == 'text' and norm_text(f.get('s'), f.get('case')) == norm_text(r.get('s'), r.get('case')):
        c -= 60
    return c


def left_neighbour(n, nodes):
    """The nearest element on the same row to the left of n, within 80 px: x is measured from it, so sample text of
    another width (\"000\" vs \"42\") does not shift everything after it."""
    b = n['b']
    best = None
    for m in nodes:
        c = m['b']
        if m is n or c[0] + c[2] > b[0] + 0.5 or b[0] - (c[0] + c[2]) > 80:
            continue
        if min(b[1] + b[3], c[1] + c[3]) - max(b[1], c[1]) < 0.5 * min(b[3], c[3]):
            continue
        if best is None or c[0] + c[2] > best['b'][0] + best['b'][2]:
            best = m
    return best


def diff_pair(f, r, tol, partner=None, fnodes=()):
    out = []
    fb, rb = f['b'], r['b']
    fl = left_neighbour(f, fnodes) if partner else None
    wide = lambda m: m['k'] == 'text' and m['b'][2] - partner[id(m)]['b'][2] > 4
    if fl is not None and id(fl) in partner and not fl.get('glyph') and not wide(fl):
        rl = partner[id(fl)]
        fg, rg = fb[0] - (fl['b'][0] + fl['b'][2]), rb[0] - (rl['b'][0] + rl['b'][2])
        if abs(rg - fg) > tol:
            out.append(f'gap after {label(fl)} {fg:g} -> {rg:g} ({rg - fg:+.1f})')
        fb = [rb[0]] + list(fb[1:])  # x judged by the gap above
        if f['k'] == 'text':
            fb[2] = rb[2] if fb[2] - rb[2] > 4 else fb[2]
    same_text = f['k'] == 'text' and norm_text(f.get('s'), f.get('case')) == norm_text(r.get('s'), r.get('case'))
    names = ['x', 'y', 'w', 'h']
    if f['k'] == 'icon' and f.get('glyph'):
        # Figma gave the glyph's own bounds, RN the icon box: compare centres.
        for i, name in ((0, 'centre x'), (1, 'centre y')):
            d = (rb[i] + rb[i + 2] / 2) - (fb[i] + fb[i + 2] / 2)
            if abs(d) > tol:
                out.append(f'{name} {fb[i] + fb[i + 2] / 2:g} -> {rb[i] + rb[i + 2] / 2:g} ({d:+.1f})')
        names = []
    if f['k'] == 'text' and (f.get('fixed') or fb[2] - rb[2] > 4):
        # A fixed-width Figma box is wider than the glyphs: x is the aligned edge (unknown alignment: the closest).
        edges = {'left': (fb[0], rb[0]), 'center': (fb[0] + fb[2] / 2, rb[0] + rb[2] / 2), 'right': (fb[0] + fb[2], rb[0] + rb[2])}
        al = {'LEFT': 'left', 'CENTER': 'center', 'RIGHT': 'right'}.get(f.get('al'))
        if not al and not f.get('fixed'):
            al = min(edges, key=lambda k: abs(edges[k][1] - edges[k][0]))
        fx, rx = edges[al or 'left']
        if abs(rx - fx) > tol:
            out.append(f'{al or "left"} x {fx:g} -> {rx:g} ({rx - fx:+.1f})')
        names = ['y', 'h']
    for i, name in enumerate(['x', 'y', 'w', 'h']):
        if name not in names:
            continue
        if f['k'] == 'text' and name == 'w' and (not same_text or f.get('fixed')):
            continue
        d = rb[i] - fb[i]
        # A text box's height is the font's line box: web and Figma round it differently by a pixel or two.
        if abs(d) > (tol + 1.5 if f['k'] == 'text' and name == 'h' else tol):
            out.append(f'{name} {fb[i]:g} -> {rb[i]:g} ({d:+.1f})')
    if f['k'] == 'text':
        if f.get('fs') not in (None, 'mixed') and abs(f['fs'] - r['fs']) >= 0.5:
            out.append(f"font-size {f['fs']} -> {r['fs']}")
        if f.get('fw') not in (None, 'mixed') and weight(f) != weight(r):
            out.append(f"weight {weight(f)} -> {weight(r)}")
        if isinstance(f.get('lh'), (int, float)) and isinstance(r.get('lh'), (int, float)) and abs(f['lh'] - r['lh']) >= 1:
            out.append(f"line-height {f['lh']} -> {r['lh']}")
        if not colours_equal(f.get('c'), r.get('c')):
            out.append(f"colour {f.get('c')} -> {r.get('c')}")
        fdec = (f.get('dec') or '').lower()
        rdec = (r.get('dec') or '').lower()
        if fdec != rdec:
            out.append(f"decoration {fdec or 'none'} -> {rdec or 'none'}")
        if bool(f.get('case')) != bool(r.get('case')):
            out.append(f"case {f.get('case') or 'none'} -> {r.get('case') or 'none'}")
    elif f['k'] == 'icon':
        if all(rgb(c) for c in f.get('c') or []) and not colours_equal(f.get('c'), r.get('c')):
            out.append(f"colour {f.get('c')} -> {r.get('c')}")
    else:
        if 'IMAGE' not in (f.get('f') or []) and r['k'] != 'image' and not colours_equal(f.get('f'), r.get('f')):
            out.append(f"fill {f.get('f')} -> {r.get('f')}")
        fsw, rsw = f.get('sw', 0), r.get('sw', 0)
        if isinstance(fsw, (int, float)) and 0 < fsw < 2 and rsw == 2:
            rsw = fsw  # Chrome rounds a border under 1 css px up to 1 (2 frame px): check sub-pixel strokes in the code
        if json.dumps(fsw) != json.dumps(rsw) and (not isinstance(fsw, (int, float)) or not isinstance(rsw, (int, float)) or abs(fsw - rsw) >= 0.5):
            out.append(f'stroke width {fsw} -> {rsw}')
        if fsw and rsw and not colours_equal(f.get('st'), r.get('st')):
            out.append(f"stroke {f.get('st')} -> {r.get('st')}")
        fr, rr = f.get('r', 0), r.get('r', 0)
        if not fr and fb[2] < 40 and abs(fb[2] - fb[3]) < 1 and isinstance(rr, (int, float)) and rr >= min(rb[2], rb[3]) / 2 - 1:
            fr = rr  # an ELLIPSE in a spec from before figma_spec.js recorded its radius
        if json.dumps(fr) != json.dumps(rr) and (not isinstance(fr, (int, float)) or not isinstance(rr, (int, float)) or abs(fr - rr) >= 1):
            out.append(f'radius {fr} -> {rr}')
    if abs(f.get('op', 1) - r.get('op', 1)) >= 0.05:
        out.append(f"opacity {f.get('op', 1)} -> {r.get('op', 1)}")
    return out


def label(n):
    if n['k'] == 'text':
        return f"text \"{norm_text(n.get('s'))[:28]}\""
    return f"{n['k']} {n.get('n', '')}".strip()


def is_square(b):
    return abs(b[2] - b[3]) < 1


def normalise_figma(nodes):
    """Lines (a stroke on a zero-width box) become filled boxes, as RN draws them; the loose vectors of one glyph
    (Figma exports some icons as separate pieces) merge into one icon."""
    out, pieces = [], []
    for n in nodes:
        b = n['b']
        if n['k'] in ('box', 'image') and n.get('sw') and not n.get('f') and (b[2] < 0.5 or b[3] < 0.5):
            w = n['sw'] if isinstance(n['sw'], (int, float)) else max(n['sw'])
            n = {**n, 'k': 'box', 'f': n['st'], 'b': [b[0], b[1], max(b[2], w), max(b[3], w)]}
            n.pop('sw'); n.pop('st')
        if n['k'] == 'icon' and b[2] < 60 and b[3] < 60:
            pieces.append(n)
        else:
            out.append(n)
    # A non-square piece joins the icon it touches (a lens and its handle); two whole (square) icons never merge.
    squares = [p for p in pieces if is_square(p['b'])]
    loose = [p for p in pieces if not is_square(p['b'])]
    touch = lambda a, c: a[0] - 4 < c[0] + c[2] and c[0] - 4 < a[0] + a[2] and a[1] - 4 < c[1] + c[3] and c[1] - 4 < a[1] + a[3]
    groups = [dict(p) for p in squares]
    for p in loose:
        g = next((g for g in groups if touch(g['b'], p['b'])), None)
        if g is None:
            groups.append(dict(p, glyph=True))
            continue
        a, c = g['b'], p['b']
        x0, y0 = min(a[0], c[0]), min(a[1], c[1])
        x1, y1 = max(a[0] + a[2], c[0] + c[2]), max(a[1] + a[3], c[1] + c[3])
        g.update(b=[x0, y0, x1 - x0, y1 - y0], c=sorted(set(g.get('c', []) + p.get('c', []))), glyph=True)
    out += groups
    return out


def normalise_rn(nodes):
    """RN draws an image's border on a wrapper box: put the stroke and radius on the image, as Figma does."""
    near = lambda a, c, d=3: all(abs(a[i] - c[i]) <= d for i in range(2)) and abs(a[0] + a[2] - c[0] - c[2]) <= d and abs(a[1] + a[3] - c[1] - c[3]) <= d
    out = list(nodes)
    for box in [n for n in nodes if n['k'] == 'box' and n.get('sw') and not n.get('f')]:
        for img in [n for n in nodes if n['k'] in ('image', 'icon') and not n.get('c')]:
            if near(img['b'], box['b'], 4):
                img.update(k='image', b=box['b'], sw=box['sw'], st=box['st'], r=box.get('r', 0))
                if box in out:
                    out.remove(box)
                break
    return out


def sheet_index(nodes):
    """The bottom sheet: a full-width box with rounded top corners that does not start at the top. Nodes come in
    paint order, so what follows it is the sheet's content and what precedes it is the home behind."""
    for i, n in enumerate(nodes):
        b, r = n['b'], n.get('r')
        # Index > 2: the screen's own background layers come first and are never the sheet (expanded, it starts at 0).
        if i > 2 and n['k'] == 'box' and b[2] >= 700 and b[1] < 1400 and isinstance(r, list) and r[0] > 0 and r[3] == 0:
            return i
    return None


def compare(fspec, rspec, tol):
    area = fspec['w'] * fspec['h']
    big = lambda n: n['b'][2] * n['b'][3] > 0.85 * area  # backgrounds: compared by the page's overlay, not here
    # A sheet over the home: what the frame shows is the sheet; the dimmed home behind is the standard one.
    fi, ri = sheet_index(fspec['nodes']), sheet_index(rspec['nodes'])
    fnodes, rnodes = fspec['nodes'], rspec['nodes']
    # An expanded frame draws no home at all; the app still has it under the opaque sheet.
    if fi is not None:
        fnodes = fnodes[fi:]
    if ri is not None:
        rnodes = rnodes[ri:]
    fn = normalise_figma([n for n in fnodes if not big(n)])
    rn = normalise_rn([n for n in rnodes if not big(n)])
    for n in fn + rn:
        n['k'] = kind(n, area)
    pairs = []
    for i, f in enumerate(fn):
        for j, r in enumerate(rn):
            if GROUP[f['k']] == GROUP[r['k']]:
                c = cost(f, r)
                if c < 140:
                    pairs.append((c, i, j))
    pairs.sort()
    used_f, used_r, matched = set(), set(), []
    for c, i, j in pairs:
        if i in used_f or j in used_r:
            continue
        used_f.add(i); used_r.add(j); matched.append((fn[i], rn[j]))
    partner = {id(f): r for f, r in matched}
    rows = []
    for f, r in sorted(matched, key=lambda p: (p[0]['b'][1], p[0]['b'][0])):
        d = diff_pair(f, r, tol, partner, fn)
        if d:
            rows.append({'node': f.get('id'), 'what': label(f), 'at': f['b'], 'diff': d})
    missing = [{'node': f.get('id'), 'what': label(f), 'at': f['b']} for i, f in enumerate(fn) if i not in used_f]
    inside = lambda a, c: a[0] >= c[0] - 2 and a[1] >= c[1] - 2 and a[0] + a[2] <= c[0] + c[2] + 2 and a[1] + a[3] <= c[1] + c[3] + 2
    images = [f['b'] for f in fn if f['k'] == 'image']
    extra = [{'what': label(r), 'at': r['b']} for j, r in enumerate(rn)
             if j not in used_r and (r['k'] != 'box' or r.get('f') or r.get('sw'))
             and not (r['k'] == 'image' and any(inside(r['b'], c) for c in images))]
    return {'pairs': len(matched), 'diffs': rows, 'missing': missing, 'extra': extra,
            'absent': absent_texts(fn, rn), 'unexpected': absent_texts(rn, fn)}


def absent_texts(have, other):
    """Texts of `have` found nowhere on the other side (read in order, so "by" + "Name Creator" match "by Name Creator").
    Numbers are data; a cut or wrapped copy counts by its first 12 characters. Any such text means the capture shows
    another state than the frame."""
    up = lambda t: ALIASES.get(re.sub(r'\s+', ' ', t).strip().upper(), re.sub(r'\s+', ' ', t).strip()).upper()
    reading = ' '.join(up(n['s']) for n in sorted(other, key=lambda n: (round(n['b'][1] / 8), n['b'][0])) if n['k'] == 'text')
    out = []
    for n in have:
        t = up(n.get('s', '')) if n['k'] == 'text' else ''
        if t and not any(c.isdigit() for c in t) and t[:12] not in reading and t not in out:
            out.append(t)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--figma', required=True)
    ap.add_argument('--rn', required=True)
    ap.add_argument('--ids')
    ap.add_argument('--json')
    ap.add_argument('--tol', type=float, default=2)
    ap.add_argument('--aliases')
    a = ap.parse_args()
    if a.aliases:
        ALIASES.update({k.upper(): v for k, v in json.load(open(a.aliases)).items()})
    figma = json.load(open(a.figma))
    want = set(a.ids.split(',')) if a.ids else None
    report = {}
    for f in sorted(os.listdir(a.rn)):
        if not f.endswith('.json'):
            continue
        sid = f[:-5]
        if want and sid not in want:
            continue
        node = sid.rsplit('__', 1)[-1].replace('-', ':', 1)
        if not figma.get(node):
            print(f'## {sid}: no Figma spec for {node}', file=sys.stderr)
            continue
        res = compare(figma[node], json.load(open(os.path.join(a.rn, f))), a.tol)
        report[sid] = res
        print(f"## {sid}  ({res['pairs']} pairs, {len(res['diffs'])} with differences, "
              f"{len(res['missing'])} missing, {len(res['extra'])} extra)")
        for r in res['diffs']:
            print(f"  {r['what']} @{r['at'][0]:g},{r['at'][1]:g}: " + '; '.join(r['diff']))
        for m in res['missing']:
            print(f"  MISSING {m['what']} @{m['at'][0]:g},{m['at'][1]:g} {m['at'][2]:g}x{m['at'][3]:g}")
        for x in res['extra']:
            print(f"  EXTRA {x['what']} @{x['at'][0]:g},{x['at'][1]:g} {x['at'][2]:g}x{x['at'][3]:g}")
    if a.json:
        json.dump(report, open(a.json, 'w'), indent=1)


if __name__ == '__main__':
    sys.exit(main())
