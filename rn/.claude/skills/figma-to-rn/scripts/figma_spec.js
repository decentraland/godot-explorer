// Read-only `use_figma` script (§8.6): every visible leaf of each frame, in frame px, for `spec_diff.py`.
// Paste it as the `code` of one `use_figma` call with FRAMES set to the node ids. The tool returns at most 48 KB, so
// split FRAMES (SIZES = true returns each frame's size) and merge the returns into one figma_spec.json
// ({frame id: {w, h, nodes}}); a subagent per batch can write its return to disk.
const FRAMES = ['2110:26055'];

const hex = c => '#' + [c.r, c.g, c.b].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
const paints = ps =>
  ps === figma.mixed || !ps
    ? null
    : ps.filter(p => p.visible !== false).map(p =>
        p.type === 'SOLID' ? hex(p.color) + (p.opacity < 1 ? '@' + +p.opacity.toFixed(2) : '') : p.type);
const r1 = v => Math.round(v * 10) / 10;
const ICONISH = /^(Icon|Icn|Logo|Badge|Coin|Tag\/Category)/;

function dump(f) {
  const o = f.absoluteBoundingBox;
  const out = [];
  function walk(n, clip) {
    if (n.visible === false) return;
    const b = n.absoluteBoundingBox;
    if (!b) return;
    const box = [b.x - o.x, b.y - o.y, b.width, b.height];
    const x0 = Math.max(box[0], clip[0]), y0 = Math.max(box[1], clip[1]);
    const x1 = Math.min(box[0] + box[2], clip[0] + clip[2]), y1 = Math.min(box[1] + box[3], clip[1] + clip[3]);
    if (x1 <= x0 || y1 <= y0) return;
    const fills = 'fills' in n ? paints(n.fills) : null;
    const strokes = 'strokes' in n ? paints(n.strokes) : null;
    let sw = 0;
    if (strokes && strokes.length) {
      sw = 'strokeWeight' in n && n.strokeWeight !== figma.mixed
        ? n.strokeWeight
        : 'strokeTopWeight' in n ? [n.strokeTopWeight, n.strokeRightWeight, n.strokeBottomWeight, n.strokeLeftWeight] : 0;
    }
    const rad = n.type === 'ELLIPSE' ? Math.min(box[2], box[3]) / 2 : 'cornerRadius' in n
      ? n.cornerRadius === figma.mixed ? [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius] : n.cornerRadius
      : 0;
    const e = { b: box.map(r1) };
    if (n.opacity < 1) e.op = +n.opacity.toFixed(2);
    if (n.type === 'TEXT') {
      e.k = 'text';
      e.s = n.characters.slice(0, 60);
      e.fs = n.fontSize === figma.mixed ? 'mixed' : n.fontSize;
      e.fw = n.fontName === figma.mixed ? 'mixed' : n.fontName.style;
      e.lh = n.lineHeight === figma.mixed ? 'mixed'
        : n.lineHeight.unit === 'AUTO' ? 'auto'
        : n.lineHeight.unit === 'PERCENT' ? n.lineHeight.value + '%' : n.lineHeight.value;
      e.c = fills;
      if (n.textDecoration && n.textDecoration !== 'NONE' && n.textDecoration !== figma.mixed) e.dec = n.textDecoration;
      if (n.textCase && n.textCase !== 'ORIGINAL' && n.textCase !== figma.mixed) e.case = n.textCase;
      if (n.textAlignHorizontal !== 'LEFT') e.al = n.textAlignHorizontal;
      if (n.textAutoResize !== 'WIDTH_AND_HEIGHT') e.fixed = 1;
      out.push(e);
      return;
    }
    const icon = (n.type === 'INSTANCE' && ICONISH.test(n.name)) || ['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON'].includes(n.type);
    if (icon) {
      e.k = 'icon';
      const vs = n.type === 'INSTANCE' ? n.findAll(x => x.visible !== false && 'fills' in x) : [n];
      const cols = new Set();
      for (const v of vs) {
        for (const p of paints(v.fills) || []) cols.add(p);
        if ('strokes' in v) for (const p of paints(v.strokes) || []) cols.add('s' + p);
      }
      e.c = [...cols].slice(0, 4);
      out.push(e);
      return;
    }
    if ((fills && fills.length) || sw) {
      e.k = fills && fills.includes('IMAGE') ? 'image' : 'box';
      if (fills && fills.length) e.f = fills;
      if (sw) { e.st = strokes; e.sw = sw; e.sa = n.strokeAlign; }
      if (rad) e.r = rad;
      out.push(e);
    }
    const kids = 'children' in n ? n.children : [];
    const inner = 'clipsContent' in n && n.clipsContent ? [x0, y0, x1 - x0, y1 - y0] : clip;
    for (const k of kids) walk(k, inner);
  }
  for (const k of f.children) walk(k, [0, 0, o.width, o.height]);
  return { w: o.width, h: o.height, nodes: out };
}

// The tool returns at most 48 KB: SIZES = true returns each frame's size first, to split FRAMES into calls.
const SIZES = false;
const res = {};
for (const id of FRAMES) {
  const f = await figma.getNodeByIdAsync(id);
  res[id] = f && 'absoluteBoundingBox' in f ? dump(f) : null;
  if (SIZES) res[id] = JSON.stringify(res[id]).length;
}
return res;
