import { type Cell, cellText, type FieldType } from '@hrms/shared';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { Table } from './engine.ts';
import type { Cover } from './files.ts';

// Each file of the font covers only some letters. "Mũthoni" needs both, so text is drawn in pieces.
const font = (subset: string, weight: number) =>
  fileURLToPath(import.meta.resolve(`@fontsource/inter/files/inter-${subset}-${weight}-normal.woff`));
const FONTS = {
  plain: font('latin', 400),
  'plain-more': font('latin-ext', 400),
  bold: font('latin', 600),
  'bold-more': font('latin-ext', 600),
};
type Weight = 'plain' | 'bold';
/** Letters outside the basic file: "Latin Extended", with accents such as ĩ and ũ. */
const PIECES = /[\u0100-\u02ff\u1e00-\u1eff]+|[^\u0100-\u02ff\u1e00-\u1eff]+/gu;
const isMore = (piece: string) => /^[\u0100-\u02ff\u1e00-\u1eff]/u.test(piece);

const MARGIN = 36;
const GAP = 8;
const SIZE = 8;
const LINE = 11;
const INK = '#0b1b3f';
const SOFT = '#5b6785';
const RULE = '#d5dbe8';
const BAND = '#eef2fa';
const NUMERIC: FieldType[] = ['money', 'days', 'number', 'percent'];

