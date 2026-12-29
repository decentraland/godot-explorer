#!/usr/bin/env python3
"""Build the Figma-vs-RN comparison page (§8.5): the document every UI task publishes as a DCL artifact.

  python3 compare_page.py --figma DIR --rn DIR --out DIR [--report report.json] [--diff spec_diff.json]
  npx -y @dcl-regenesislabs/artifacts push DIR --name "<Area> vs Figma"     # first time
  npx -y @dcl-regenesislabs/artifacts push DIR --id <url>                   # later rounds

--figma holds `<node>.png` (node id with '-', from get_screenshot, maxDimension = frame height), --rn holds the
`ci_capture.sh` captures `<gallery id>.png`; a gallery id ends in `__<node>`, which pairs it with its frame. A frame
taller than the capture is cropped to its top. Every pair becomes `img/<gallery id>.jpg`: Figma | RN | grey overlay
with red where they differ by more than 40/255. Needs Pillow.

The page has a language switch (es/en) and three tabs: Comparisons (one numbered fold per screen with its image and
its differences in words, filters by view and gallery state, a live count), How to use (how to read it, what was done,
what the comparison cannot see) and Notes for design. With --diff (`spec_diff.py --json`) a screen's gallery state
comes from its absent/unexpected texts unless report.json sets it; screens without a diff stay as cards.

report.json (all keys optional). Any text is a string or {"es": "...", "en": "..."}; `code` in backticks:
  {"title": ..., "lede": ..., "meta": [...],
   "sections": [{"tab": "how|design", "title": ..., "items": [...]}],
   "fixes": [{"sev": "bug|visible|small|gallery|designer", "what": ..., "figma": ..., "app": ..., "where": "file:line"}],
   "groups": {"<group>": {"es": ..., "en": ...}},
   "screens": {"<gallery id>": {"group": "<group>", "name": "<Figma frame name>", "state": "same|other|os|na", "note": ...}},
   "triage": [{"kind": "sample|accepted", "why": ..., "match": {"list": "diffs|missing|extra", "what": "<regex>",
               "diff": "<regex>", "screen": "<regex on the gallery id>", "region": [x0, y0, x1, y1]}}],
   "skip": ["<gallery id or node id out of scope>"]}
`triage` classifies the diff lines (every key of `match` must hold; `region` is in frame px and tests the line's
centre; the first matching rule wins). Lines of kind `sample` (sample data, the HUD or world the frame carries, a
node drawn as one SVG, a clipped box: not design differences) are hidden until the "show sample-data differences"
box at the top of the page is ticked; `accepted` lines stay visible with their `why`. Untriaged lines show as is,
and the summary printed at the end counts them. A rule outside this schema is named on stderr and skipped.
Folds keep views together in the order report.json lists its groups. A frame the board repeats (same name, same
Figma image and capture) is one fold that lists the other node ids.
"""
import argparse, html, json, os, re, sys

from PIL import Image, ImageChops

