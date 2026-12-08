#!/usr/bin/env python3
"""Build the Figma-vs-RN comparison page (§8.5) that every Figma → RN change publishes as a DCL artifact.

  python3 compare_page.py --figma DIR --rn DIR --out DIR [--report report.json] [--diff spec_diff.json]
  npx -y @dcl-regenesislabs/artifacts push DIR --name "<Area> contra Figma"      # first time
  npx -y @dcl-regenesislabs/artifacts push DIR --id <url>                        # later rounds

--figma holds `<node>.png` (node id with '-', from get_screenshot, maxDimension = frame height), --rn holds the
`ci_capture.sh` captures `<gallery id>.png`; a gallery id ends in `__<node>`, which pairs it with its frame. A frame
taller than the capture is cropped to its top. Every pair becomes `img/<gallery id>.jpg`: Figma | RN | grey overlay
with red where they differ by more than 40/255. Needs Pillow. With --diff (the `spec_diff.py --json` output) every
screen becomes a fold with its differences in words and its comparison image (and the state note when the gallery
shows another state); only screens without a diff stay as cards at the end.

report.json (all keys optional; text takes `code` in backticks):
  {"title": "...", "lede": "...", "meta": ["Rama x @ sha", "Renderer ..."],
   "fixes": [{"sev": "bug|visible|small|gallery|designer", "what": "...", "figma": "...", "app": "...", "where": "file:line"}],
   "sections": [{"title": "...", "items": ["..."]}],
   "screens": {"<gallery id>": {"group": "...", "name": "<Figma frame name>", "state": "same|other|os|na", "note": "..."}},
   "skip": ["<gallery id or node id out of scope>"]}
Folds are numbered in the order the screens are listed (sorted by id; give `group` to keep views together).
"""
import argparse, html, json, os, re, sys

PROP = {'x': 'posición horizontal', 'y': 'posición vertical', 'w': 'ancho', 'h': 'alto', 'centre x': 'centro horizontal',
        'centre y': 'centro vertical', 'left x': 'borde izquierdo', 'center x': 'centro horizontal', 'right x': 'borde derecho',
        'font-size': 'tamaño de letra', 'weight': 'peso', 'line-height': 'alto de línea', 'colour': 'color',
        'decoration': 'subrayado', 'case': 'mayúsculas', 'fill': 'relleno', 'stroke width': 'grosor del borde',
        'stroke': 'color del borde', 'radius': 'radio', 'opacity': 'opacidad'}
KIND = {'text': 'Texto', 'icon': 'Ícono', 'image': 'Imagen', 'box': 'Caja'}


def what(w):
    k = w.split(' ')[0]
    return f"{KIND.get(k, k)} {html.escape(w[len(k):].strip())}".strip()


def in_words(x):
    m = re.match(r'gap after (.+?) ([-\d.]+) -> ([-\d.]+) \(([-+\d.]+)\)$', x)
    if m:
        return f'separación con {what(m.group(1))}: Figma {m.group(2)}, app {m.group(3)} ({m.group(4)} px)'
    m = re.match(r'(.+?) (\[.*\]|None|[-\w#.@%]+) -> (\[.*\]|None|[-\w#.@%]+)(?: \(([-+\d.]+)\))?$', x)
    if m:
        unit = f' ({m.group(4)} px)' if m.group(4) else ''
        return (f'{PROP.get(m.group(1), m.group(1))}: Figma <code>{html.escape(m.group(2))}</code>, '
                f'app <code>{html.escape(m.group(3))}</code>{unit}')
    return html.escape(x)


def same_drawing(a, b):
    """Two images that differ in under 1 % of their pixels: a frame the board repeats, or the same capture."""
    A, B = Image.open(a).convert('L'), Image.open(b).convert('L')
    if A.size != B.size:
        return False
    hist = ImageChops.difference(A, B).point(lambda v: 255 if v > 40 else 0).histogram()
    return hist[255] / (A.width * A.height) < 0.01