export async function toPdf(table: Table, cover: Cover, summary: boolean) {
  const shown = table.columns.flatMap((_, i) => (table.totals[i] === null ? [] : [i]));
  const columns = summary
    ? [{ label: 'Group', type: 'text' as const }, { label: 'Rows', type: 'number' as const }, ...shown.map((i) => table.columns[i]!)]
    : table.columns;
  const heads = columns.map((c) => (c.type === 'money' ? `${c.label} (${cover.currency})` : c.label));
  const text = (cells: Cell[]) => cells.map((cell, i) => cellText(cell, columns[i]!.type).replace(/\s+/g, ' '));
  const body = summary
    ? table.groups.map((g) => text([g.name, g.count, ...shown.map((i) => g.totals[i]!)]))
    : table.rows.map((row) => text(row.cells));
  const total = text(summary ? [null, table.rows.length, ...shown.map((i) => table.totals[i]!)] : table.totals);

  const make = (layout: 'portrait' | 'landscape') => {
    const doc = new PDFDocument({ size: 'A4', layout, margin: 0, bufferPages: true, info: { Title: cover.name, Author: cover.company, Creator: 'KenTech HRMS' } });
    for (const [name, path] of Object.entries(FONTS)) doc.registerFont(name, path);
    return doc;
  };
  let doc = make('portrait');

  const widths = new Map<string, number>();
  const widthOf = (value: string, weight: Weight = 'plain', size = SIZE) => {
    const key = `${weight}${size}${value}`;
    let width = widths.get(key);
    if (width === undefined) {
      width = 0;
      for (const piece of value.match(PIECES) ?? []) width += doc.font(isMore(piece) ? `${weight}-more` : weight, size).widthOfString(piece);
      widths.set(key, width);
    }
    return width;
  };
  const draw = (value: string, x: number, y: number, { weight = 'plain', size = SIZE, color = INK }: { weight?: Weight; size?: number; color?: string } = {}) => {
    for (const piece of value.match(PIECES) ?? []) {
      const name = isMore(piece) ? `${weight}-more` : weight;
      doc.font(name, size).fillColor(color).text(piece, x, y, { lineBreak: false });
      x += widthOf(piece, weight, size);
    }
  };
  /** Breaks text between words, and inside a word only if it is wider than the column. */
  const wrap = (value: string, width: number, weight: Weight = 'plain', size = SIZE) => {
    if (widthOf(value, weight, size) <= width) return [value];
    const lines: string[] = [];
    let line = '';
    for (let word of value.split(/\s+/)) {
      const longer = line ? `${line} ${word}` : word;
      if (widthOf(longer, weight, size) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      while (widthOf(word, weight, size) > width && word.length > 1) {
        let end = word.length - 1;
        while (end > 1 && widthOf(word.slice(0, end), weight, size) > width) end--;
        lines.push(word.slice(0, end));
        word = word.slice(end);
      }
      line = word;
    }
    return [...lines, line];
  };

  // Each column gets what it needs, up to a limit. If that is too wide the page is turned, and then
  // the widest columns give way.
  const needs = columns.map((_, i) => {
    const longest = body.reduce((most, row) => Math.max(most, row[i]!.length > 60 ? 220 : widthOf(row[i]!)), widthOf(total[i]!, 'bold'));
    const word = heads[i]!.split(' ').reduce((most, part) => Math.max(most, widthOf(part, 'bold')), 0);
    return Math.max(word, Math.min(220, longest)) + GAP;
  });
  const all = needs.reduce((sum, width) => sum + width, 0);
  if (all > doc.page.width - 2 * MARGIN) doc = make('landscape');
  const room = doc.page.width - 2 * MARGIN;
  let limit = Infinity;
  if (all > room) {
    const sorted = [...needs].sort((a, b) => a - b);
    let left = room;
    limit = 0;
    sorted.forEach((width, i) => {
      const share = left / (sorted.length - i);
      if (width <= share) left -= width;
      else limit ||= share;
    });
  }
  const fitted = needs.map((width) => Math.min(width, limit));
  const spare = Math.max(0, room - fitted.reduce((sum, width) => sum + width, 0)) / columns.length;
  const wide = fitted.map((width) => width + Math.min(spare, 60));
  const starts = wide.map((_, i) => MARGIN + wide.slice(0, i).reduce((sum, width) => sum + width, 0));
  const right = starts.at(-1)! + wide.at(-1)!;
  const bottom = doc.page.height - MARGIN - 18;
  let y = MARGIN;

  const line = (cells: string[], weight: Weight = 'plain', color = INK) => {
    const lines = cells.map((cell, i) => wrap(cell, wide[i]! - GAP, weight));
    const height = Math.max(...lines.map((l) => l.length)) * LINE + 5;
    return {
      height,
      draw() {
        lines.forEach((parts, i) =>
          parts.forEach((part, n) => {
            const x = NUMERIC.includes(columns[i]!.type) ? starts[i]! + wide[i]! - GAP - widthOf(part, weight) : starts[i]!;
            draw(part, x, y + 3 + n * LINE, { weight, color });
          }),
        );
        y += height;
      },
    };
  };
  const rule = (color = RULE) => doc.moveTo(MARGIN, y).lineTo(right, y).lineWidth(0.5).strokeColor(color).stroke();
  const head = () => {
    const names = line(heads, 'bold');
    doc.rect(MARGIN - 4, y, right - MARGIN + 4, names.height).fill(BAND);
    names.draw();
  };
  const newPage = () => {
    doc.addPage();
    y = MARGIN;
    head();
  };
  /** Starts a new page if this does not fit on the current one. */
  const put = (row: ReturnType<typeof line>, keep = 0) => {
    if (y + row.height + keep > bottom) newPage();
    row.draw();
    rule();
  };

  draw(cover.company, MARGIN, y, { size: 9, color: SOFT });
  y += 14;
  for (const part of wrap(cover.name, room, 'bold', 16)) {
    draw(part, MARGIN, y, { weight: 'bold', size: 16 });
    y += 21;
  }
  y += 3;
  for (const { label, value } of table.notes) {
    const at = MARGIN + widthOf(`${label}: `, 'bold');
    const parts = wrap(value, room - (at - MARGIN));
    draw(`${label}:`, MARGIN, y, { weight: 'bold', color: SOFT });
    for (const part of parts) {
      draw(part, at, y, { color: SOFT });
      y += LINE;
    }
  }
  y += 8;
  head();
  if (body.length === 0) {
    draw('Nothing to show', MARGIN, y + 6, { color: SOFT });
    y += 20;
  }
  let group: number | null = null;
  for (const [i, cells] of body.entries()) {
    // Lets other requests through, because drawing thousands of rows takes seconds.
    if (i % 100 === 99) await new Promise((resolve) => setImmediate(resolve));
    const row = line(cells);
    const next = summary ? null : table.rows[i]!.group;
    if (next !== null && next !== group) {
      const { name, count, totals } = table.groups[next]!;
      const title = wrap(`${name} (${count})`, room, 'bold');
      if (y + title.length * LINE + 24 + row.height > bottom) newPage();
      y += 6;
      // Beside the name if there is room, and otherwise below it.
      const first = totals.findIndex((cell) => cell !== null);
      if (first > 0 && title.length === 1 && MARGIN + widthOf(title[0]!, 'bold') + GAP < starts[first]!) {
        const at = y;
        line(text(totals), 'plain', SOFT).draw();
        draw(title[0]!, MARGIN, at + 3, { weight: 'bold' });
        rule(SOFT);
        put(row);
        group = next;
        continue;
      }
      for (const part of title) {
        draw(part, MARGIN, y + 3, { weight: 'bold' });
        y += LINE;
      }
      y += 5;
      if (totals.some((cell) => cell !== null)) line(text(totals), 'plain', SOFT).draw();
      rule(SOFT);
      group = next;
    }
    put(row);
  }
  if (body.length > 0) {
    if (total.every((cell) => cell === '') || total[0] === '') total[0] = `Total${summary ? '' : ` (${table.rows.length})`}`;
    const row = line(total, 'bold');
    if (y + row.height > bottom) newPage();
    rule(INK);
    row.draw();
  }

  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    const at = doc.page.height - MARGIN;
    draw(`Generated by ${cover.by}, ${cover.at}`, MARGIN, at - 6, { size: 7, color: SOFT });
    const page = `Page ${i + 1} of ${count}`;
    draw(page, doc.page.width - MARGIN - widthOf(page, 'plain', 7), at - 6, { size: 7, color: SOFT });
  }
  const parts: Buffer[] = [];
  return new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (part: Buffer) => parts.push(part));
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
    doc.end();
  });
}
