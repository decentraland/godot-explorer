#!/usr/bin/env node
// Screenshots gallery screens from the react-native-web export of the app, one PNG per id.
//   node tools/ui-spec/web_capture.mjs --dir <export dir> --out <dir> (--set | --ids a,b | --source s1,s2) [--dom]
// --dom also writes <id>.json: every visible text, icon, image and painted box in frame px, for spec_diff.py.
// 360x800 dp at 2x (the Figma frame size), or 800x360 for a landscape screen. CHANNEL=chrome uses the installed Chrome.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = createRequire(join(ROOT, 'rn', 'package.json'))('playwright-core');
const GALLERY = join(ROOT, 'rn', 'src', 'gallery');
const READY_TIMEOUT_MS = 20000;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.ttf': 'font/ttf', '.png': 'image/png', '.json': 'application/json' };

const args = new Map();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    const next = argv[i + 1];
    const hasValue = next !== undefined && !next.startsWith('--');
    args.set(argv[i].slice(2), hasValue ? next : true);
    if (hasValue) i++;
  }
}
const dir = resolve(String(args.get('dir') ?? ''));
const out = resolve(String(args.get('out') ?? ''));
if (!args.has('dir') || !args.has('out') || !existsSync(dir)) {
  console.error('usage: web_capture.mjs --dir <export dir> --out <dir> (--set | --ids a,b | --source s1,s2)');
  process.exit(2);
}

let rows = JSON.parse(readFileSync(join(GALLERY, 'ids.json'), 'utf8'));
if (args.has('set')) {
  const wanted = new Set(JSON.parse(readFileSync(join(GALLERY, 'snapshot-set.json'), 'utf8')));
  rows = rows.filter(r => wanted.has(r.id));
} else if (args.has('ids')) {
  const wanted = new Set(String(args.get('ids')).split(','));
  rows = rows.filter(r => wanted.has(r.id));
} else if (args.has('source')) {
  const wanted = new Set(String(args.get('source')).split(','));
  rows = rows.filter(r => wanted.has(r.source));
} else {
  console.error('one of --set, --ids, --source is required');
  process.exit(2);
}

// Runs in the page: the gallery entry's capture hints (`scrollTo`, `frameHeight`), from the ready marker.
function captureHint() {
  const flag = document.querySelector('[data-testid="preview-ready"]');
  return flag && flag.id.startsWith('capture:') ? JSON.parse(flag.id.slice(8)) : {};
}

// Runs in the page: `scrollTo` puts its text's top at the frame's y, as the frame is scrolled.
function scrollToHint({ text, y }) {
  const el = [...document.querySelectorAll('body *')].find(
    e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim() === text),
  );
  if (!el) return false;
  for (let a = el.parentElement; a; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (/(auto|scroll)/.test(cs.overflowY) && a.scrollHeight > a.clientHeight) {
      a.scrollTop += el.getBoundingClientRect().top - y / 2;
      return true;
    }
  }
  return false;
}

// Runs in the page: `scrollEnd` scrolls the horizontal list after that rail title to its end.
function scrollEndHint(title) {
  const el = [...document.querySelectorAll('body *')].find(
    e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim() === title),
  );
  if (!el) return false;
  const all = [...document.querySelectorAll('body *')];
  const rail = all.slice(all.indexOf(el)).find(e => {
    const cs = getComputedStyle(e);
    return /(auto|scroll)/.test(cs.overflowX) && e.scrollWidth > e.clientWidth;
  });
  if (!rail) return false;
  rail.scrollLeft = rail.scrollWidth;
  return true;
}