UI = {
    'tab_compare': ('Comparaciones', 'Comparisons'), 'tab_how': ('Cómo se usa', 'How to use'),
    'tab_design': ('Notas para diseño', 'Notes for design'),
    'panels': ('Figma | App | Superposición: rojo = difiere', 'Figma | App | Overlay: red = differs'),
    'all': ('Todas', 'All'), 'by_view': ('Filtrar por vista', 'Filter by view'),
    'by_state': ('Filtrar por estado de la galería', 'Filter by gallery state'),
    'diffs': ('diferencias', 'differences'),
    'sample': ('de ejemplo', 'sample data'),
    'show_sample': ('Mostrar las diferencias por datos de ejemplo y ruido de la comparación (el HUD o el mundo del frame, '
                    'un nodo dibujado como un SVG, una caja recortada)',
                    'Show the differences caused by sample data and comparison noise (the HUD or world the frame '
                    'carries, a node drawn as one SVG, a clipped box)'), 'at': ('en', 'at'),
    'missing_app': ('Falta en la app', 'Missing in the app'), 'extra_app': ('Sobra en la app', 'Extra in the app'),
    'gap_after': ('separación con', 'gap after'), 'repeated': ('El Figma repite este frame en el flujo: también',
                                                               'The board repeats this frame along the flow: also'),
    'gallery_in': ('galería en', 'gallery in'), 'screens': ('Pantallas', 'Screens'),
    'per_screen': ('Diferencias por pantalla', 'Differences per screen'),
    'no_frame': ('Sin frame en el Figma', 'No frame in Figma'), 'fixes': ('Qué falta para igualar el Figma',
                                                                         'What is left to match Figma'),
    'what': ('Qué', 'What'), 'where': ('Dónde', 'Where'), 'px_diff': ('de píxeles distintos', 'of pixels differ'),
}
STATE = {'same': ('mismo estado', 'same state'), 'other': ('otro estado', 'another state'),
         'os': ('capa del sistema', 'system layer'), 'na': ('no comparable', 'not comparable'),
         'device': ('teléfono, app completa', 'phone, full app')}
SEV = {'bug': ('bug', 'bug'), 'visible': ('visible', 'visible'), 'small': ('menor', 'minor'),
       'gallery': ('galería', 'gallery'), 'designer': ('diseño', 'design')}
PROP = {'x': ('posición horizontal', 'x position'), 'y': ('posición vertical', 'y position'), 'w': ('ancho', 'width'),
        'h': ('alto', 'height'), 'centre x': ('centro horizontal', 'x centre'), 'centre y': ('centro vertical', 'y centre'),
        'left x': ('borde izquierdo', 'left edge'), 'center x': ('centro horizontal', 'x centre'),
        'right x': ('borde derecho', 'right edge'), 'font-size': ('tamaño de letra', 'font size'),
        'weight': ('peso', 'weight'), 'line-height': ('alto de línea', 'line height'), 'colour': ('color', 'colour'),
        'decoration': ('subrayado', 'decoration'), 'case': ('mayúsculas', 'case'), 'fill': ('relleno', 'fill'),
        'stroke width': ('grosor del borde', 'stroke width'), 'stroke': ('color del borde', 'stroke colour'),
        'radius': ('radio', 'radius'), 'opacity': ('opacidad', 'opacity')}
KIND = {'text': ('Texto', 'Text'), 'icon': ('Ícono', 'Icon'), 'image': ('Imagen', 'Image'), 'box': ('Caja', 'Box')}


def text(s):
    return re.sub(r'`([^`]+)`', r'<code>\1</code>', html.escape(str(s or '')))


def both(es, en=None):
    """Markup in both languages; the page shows one (body[data-lang])."""
    en = es if en is None else en
    return es if es == en else f'<span class="l-es">{es}</span><span class="l-en">{en}</span>'


def tr(v):
    """A report.json text: a string or {"es", "en"}."""
    if isinstance(v, dict):
        return both(text(v.get('es', v.get('en'))), text(v.get('en', v.get('es'))))
    return text(v)


def ui(key):
    return both(*UI[key])


def what(w, lang):
    k = w.split(' ')[0]
    return f"{KIND.get(k, (k, k))[lang]} {html.escape(w[len(k):].strip())}".strip()


def in_words(x, lang):
    m = re.match(r'gap after (.+?) ([-\d.]+) -> ([-\d.]+) \(([-+\d.]+)\)$', x)
    if m:
        return f'{UI["gap_after"][lang]} {what(m.group(1), lang)}: Figma {m.group(2)}, app {m.group(3)} ({m.group(4)} px)'
    m = re.match(r'(.+?) (\[.*\]|None|[-\w#.@%]+) -> (\[.*\]|None|[-\w#.@%]+)(?: \(([-+\d.]+)\))?$', x)
    if m:
        unit = f' ({m.group(4)} px)' if m.group(4) else ''
        return (f'{PROP.get(m.group(1), (m.group(1),) * 2)[lang]}: Figma <code>{html.escape(m.group(2))}</code>, '
                f'app <code>{html.escape(m.group(3))}</code>{unit}')
    return html.escape(x)


