// Draws the logo. Run "npm run logo" after changing it. Text becomes outlines, so the files look
// the same on computers without the fonts.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { create, type Font } from 'fontkit';

interface Dot {
  x: number;
  y: number;
  r: number;
}

const n = (value: number) => Number(value.toFixed(2));

const font = (name: string) =>
  create(readFileSync(new URL(`../node_modules/@fontsource/${name}.woff`, import.meta.url))) as Font;
const montserrat = (weight: number) => font(`montserrat/files/montserrat-latin-${weight}-normal`);
const inter = font('inter/files/inter-latin-400-normal');

/** A square whose sides flow into its corners, unlike a plain rounded rectangle. */
function squircle(size: number, power = 5) {
  const half = size / 2;
  const points = Array.from({ length: 480 }, (_, i) => {
    const angle = (i / 480) * 2 * Math.PI;
    const along = (v: number) => half + half * Math.sign(v) * Math.abs(v) ** (2 / power);
    return `${n(along(Math.cos(angle)))} ${n(along(Math.sin(angle)))}`;
  });
  return `M${points.join('L')}Z`;
}

/**
 * Joins two dots with sides that narrow smoothly towards the middle, like drops pulling apart.
 * `spread` is how far round each dot the sides start, in radians. Each side is one curve that
 * leaves both dots along their tangents, so there are no corners.
 */
function bridge(a: Dot, b: Dot, waist: number, spread: number) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  // Worked out along the line between the dots, then turned into place.
  const place = (along: number, across: number) =>
    `${n(a.x + along * Math.cos(angle) - across * Math.sin(angle))} ${n(a.y + along * Math.sin(angle) + across * Math.cos(angle))}`;
  const [sin, cos] = [Math.sin(spread), Math.cos(spread)];
  const edge = ({ r }: Dot) => {
    // This length brings the curve to `waist` from the centre line, halfway along.
    const handle = (r * sin - waist) / (0.75 * cos);
    return { along: r * cos, across: r * sin, toAlong: r * cos + handle * sin, toAcross: r * sin - handle * cos };
  };
  const [from, to] = [edge(a), edge(b)];
  const side = (s: number) => [
    place(from.along, s * from.across),
    place(from.toAlong, s * from.toAcross),
    place(length - to.toAlong, s * to.toAcross),
    place(length - to.along, s * to.across),
  ];
  const curve = ([start, ...rest]: string[]) => `${start}C${rest.join(' ')}`;
  return `M${curve(side(1))}L${curve(side(-1).reverse())}Z`;
}

const hub: Dot = { x: 58, y: 90, r: 19 };
const top: Dot = { x: 58, y: 36, r: 12.5 };
const bottom: Dot = { x: 58, y: 144, r: 12.5 };
const upper: Dot = { x: 128, y: 38, r: 13.5 };
const lower: Dot = { x: 128, y: 142, r: 13.5 };

const circle = ({ x, y, r }: Dot, fill: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;

const defs = `<defs>
  <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#2B4166"/><stop offset=".55" stop-color="#1A2740"/><stop offset="1" stop-color="#0F182B"/></linearGradient>
  <radialGradient id="glow" cx=".82" cy=".84" r=".62"><stop stop-color="#14B8A6" stop-opacity=".38"/><stop offset="1" stop-color="#14B8A6" stop-opacity="0"/></radialGradient>
  <linearGradient id="arm" gradientUnits="userSpaceOnUse" x1="70" y1="30" x2="135" y2="150"><stop stop-color="#7FF5E1"/><stop offset=".5" stop-color="#2DD4BF"/><stop offset="1" stop-color="#12A594"/></linearGradient>
  <linearGradient id="stem" gradientUnits="userSpaceOnUse" x1="45" y1="24" x2="70" y2="156"><stop stop-color="#FFFFFF"/><stop offset="1" stop-color="#D5F0EC"/></linearGradient>
  <linearGradient id="pill" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0F8A7E"/><stop offset="1" stop-color="#0B5F58"/></linearGradient>
</defs>`;

const mark = `<path d="${squircle(180)}" fill="url(#tile)"/><path d="${squircle(180)}" fill="url(#glow)"/>
<path d="${bridge(hub, upper, 4, 1.1)}" fill="url(#arm)"/><path d="${bridge(hub, lower, 4, 1.1)}" fill="url(#arm)"/>
${circle(upper, 'url(#arm)')}${circle(lower, 'url(#arm)')}
<path d="${bridge(hub, top, 4.4, 0.85)}" fill="url(#stem)"/><path d="${bridge(hub, bottom, 4.4, 0.85)}" fill="url(#stem)"/>
${circle(top, 'url(#stem)')}${circle(bottom, 'url(#stem)')}${circle(hub, 'url(#stem)')}`;

/** Draws one centred line of text as outlines. */
function text(face: Font, content: string, size: number, centre: number, baseline: number, fill: string, spacing = 0) {
  const scale = size / face.unitsPerEm;
  const run = face.layout(content);
  const widths = run.positions.map((p) => p.xAdvance * scale + spacing);
  let x = centre - (widths.reduce((sum, w) => sum + w, 0) - spacing) / 2;
  const glyphs = run.glyphs.map((glyph, i) => {
    const d = glyph.path.scale(scale, -scale).translate(x, baseline).toSVG();
    x += widths[i]!;
    return d.replace(/\d+\.\d+/g, (v) => String(n(Number(v))));
  });
  return `<path fill="${fill}" d="${glyphs.join('')}"/>`;
}

const svg = (width: number, height: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="KenTech HRMS">${defs}${body}</svg>\n`;

const markSvg = svg(180, 180, mark);
const logoSvg = svg(
  500,
  500,
  `<g transform="translate(160 44)">${mark}</g>
${text(montserrat(700), 'KenTech', 58, 250, 316, '#1A2740', -0.6)}
${text(montserrat(600), 'SOFTWARES', 21, 250, 354, '#0F766E', 7.2)}
<rect x="188" y="384" width="124" height="42" rx="21" fill="url(#pill)"/>
${text(montserrat(700), 'HRMS', 19, 250, 412, '#FFFFFF', 3.4)}
${text(inter, 'Where happy teams thrive.', 18.5, 250, 463, '#475569')}`,
);

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
mkdirSync(at('brand'), { recursive: true });
writeFileSync(at('brand/logo.svg'), logoSvg);
writeFileSync(at('apps/web/public/logo-mark.svg'), markSvg);

const browser = await chromium.launch();
async function png(source: string, size: number, path: string) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${source}`);
  await page.screenshot({ path: at(path), omitBackground: true });
  await page.close();
}
await Promise.all([
  png(logoSvg, 1500, 'brand/logo.png'),
  png(markSvg, 180, 'apps/web/public/apple-touch-icon.png'),
]);
await browser.close();