// Runs in the page. Boxes are in frame px (2x), clipped to the viewport and to clipping ancestors.
function domSpec() {
  const S = 2;
  const transparent = c => !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
  const hex = c => {
    const m = c && c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (!m) return c;
    const h = '#' + [m[1], m[2], m[3]].map(v => Math.round(+v).toString(16).padStart(2, '0')).join('');
    return m[4] !== undefined && +m[4] < 1 ? `${h}@${+(+m[4]).toFixed(2)}` : h;
  };
  const clipOf = el => {
    let r = { x0: 0, y0: 0, x1: innerWidth, y1: innerHeight };
    for (let a = el.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflow !== 'visible' || cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const q = a.getBoundingClientRect();
        r = { x0: Math.max(r.x0, q.left), y0: Math.max(r.y0, q.top), x1: Math.min(r.x1, q.right), y1: Math.min(r.y1, q.bottom) };
      }
    }
    return r;
  };
  const opacityOf = el => {
    let o = 1;
    for (let a = el; a; a = a.parentElement) o *= +getComputedStyle(a).opacity;
    return o;
  };
  const out = [];
  // A text's box is its glyphs' (a Range over its text nodes), not the element's, which may span the row.
  const textRect = el => {
    const range = document.createRange();
    let r = null;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      range.selectNodeContents(n);
      const q = range.getBoundingClientRect();
      r = r ? { left: Math.min(r.left, q.left), top: Math.min(r.top, q.top), right: Math.max(r.right, q.right), bottom: Math.max(r.bottom, q.bottom) } : { left: q.left, top: q.top, right: q.right, bottom: q.bottom };
    }
    return r && { ...r, width: r.right - r.left, height: r.bottom - r.top };
  };
  const add = (el, e) => {
    const q = (e.k === 'text' && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && textRect(el)) || el.getBoundingClientRect();
    const c = clipOf(el);
    if (q.width < 0.5 || q.height < 0.5 || q.right <= c.x0 || q.left >= c.x1 || q.bottom <= c.y0 || q.top >= c.y1) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return;
    const op = opacityOf(el);
    if (op < 0.02) return;
    const x0 = Math.max(q.left, c.x0), y0 = Math.max(q.top, c.y0);
    const x1 = Math.min(q.right, c.x1), y1 = Math.min(q.bottom, c.y1);
    e.b = [x0 * S, y0 * S, (x1 - x0) * S, (y1 - y0) * S].map(v => Math.round(v * 10) / 10);
    if (op < 1) e.op = +op.toFixed(2);
    out.push(e);
  };
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (el.tagName === 'svg' || el.tagName === 'SVG') {
      if (el.closest('svg') !== el) continue;
      const cols = new Set();
      for (const p of el.querySelectorAll('path,circle,rect,ellipse,line,polygon,polyline')) {
        const pc = getComputedStyle(p);
        if (!transparent(pc.fill) && pc.fill !== 'none' && !pc.fill.startsWith('url')) cols.add(hex(pc.fill));
        if (pc.stroke && pc.stroke !== 'none' && !transparent(pc.stroke)) cols.add('s' + hex(pc.stroke));
      }
      add(el, { k: 'icon', c: [...cols].slice(0, 4) });
      continue;
    }
    if (el.closest('svg')) continue;
    const field = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? (el.value || el.placeholder || '').trim() : '';
    const own = field || [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    if (own) {
      add(el, {
        k: 'text', s: (field || el.innerText.trim()).slice(0, 60), fs: +(parseFloat(cs.fontSize) * S).toFixed(1),
        fw: cs.fontWeight, ff: cs.fontFamily.split(',')[0].replace(/["']/g, ''),
        lh: cs.lineHeight === 'normal' ? 'auto' : +(parseFloat(cs.lineHeight) * S).toFixed(1),
        c: [hex(cs.color)], dec: cs.textDecorationLine !== 'none' ? cs.textDecorationLine : undefined,
        case: cs.textTransform !== 'none' ? cs.textTransform : undefined, al: cs.textAlign,
      });
    }
    const img = el.tagName === 'IMG' || (cs.backgroundImage && cs.backgroundImage.startsWith('url('));
    const bw = ['Top', 'Right', 'Bottom', 'Left'].map(k => parseFloat(cs[`border${k}Width`]) * S);
    const painted = !transparent(cs.backgroundColor) || cs.backgroundImage.includes('gradient') || bw.some(w => w > 0);
    if (img && el.tagName !== 'IMG') add(el, { k: 'image' });
    if (painted) {
      const e = { k: 'box', f: [] };
      if (!transparent(cs.backgroundColor)) e.f.push(hex(cs.backgroundColor));
      if (cs.backgroundImage.includes('gradient')) e.f.push('GRADIENT');
      if (bw.some(w => w > 0)) {
        e.sw = bw.every(w => w === bw[0]) ? bw[0] : bw;
        e.st = [hex(cs[`border${['Top', 'Right', 'Bottom', 'Left'][bw.findIndex(w => w > 0)]}Color`])];
      }
      let rad = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map(k => parseFloat(cs[`border${k}Radius`]) * S);
      // A fill layer inside a rounded clipping box is drawn with the box's corners.
      const host = el.parentElement;
      if (rad.every(r => r === 0) && host && getComputedStyle(host).overflow === 'hidden') {
        const a = el.getBoundingClientRect(), b = host.getBoundingClientRect();
        if (Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1) {
          const hs = getComputedStyle(host);
          rad = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map(k => parseFloat(hs[`border${k}Radius`]) * S);
        }
      }
      if (rad.some(r => r > 0)) e.r = rad.every(r => r === rad[0]) ? rad[0] : rad;
      add(el, e);
    }
  }
  return { w: innerWidth * S, h: innerHeight * S, nodes: out };
}

const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  let file = join(dir, path);
  if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) {
    file = join(dir, 'index.html');
  }
  res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(res);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {});
const failed = [];
for (const { id, orientation } of rows) {
  const landscape = orientation === 'landscape';
  const context = await browser.newContext({
    viewport: landscape ? { width: 800, height: 360 } : { width: 360, height: 800 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push(e.stack ?? e.message));
  try {
    await page.goto(`${base}/?preview=${encodeURIComponent(id)}`);
    await page.waitForSelector('[data-testid="preview-ready"]', { state: 'attached', timeout: READY_TIMEOUT_MS });
    await page.evaluate(() => document.fonts.ready);
    const hint = await page.evaluate(captureHint);
    if (hint.frameHeight) {
      await page.setViewportSize({ width: 360, height: hint.frameHeight / 2 });
      await page.waitForTimeout(1500);
    }
    if (hint.scrollTo && (await page.evaluate(scrollToHint, hint.scrollTo))) {
      await page.waitForTimeout(600);
    }
    if (hint.scrollEnd && (await page.evaluate(scrollEndHint, hint.scrollEnd))) {
      await page.waitForTimeout(800);
    }
    const file = join(out, `${id}.png`);
    mkdirSync(dirname(file), { recursive: true });
    await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
    if (args.has('dom')) {
      writeFileSync(file.replace(/\.png$/, '.json'), JSON.stringify(await page.evaluate(domSpec)));
    }
    console.log(`ok ${id}`);
  } catch (error) {
    failed.push(id);
    console.error(`FAILED ${id}: ${String(error.message).split('\n')[0]}`);
    problems.slice(0, 3).forEach(p => console.error(`  ${p.split('\n').slice(0, 4).join('\n  ')}`));
  } finally {
    await context.close();
  }
}
await browser.close();
server.close();
if (failed.length) {
  console.error(`${failed.length} screen(s) not captured`);
  process.exit(1);
}