def same_drawing(a, b):
    """Two images that differ in under 1 % of their pixels: a frame the board repeats, or the same capture."""
    A, B = Image.open(a).convert('L'), Image.open(b).convert('L')
    if A.size != B.size:
        return False
    hist = ImageChops.difference(A, B).point(lambda v: 255 if v > 40 else 0).histogram()
    return hist[255] / (A.width * A.height) < 0.01


def classify(rules, kind, r, sid=''):
    """The first triage rule that matches this diff line: (kind, why), or ('', None) when untriaged."""
    cx, cy = r['at'][0] + r['at'][2] / 2, r['at'][1] + r['at'][3] / 2
    for rule in rules:
        m = rule.get('match', {})
        if m.get('list') not in (None, kind) or not re.search(m.get('screen', ''), sid) \
                or not re.search(m.get('what', ''), r['what']) \
                or not re.search(m.get('diff', ''), '; '.join(r.get('diff', []))):
            continue
        x0, y0, x1, y1 = m.get('region', (-1e9, -1e9, 1e9, 1e9))
        if x0 <= cx <= x1 and y0 <= cy <= y1:
            return rule.get('kind', ''), rule.get('why')
    return '', None


def diff_lines(res, lang, rules=(), sid=''):
    """Every diff line as HTML, sample-data ones marked `is-sample`; also how many are sample data."""
    at = lambda b: f"{b[0]:g},{b[1]:g}"
    u = lambda k: UI[k][lang]
    out = []

    def add(kind, r, body):
        k, why = classify(rules, kind, r, sid)
        extra = f' <em class="why">· {tr(why)}</em>' if why and k else ''
        out.append((k == 'sample', f'<li{" class=is-sample" if k == "sample" else ""}>{body}{extra}</li>'))

    for r in res['diffs']:
        add('diffs', r, f"<b>{what(r['what'], lang)}</b> {u('at')} {at(r['at'])}: "
            + '; '.join(in_words(x, lang) for x in r['diff']))
    for m in res['missing']:
        add('missing', m, f"{u('missing_app')}: <b>{what(m['what'], lang)}</b> {u('at')} {at(m['at'])} "
            f"({m['at'][2]:g}×{m['at'][3]:g})")
    for m in res['extra']:
        add('extra', m, f"{u('extra_app')}: <b>{what(m['what'], lang)}</b> {u('at')} {at(m['at'])} "
            f"({m['at'][2]:g}×{m['at'][3]:g})")
    return [t for _, t in out], sum(1 for hid, _ in out if hid)


def fold(index, sid, res, st, note, name='', group='', group_label='', also=(), rules=()):
    """One screen: ordinal, the frame's Figma name, its tags (view and gallery state) and the differences in words."""
    (es, hid), (en, _) = diff_lines(res, 0, rules, sid), diff_lines(res, 1, rules, sid)
    shown = len(es) - hid
    hid_html = f' <span class="hid">+{hid} {ui("sample")}</span>' if hid else ''
    body = f'<ul class="l-es">{"".join(es)}</ul><ul class="l-en">{"".join(en)}</ul>'
    notes = f'<p class="note">{note}</p>' if st != 'same' and note else ''
    if also:
        notes += f'<p class="note">{ui("repeated")} {", ".join(also)}.</p>'
    tag = f'<span class="chip tag">{group_label}</span> ' if group else ''
    return (f'<details class="scr-fold" data-g="{html.escape(group)}" data-s="{st}"><summary><b>{index}.</b> '
            f'<b>{tr(name) if name else html.escape(sid)}</b> <code>{html.escape(sid)}</code> · <span class="n-vis">{shown}</span> {ui("diffs")}'
            f'{hid_html} '
            f'{tag}<span class="chip {st}">{ui("gallery_in")} {both(*STATE.get(st, (st, st)))}</span></summary>{notes}'
            f'<a href="img/{sid}.jpg" target="_blank" rel="noopener"><img class="cmp" src="img/{sid}.jpg" '
            f'alt="Figma | app | overlay: {html.escape(sid)}" loading="lazy"></a>{body}</details>')