def fold(index, sid, res, st, note, name='', group='', also=()):
    """One screen: ordinal, the frame's Figma name, its tags (group and gallery state) and the differences in words."""
    at = lambda b: f"{b[0]:g},{b[1]:g}"
    lines = [f"<li><b>{what(r['what'])}</b> en {at(r['at'])}: " + '; '.join(in_words(x) for x in r['diff']) + '</li>'
             for r in res['diffs']]
    lines += [f"<li>Falta en la app: <b>{what(m['what'])}</b> en {at(m['at'])} ({m['at'][2]:g}×{m['at'][3]:g})</li>"
              for m in res['missing']]
    lines += [f"<li>Sobra en la app: <b>{what(m['what'])}</b> en {at(m['at'])} ({m['at'][2]:g}×{m['at'][3]:g})</li>"
              for m in res['extra']]
    note = f'<p class="note">{text(note)}</p>' if st != 'same' and note else ''
    if also:
        note += f'<p class="note">El Figma repite este frame en el flujo: también {", ".join(also)}.</p>'
    tag = f'<span class="chip tag">{html.escape(group)}</span> ' if group else ''
    return (f'<details class="scr-fold" data-g="{html.escape(group)}" data-s="{st}"><summary><b>{index}.</b> '
            f'<b>{html.escape(name or sid)}</b> <code>{html.escape(sid)}</code> · {len(lines)} diferencias '
            f'{tag}<span class="chip {st}">galería en {STATE.get(st, st)}</span></summary>{note}'
            f'<a href="img/{sid}.jpg" target="_blank" rel="noopener"><img class="cmp" src="img/{sid}.jpg" '
            f'alt="Figma, app y superposición de {html.escape(sid)}" loading="lazy"></a><ul>{"".join(lines)}</ul></details>')


def fold_filters(folds_meta):
    """Buttons over the folds: one row of groups, one of gallery states; a fold shows when it matches both."""
    groups = list(dict.fromkeys(g for g, _ in folds_meta if g))
    states = list(dict.fromkeys(s for _, s in folds_meta))
    row = lambda kind, vals, label: (f'<div class="filters" data-kind="{kind}" role="group" aria-label="{label}">'
                                     f'<button type="button" data-v="all" aria-pressed="true">Todas</button>'
                                     + ''.join(f'<button type="button" data-v="{html.escape(v)}" aria-pressed="false">'
                                               f'{html.escape(STATE.get(v, v) if kind == "s" else v)}</button>' for v in vals)
                                     + '</div>')
    total = len(folds_meta)
    count = (f'<span class="fold-count" aria-live="polite">{total} de {total} pantallas</span>')
    return row('g', groups, 'Filtrar por vista') + row('s', states, 'Filtrar por estado de la galería')[:-6] + count + '</div>'


FOLD_JS = """(()=>{const pick={g:'all',s:'all'};
document.querySelectorAll('.filters[data-kind] button').forEach(b=>b.addEventListener('click',()=>{
const k=b.parentElement.dataset.kind;pick[k]=b.dataset.v;
b.parentElement.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
const all=document.querySelectorAll('details.scr-fold');let n=0;
all.forEach(d=>{d.hidden=!((pick.g==='all'||d.dataset.g===pick.g)&&(pick.s==='all'||d.dataset.s===pick.s));n+=!d.hidden});
const c=document.querySelector('.fold-count');if(c)c.textContent=n+' de '+all.length+' pantallas'}))})();"""


from PIL import Image, ImageChops

SEV = {'bug': 'bug', 'visible': 'visible', 'small': 'menor', 'gallery': 'galería', 'designer': 'diseño'}
STATE = {'same': 'mismo estado', 'other': 'otro estado', 'os': 'capa del sistema', 'na': 'no comparable'}


def text(s):
    return re.sub(r'`([^`]+)`', r'<code>\1</code>', html.escape(str(s or '')))


def composite(fp, rp, dst):
    F, R = Image.open(fp).convert('RGB'), Image.open(rp).convert('RGB')
    if F.width != R.width:
        F = F.resize((R.width, round(F.height * R.width / F.width)), Image.LANCZOS)
    F = F.crop((0, 0, R.width, R.height)) if F.height >= R.height else F.resize(R.size, Image.LANCZOS)
    mask = ImageChops.difference(F, R).convert('L').point(lambda v: 255 if v > 40 else 0)
    over = Image.blend(F.convert('L').convert('RGB'), R.convert('L').convert('RGB'), 0.5)
    over.paste(Image.new('RGB', R.size, (255, 40, 60)), (0, 0), mask)
    W = R.width
    s = Image.new('RGB', (W * 3 + 20, R.height), (40, 40, 44))
    for i, im in enumerate((F, R, over)):
        s.paste(im, (i * (W + 10), 0))
    s.resize((s.width // 2, s.height // 2), Image.LANCZOS).save(dst, quality=80)
    return round(mask.histogram()[255] / (W * R.height), 3)


CSS = """
:root{--bg:#f7f5fa;--surface:#fff;--fg:#1d1426;--muted:#6a5f78;--line:#e3dcea;--accent:#c8143e;
--bug:#c8143e;--bug-bg:#fde7ec;--visible:#9a5a00;--visible-bg:#fff1da;--small:#3e6a4c;--small-bg:#e5f3e8;
--gallery:#2d5aa6;--gallery-bg:#e4ecfa;--designer:#6b3fa0;--designer-bg:#efe6fa;
--body:"Public Sans",system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"JetBrains Mono",ui-monospace,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#15101b;--surface:#1f1828;--fg:#eee8f4;--muted:#a99bb8;--line:#352b42;
--accent:#ff4d72;--bug:#ff6f8c;--bug-bg:#3a1621;--visible:#f3b55a;--visible-bg:#33250f;--small:#8fd3a2;--small-bg:#18301f;
--gallery:#8db3ff;--gallery-bg:#18253d;--designer:#cfa6ff;--designer-bg:#2a1d3d;color-scheme:dark}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 var(--body)}img{max-width:100%}[hidden]{display:none!important}
.wrap{max-width:1180px;margin:0 auto;padding:32px max(16px,env(safe-area-inset-right)) 64px max(16px,env(safe-area-inset-left))}
h1{font-size:30px;line-height:1.15;margin:0 0 8px;text-wrap:balance}h2{font-size:21px;margin:44px 0 8px}
p,li{max-width:80ch}.lede{color:var(--muted)}code{font-family:var(--mono);font-size:12.5px}
.meta{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:13px;color:var(--muted)}
.chip{display:inline-block;font-size:11.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;padding:2px 8px;border-radius:999px;white-space:nowrap}
.bug{color:var(--bug);background:var(--bug-bg)}.visible{color:var(--visible);background:var(--visible-bg)}
.small,.same{color:var(--small);background:var(--small-bg)}.gallery,.other{color:var(--gallery);background:var(--gallery-bg)}
.designer,.os,.na{color:var(--designer);background:var(--designer-bg)}
.tbl{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:11.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);background:var(--bg)}
td.f{font-family:var(--mono);font-size:12px;color:var(--muted)}
.panels{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;max-width:560px;font-size:12.5px;color:var(--muted);text-align:center;margin:16px 0}
.panels span{border-top:3px solid var(--line);padding-top:4px}.panels span:last-child{border-color:var(--accent)}
.filters{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.filters button{font:inherit;font-size:12.5px;border:1px solid var(--line);
background:var(--surface);color:var(--fg);border-radius:999px;padding:4px 12px;cursor:pointer}
.filters button[aria-pressed=true]{background:var(--fg);color:var(--bg)}
.screens{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:14px}
.scr{background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden;min-width:0}
.scr img{display:block;width:100%;background:#2a2a2e}.cap{padding:10px 12px 12px;display:grid;gap:6px}
.top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.id{font-family:var(--mono);font-size:12px;font-weight:600;overflow-wrap:anywhere}
.note{font-size:13px;color:var(--muted)}
details{border:1px solid var(--line);border-radius:8px;margin:6px 0;padding:6px 12px;background:var(--surface)}
details summary{cursor:pointer;font-size:14px}details ul{font-size:13px;margin:8px 0}
img.cmp{display:block;width:100%;margin:8px 0;border-radius:6px;background:#2a2a2e}
.fold-count{margin-left:auto;align-self:center;font-size:13px;font-weight:600;color:var(--muted);white-space:nowrap}
"""

JS = """document.querySelectorAll('.filters:not([data-kind]) button').forEach(b=>b.addEventListener('click',()=>{
document.querySelectorAll('.filters:not([data-kind]) button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
document.querySelectorAll('.scr').forEach(s=>{s.hidden=b.dataset.g!=='all'&&s.dataset.g!==b.dataset.g})}))"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--figma', required=True); ap.add_argument('--rn', required=True)
    ap.add_argument('--out', required=True); ap.add_argument('--report'); ap.add_argument('--diff')
    a = ap.parse_args()
    rep = json.load(open(a.report)) if a.report else {}
    notes = rep.get('screens', {})
    skip = set(rep.get('skip', []))  # gallery ids or node ids out of scope: left off the page
    os.makedirs(os.path.join(a.out, 'img'), exist_ok=True)
    diffs = json.load(open(a.diff)) if a.diff else {}
    cards, groups, missing, folds, seen = [], [], [], [], []
    for f in sorted(os.listdir(a.rn)):
        if not f.endswith('.png'):
            continue
        sid = f[:-4]
        if sid in skip or sid.rsplit('__', 1)[-1].replace('-', ':', 1) in skip:
            continue
        fp = os.path.join(a.figma, sid.rsplit('__', 1)[-1] + '.png')
        if not os.path.exists(fp):
            missing.append(sid); continue
        diff = composite(fp, os.path.join(a.rn, f), os.path.join(a.out, 'img', sid + '.jpg'))
        n = notes.get(sid, {})
        if sid in diffs:
            res = diffs[sid]
            # A frame the board repeats to show the flow (same name, same drawing, same differences) is one screen.
            rp = os.path.join(a.rn, f)
            twin = next((t for t in seen if t['name'] == n.get('name') and same_drawing(t['figma'], fp)
                         and same_drawing(t['rn'], rp)), None) if n.get('name') else None
            if twin:
                twin['also'].append(sid.rsplit('__', 1)[-1].replace('-', ':', 1))
                continue
            seen.append({'name': n.get('name'), 'figma': fp, 'rn': rp, 'also': []})
            also = seen[-1]['also']
            # The gallery state comes from the diff unless report.json says otherwise: a text of the frame absent
            # from the capture (or the reverse) means the entry renders another state.
            absent, unexpected = res.get('absent', []), res.get('unexpected', [])
            auto = '. '.join(x for x in (
                'Falta en la app: ' + ', '.join(f'"{t[:40]}"' for t in absent) if absent else '',
                'Sobra en la app: ' + ', '.join(f'"{t[:40]}"' for t in unexpected) if unexpected else '') if x)
            st = n.get('state') or ('other' if auto else 'same')
            note = n.get('note') or auto
            folds.append((n.get('group', ''), st,
                          lambda i, sid=sid, n=n, st=st, note=note, res=res, also=also: fold(
                              i, sid, res, st, note, n.get('name', ''), n.get('group', ''), also)))
            continue
        g = n.get('group', 'pantallas')
        groups += [g] if g not in groups else []
        st = n.get('state', 'same')
        node = sid.rsplit('__', 1)[-1].replace('-', ':', 1)
        cards.append(f'<article class="scr" data-g="{html.escape(g)}"><a href="img/{sid}.jpg" target="_blank" rel="noopener">'
                     f'<img src="img/{sid}.jpg" alt="Figma, RN y diferencias de {sid}" loading="lazy"></a><div class="cap">'
                     f'<div class="top"><span class="id">{html.escape(sid)}</span><span class="chip {st}">{STATE.get(st, st)}</span></div>'
                     f'<div class="note">Frame <code>{node}</code> · {diff:.0%} de píxeles distintos. {text(n.get("note"))}</div></div></article>')
    # Views stay together, in the order report.json lists its groups.
    order = list(dict.fromkeys(v.get('group', '') for v in notes.values()))
    folds.sort(key=lambda f: order.index(f[0]) if f[0] in order else len(order))
    fixes = ''.join(f'<tr><td><span class="chip {x.get("sev", "small")}">{SEV.get(x.get("sev"), x.get("sev"))}</span></td>'
                    f'<td>{text(x.get("what"))}</td><td>{text(x.get("figma"))}</td><td>{text(x.get("app"))}</td>'
                    f'<td class="f">{text(x.get("where"))}</td></tr>' for x in rep.get('fixes', []))
    secs = ''.join(f'<h2>{text(s["title"])}</h2><ul>' + ''.join(f'<li>{text(i)}</li>' for i in s.get('items', [])) + '</ul>'
                   for s in rep.get('sections', []))
    if missing:
        secs += '<h2>Sin frame en el Figma</h2><ul>' + ''.join(f'<li><code>{html.escape(m)}</code></li>' for m in missing) + '</ul>'
    title = rep.get('title', 'RN contra Figma')
    filters = ''.join(f'<button type="button" data-g="{html.escape(g)}" aria-pressed="false">{html.escape(g)}</button>' for g in groups)
    page = f"""<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;600;700&family=JetBrains+Mono:wght@400;600&display=swap">
<style>{CSS}</style></head><body><div class="wrap">
<h1>{html.escape(title)}</h1><p class="lede">{text(rep.get('lede'))}</p>
<div class="meta">{''.join(f'<span>{text(m)}</span>' for m in rep.get('meta', []))}</div>
<div class="panels" aria-hidden="true"><span>Figma</span><span>App</span><span>Superposición: rojo = difiere</span></div>
{f'<h2>Qué falta para igualar el Figma</h2><div class="tbl"><table><thead><tr><th></th><th>Qué</th><th>Figma</th><th>App</th><th>Dónde</th></tr></thead><tbody>{fixes}</tbody></table></div>' if fixes else ''}
{secs}
{f'<h2>Diferencias por pantalla ({len(folds)})</h2>' + fold_filters([(g, st) for g, st, _ in folds])
   + ''.join(make(i + 1) for i, (_, _, make) in enumerate(folds)) if folds else ''}
{f'<h2>Pantallas ({len(cards)})</h2>' if cards else ''}
{f'<div class="filters" role="group" aria-label="Filtrar"><button type="button" data-g="all" aria-pressed="true">Todas</button>{filters if len(groups) > 1 else ""}</div>' if cards else ''}
<div class="screens">{''.join(cards)}</div></div><script>{JS};
{FOLD_JS}</script></body></html>"""
    open(os.path.join(a.out, 'index.html'), 'w').write(page)
    print(f'{a.out}/index.html: {len(cards)} screens, {len(missing)} without a frame', file=sys.stderr)


if __name__ == '__main__':
    sys.exit(main())