def fold_filters(meta, group_labels):
    """Buttons over the folds: a row of views, a row of gallery states and a live count."""
    groups = list(dict.fromkeys(g for g, _ in meta if g))
    states = list(dict.fromkeys(s for _, s in meta))

    def row(kind, vals, label, extra=''):
        buttons = ''.join(
            f'<button type="button" data-v="{html.escape(v)}" aria-pressed="false">'
            f'{both(*STATE[v]) if kind == "s" else group_labels.get(v, html.escape(v))}</button>' for v in vals)
        return (f'<div class="filters" data-kind="{kind}" role="group" aria-label="{UI[label][1]}">'
                f'<button type="button" data-v="all" aria-pressed="true">{ui("all")}</button>{buttons}{extra}</div>')

    count = f'<span class="fold-count" aria-live="polite" data-n="{len(meta)}" data-total="{len(meta)}"></span>'
    return row('g', groups, 'by_view') + row('s', states, 'by_state', count)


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
body[data-lang=en] .l-es,body:not([data-lang=en]) .l-en{display:none!important}
.wrap{max-width:1180px;margin:0 auto;padding:32px max(16px,env(safe-area-inset-right)) 64px max(16px,env(safe-area-inset-left))}
.head{display:flex;gap:16px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
h1{font-size:30px;line-height:1.15;margin:0 0 8px;text-wrap:balance}h2{font-size:21px;margin:36px 0 8px}
p,li{max-width:80ch}.lede{color:var(--muted)}code{font-family:var(--mono);font-size:12.5px}
.meta{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:13px;color:var(--muted)}
.lang{display:flex;border:1px solid var(--line);border-radius:999px;overflow:hidden;flex:none}
.lang button{font:inherit;font-size:12.5px;font-weight:600;border:0;background:var(--surface);color:var(--fg);padding:5px 12px;cursor:pointer}
.lang button[aria-pressed=true]{background:var(--fg);color:var(--bg)}
.tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:24px 0 8px;overflow-x:auto}
.tabs button{font:inherit;font-size:14.5px;font-weight:600;border:0;border-bottom:3px solid transparent;background:none;
color:var(--muted);padding:10px 14px;cursor:pointer;white-space:nowrap}
.tabs button[aria-selected=true]{color:var(--fg);border-bottom-color:var(--accent)}
.chip{display:inline-block;font-size:11.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;padding:2px 8px;border-radius:999px;white-space:nowrap}
.bug{color:var(--bug);background:var(--bug-bg)}.visible{color:var(--visible);background:var(--visible-bg)}
.small,.same,.device{color:var(--small);background:var(--small-bg)}.gallery,.other{color:var(--gallery);background:var(--gallery-bg)}
.designer,.os,.na{color:var(--designer);background:var(--designer-bg)}.tag{color:var(--fg);background:var(--line)}
.tbl{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:11.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);background:var(--bg)}
td.f{font-family:var(--mono);font-size:12px;color:var(--muted)}
.panels{font-size:12.5px;color:var(--muted);margin:12px 0}
.filters{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.filters button{font:inherit;font-size:12.5px;border:1px solid var(--line);
background:var(--surface);color:var(--fg);border-radius:999px;padding:4px 12px;cursor:pointer}
.filters button[aria-pressed=true]{background:var(--fg);color:var(--bg)}
.fold-count{margin-left:auto;align-self:center;font-size:13px;font-weight:600;color:var(--muted);white-space:nowrap}
.screens{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:14px}
.scr{background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden;min-width:0}
.scr img{display:block;width:100%;background:#2a2a2e}.cap{padding:10px 12px 12px;display:grid;gap:6px}
.top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.id{font-family:var(--mono);font-size:12px;font-weight:600;overflow-wrap:anywhere}
.note{font-size:13px;color:var(--muted)}
details{border:1px solid var(--line);border-radius:8px;margin:6px 0;padding:6px 12px;background:var(--surface)}
details summary{cursor:pointer;font-size:14px}details ul{font-size:13px;margin:8px 0}
details.scr-fold summary code{font-size:12px;color:var(--muted)}
body:not(.show-sample) li.is-sample{display:none}li.is-sample{opacity:.7}
.why{color:var(--muted);font-style:normal}.hid{font-size:12px;color:var(--muted)}
.chk{display:flex;gap:8px;align-items:flex-start;font-size:13.5px;margin:10px 0;max-width:80ch}
img.cmp{display:block;width:100%;margin:8px 0;border-radius:6px;background:#2a2a2e}
"""

JS = """(()=>{
const store={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}}};
const setLang=l=>{document.body.dataset.lang=l;document.documentElement.lang=l;store.set('cmp-lang',l);
 document.querySelectorAll('.lang button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.l===l)));count()};
const setTab=t=>{document.querySelectorAll('.tabs button').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.t===t)));
 document.querySelectorAll('[data-panel]').forEach(p=>{p.hidden=p.dataset.panel!==t});store.set('cmp-tab',t)};
const pick={g:'all',s:'all'};
function count(){const c=document.querySelector('.fold-count');if(!c)return;
 const all=document.querySelectorAll('details.scr-fold');const n=[...all].filter(d=>!d.hidden).length;
 c.textContent=document.body.dataset.lang==='en'?n+' of '+all.length+' screens':n+' de '+all.length+' pantallas'}
document.querySelectorAll('.filters[data-kind] button').forEach(b=>b.addEventListener('click',()=>{
 const k=b.parentElement.dataset.kind;pick[k]=b.dataset.v;
 b.parentElement.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
 document.querySelectorAll('details.scr-fold').forEach(d=>{d.hidden=!((pick.g==='all'||d.dataset.g===pick.g)&&(pick.s==='all'||d.dataset.s===pick.s))});count()}));
document.querySelectorAll('.filters:not([data-kind]) button').forEach(b=>b.addEventListener('click',()=>{
 document.querySelectorAll('.filters:not([data-kind]) button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
 document.querySelectorAll('.scr').forEach(s=>{s.hidden=b.dataset.g!=='all'&&s.dataset.g!==b.dataset.g})}));
const sm=document.getElementById('show-sample');if(sm)sm.addEventListener('change',()=>document.body.classList.toggle('show-sample',sm.checked));
document.querySelectorAll('.lang button').forEach(b=>b.addEventListener('click',()=>setLang(b.dataset.l)));
document.querySelectorAll('.tabs button').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.t)));
setLang(store.get('cmp-lang')==='en'?'en':'es');setTab(['compare','how','design'].includes(store.get('cmp-tab'))?store.get('cmp-tab'):'compare');
})();"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--figma', required=True); ap.add_argument('--rn', required=True)
    ap.add_argument('--out', required=True); ap.add_argument('--report'); ap.add_argument('--diff')
    a = ap.parse_args()
    rep = json.load(open(a.report)) if a.report else {}
    notes = rep.get('screens', {})
    rules = []
    for i, rule in enumerate(rep.get('triage', [])):
        try:  # report.json may come from another project: a bad rule is named and skipped, not a traceback
            m = rule.get('match', {})
            for k in ('screen', 'what', 'diff'):
                re.compile(m.get(k, ''))
            region = m.get('region', [0, 0, 0, 0])
            if rule.get('kind') not in ('sample', 'accepted') or m.get('list') not in (None, 'diffs', 'missing', 'extra') \
                    or len(region) != 4 or not all(isinstance(v, (int, float)) for v in region):
                raise ValueError('kind, list or region outside the schema')
            rules.append(rule)
        except (AttributeError, TypeError, ValueError, re.error) as e:
            print(f'triage rule {i} skipped ({e}): {json.dumps(rule, ensure_ascii=False)[:160]}', file=sys.stderr)
    group_labels = {g: tr(v) for g, v in rep.get('groups', {}).items()}
    skip = set(rep.get('skip', []))  # gallery ids or node ids out of scope: left off the page
    os.makedirs(os.path.join(a.out, 'img'), exist_ok=True)
    diffs = json.load(open(a.diff)) if a.diff else {}
    if rules and not a.diff:
        print('no --diff: every screen is a card and the triage rules do nothing', file=sys.stderr)
    cards, groups, missing, folds, seen = [], [], [], [], []
    untriaged = 0
    for f in sorted(os.listdir(a.rn)):
        if not f.endswith('.png'):
            continue
        sid = f[:-4]
        node = sid.rsplit('__', 1)[-1].replace('-', ':', 1)
        if sid in skip or node in skip:
            continue
        fp = os.path.join(a.figma, sid.rsplit('__', 1)[-1] + '.png')
        if not os.path.exists(fp):
            missing.append(sid); continue
        rp = os.path.join(a.rn, f)
        diff = composite(fp, rp, os.path.join(a.out, 'img', sid + '.jpg'))
        n = notes.get(sid, {})
        if sid in diffs:
            res = diffs[sid]
            twin = next((t for t in seen if t['name'] == n.get('name') and same_drawing(t['figma'], fp)
                         and same_drawing(t['rn'], rp)), None) if n.get('name') else None
            if twin:
                twin['also'].append(node)
                continue
            seen.append({'name': n.get('name'), 'figma': fp, 'rn': rp, 'also': []})
            also = seen[-1]['also']
            untriaged += sum(not classify(rules, k, r, sid)[0] for k in ('diffs', 'missing', 'extra') for r in res[k])
            # The gallery state comes from the diff unless report.json says otherwise: a text of the frame absent
            # from the capture (or the reverse) means the entry renders another state.
            absent, unexpected = res.get('absent', []), res.get('unexpected', [])
            quote = lambda ts: ', '.join(f'"{html.escape(t[:40])}"' for t in ts)
            auto = both(*['. '.join(x for x in (
                f'{UI["missing_app"][lang]}: {quote(absent)}' if absent else '',
                f'{UI["extra_app"][lang]}: {quote(unexpected)}' if unexpected else '') if x) for lang in (0, 1)])
            st = n.get('state') or ('other' if absent or unexpected else 'same')
            note = tr(n['note']) if n.get('note') else auto
            g = n.get('group', '')
            folds.append((g, st, lambda i, sid=sid, n=n, st=st, note=note, res=res, also=also, g=g: fold(
                i, sid, res, st, note, n.get('name', ''), g, group_labels.get(g, html.escape(g)), also, rules)))
            continue
        g = n.get('group', 'pantallas')
        groups += [g] if g not in groups else []
        st = n.get('state', 'same')
        cards.append(f'<article class="scr" data-g="{html.escape(g)}"><a href="img/{sid}.jpg" target="_blank" rel="noopener">'
                     f'<img src="img/{sid}.jpg" alt="Figma | app | overlay: {sid}" loading="lazy"></a><div class="cap">'
                     f'<div class="top"><span class="id">{html.escape(sid)}</span><span class="chip {st}">{both(*STATE.get(st, (st, st)))}</span></div>'
                     f'<div class="note">Frame <code>{node}</code> · {diff:.0%} {ui("px_diff")}. {tr(n.get("note"))}</div></div></article>')
    # Views stay together, in the order report.json lists its groups.
    order = list(dict.fromkeys(list(rep.get('groups', {})) + [v.get('group', '') for v in notes.values()]))
    folds.sort(key=lambda f: order.index(f[0]) if f[0] in order else len(order))
    fixes = ''.join(f'<tr><td><span class="chip {x.get("sev", "small")}">{both(*SEV.get(x.get("sev"), (x.get("sev"),) * 2))}</span></td>'
                    f'<td>{tr(x.get("what"))}</td><td>{tr(x.get("figma"))}</td><td>{tr(x.get("app"))}</td>'
                    f'<td class="f">{text(x.get("where"))}</td></tr>' for x in rep.get('fixes', []))
    section = lambda s: f'<h2>{tr(s["title"])}</h2><ul>' + ''.join(f'<li>{tr(i)}</li>' for i in s.get('items', [])) + '</ul>'
    how = ''.join(section(s) for s in rep.get('sections', []) if s.get('tab', 'how') == 'how')
    design = ''.join(section(s) for s in rep.get('sections', []) if s.get('tab') == 'design')
    if fixes:
        how += (f'<h2>{ui("fixes")}</h2><div class="tbl"><table><thead><tr><th></th><th>{ui("what")}</th><th>Figma</th>'
                f'<th>App</th><th>{ui("where")}</th></tr></thead><tbody>{fixes}</tbody></table></div>')
    if missing:
        how += f'<h2>{ui("no_frame")}</h2><ul>' + ''.join(f'<li><code>{html.escape(m)}</code></li>' for m in missing) + '</ul>'
    compare = ''
    if folds:
        compare += (f'<p class="panels">{ui("panels")}</p>'
                    + (f'<label class="chk"><input type="checkbox" id="show-sample"> <span>{both(*UI["show_sample"])}</span></label>'
                       if any(r.get('kind') == 'sample' for r in rules) else '') + fold_filters([(g, st) for g, st, _ in folds], group_labels)
                    + ''.join(make(i + 1) for i, (_, _, make) in enumerate(folds)))
    if cards:
        filters = ''.join(f'<button type="button" data-g="{html.escape(g)}" aria-pressed="false">{group_labels.get(g, html.escape(g))}</button>'
                          for g in groups)
        compare += (f'<h2>{ui("screens")} ({len(cards)})</h2><div class="filters" role="group" aria-label="Filter">'
                    f'<button type="button" data-g="all" aria-pressed="true">{ui("all")}</button>{filters if len(groups) > 1 else ""}</div>'
                    f'<div class="screens">{"".join(cards)}</div>')
    title = rep.get('title', 'RN vs Figma')
    plain_title = title.get('es', '') if isinstance(title, dict) else title
    tabs = ''.join(f'<button type="button" role="tab" data-t="{t}" aria-selected="false">{ui("tab_" + t)}</button>'
                   for t in ('compare', 'how', 'design'))
    page = f"""<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(plain_title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;600;700&family=JetBrains+Mono:wght@400;600&display=swap">
<style>{CSS}</style></head><body data-lang="es"><div class="wrap">
<div class="head"><div><h1>{tr(title)}</h1><p class="lede">{tr(rep.get('lede'))}</p></div>
<div class="lang" role="group" aria-label="Language"><button type="button" data-l="es" aria-pressed="true">ES</button><button type="button" data-l="en" aria-pressed="false">EN</button></div></div>
<div class="meta">{''.join(f'<span>{tr(m)}</span>' for m in rep.get('meta', []))}</div>
<div class="tabs" role="tablist">{tabs}</div>
<section data-panel="compare">{compare}</section>
<section data-panel="how" hidden>{how}</section>
<section data-panel="design" hidden>{design}</section>
</div><script>{JS}</script></body></html>"""
    open(os.path.join(a.out, 'index.html'), 'w').write(page)
    print(f'{a.out}/index.html: {len(folds)} folds, {len(cards)} cards, {len(missing)} without a frame, '
          f'{untriaged} untriaged diff lines', file=sys.stderr)


if __name__ == '__main__':
    sys.exit(main())
