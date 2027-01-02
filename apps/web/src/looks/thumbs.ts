/** The drawing beside each design in Settings, in a 138 x 70 box (the approved example's, plus five
 * drawn the same way). SVG markup for `v-html`: presentation attributes only, because the CSP
 * refuses `style=`. Imported only by the Settings screen, which is loaded when first opened. */
import type { DesignId } from '@desk/contracts';

const ACCENT = 'var(--color-accent)';
const SOLID = 'var(--color-surface-raised)';
const INK = 'currentColor';

const r = (x: number, y: number, w: number, h: number, fill = INK, rx = 3, opacity = 0.35) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" opacity="${opacity}"/>`;
const c = (cx: number, cy: number, radius: number, fill: string, stroke = 'none', width = 1) =>
  `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const p = (d: string, stroke: string, width = 1, more = '') =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" ${more}/>`;
const each = <T>(items: T[], draw: (item: T, i: number) => string) => items.map(draw).join('');

// A ring two thirds full: circumference of r=18 is 113.
const ring =
  p('M69 7a18 18 0 1 1 0 36a18 18 0 1 1 0-36', INK, 5, 'opacity="0.15"') +
  p('M69 7a18 18 0 1 1 0 36a18 18 0 1 1 0-36', ACCENT, 5, 'stroke-dasharray="76 113"');

export const THUMBS: Record<DesignId, string> = {
  glassy:
    r(6, 8, 62, 22, ACCENT, 5, 1) +
    r(72, 8, 28, 10) +
    r(104, 8, 28, 10) +
    r(72, 20, 28, 10) +
    r(104, 20, 28, 10) +
    r(6, 34, 62, 28, INK, 5) +
    r(72, 34, 60, 28, INK, 5),
  departures:
    r(0, 0, 138, 70, '#101316', 0, 1) +
    each([0, 1, 2, 3, 4, 5], (i) => r(70 + i * 10, 8, 8, 14, '#f2f2ee', 1, 0.85)) +
    r(6, 11, 40, 7, '#f2f2ee', 1, 0.5) +
    each([30, 40, 50, 60], (y) => r(6, y, 126, 7, '#8b949c', 1, 0.35)),
  ledger:
    r(6, 8, 126, 2, INK, 0, 0.9) +
    each([15, 22, 29, 36, 43, 50, 57], (y) => r(6, y, 74, 3, INK, 0)) +
    each([15, 22, 29], (y) => r(90, y, 42, 3, INK, 0)) +
    r(90, 37, 42, 2, ACCENT, 0, 1) +
    r(90, 41, 42, 2, ACCENT, 0, 1),
  focus: ring + r(22, 49, 94, 6) + r(22, 58, 45, 8) + r(71, 58, 45, 8),
  mosaic:
    r(6, 6, 62, 32, ACCENT, 7, 1) +
    r(72, 6, 28, 15, '#e2a04f', 6, 0.9) +
    r(104, 6, 28, 15, '#6aa7dc', 6, 0.9) +
    r(72, 24, 28, 14, '#9a86dd', 6, 0.9) +
    r(104, 24, 28, 14, '#d9747e', 6, 0.9) +
    r(6, 42, 30, 22, ACCENT, 6, 0.5) +
    r(40, 42, 60, 22, INK, 6) +
    r(104, 42, 28, 22, INK, 6),
  newspaper:
    r(34, 6, 70, 10, INK, 0, 0.9) +
    r(6, 20, 126, 1, INK, 0, 0.9) +
    r(6, 26, 78, 18, INK, 0, 0.7) +
    each([48, 54, 60], (y) => r(6, y, 36, 3, INK, 0) + r(48, y, 36, 3, INK, 0)) +
    each([26, 32, 38, 44, 50, 56, 62], (y) => r(92, y, 40, 3, INK, 0)),
  terminal:
    r(0, 0, 138, 70, '#08100b', 0, 1) +
    each(
      [
        [6, 8, 70, 24],
        [82, 8, 50, 24],
        [6, 38, 70, 26],
        [82, 38, 50, 26],
      ],
      ([x, y, w, h]) => p(`M${x} ${y}h${w}v${h}h-${w}Z`, '#5fd37a'),
    ) +
    r(12, 15, 36, 9, '#5fd37a', 0, 1),
  receipt:
    r(46, 0, 46, 70, INK, 0, 0.25) +
    each([10, 16, 22, 28, 34], (y) => r(51, y, 20, 2, INK, 0, 0.9) + r(77, y, 10, 2, INK, 0, 0.9)) +
    r(51, 44, 36, 9, ACCENT, 0, 1),
  poster:
    r(6, 10, 126, 26, INK, 0, 1) +
    each(
      [6, 39, 72, 105],
      (x) => r(x, 44, 27, 2, INK, 0, 1) + r(x, 50, 20, 3, INK, 0) + r(x, 56, 24, 3, INK, 0),
    ),
  instruments:
    r(0, 0, 138, 70, INK, 0, 0.12) +
    c(62, 27, 19, SOLID, ACCENT, 4) +
    each(
      [
        [14, 16],
        [31, 16],
        [14, 36],
        [31, 36],
      ],
      ([x, y]) => c(x!, y!, 7, SOLID, INK, 2),
    ) +
    r(90, 8, 42, 54, SOLID, 4, 1) +
    r(6, 52, 76, 12, SOLID, 4, 1),
  blocks: each(
    [
      [6, 6, 122, 12, '#ffd84d'],
      [6, 24, 50, 18, '#8fdcaa'],
      [62, 24, 30, 18, '#bcd9ff'],
      [98, 24, 30, 18, '#ffc9e5'],
      [6, 48, 78, 16, SOLID],
      [90, 48, 38, 16, SOLID],
    ] as [number, number, number, number, string][],
    ([x, y, w, h, fill]) =>
      r(x + 2, y + 2, w, h, INK, 0, 1) +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${INK}" stroke-width="1.5"/>`,
  ),
  calendar:
    r(6, 6, 40, 12, ACCENT, 3, 1) +
    r(50, 6, 82, 12) +
    each([...Array(28).keys()], (i) =>
      r(6 + (i % 7) * 18, 22 + Math.floor(i / 7) * 11, 16, 9, ACCENT, 2, 0.15 + ((i * 5) % 7) / 9),
    ),
  transit:
    each([8, 50, 92], (x) => c(x + 7, 12, 6, 'none', ACCENT, 3) + r(x + 16, 9, 20, 6)) +
    p('M12 32H126', ACCENT, 5) +
    each([16, 44, 72, 100, 122], (x) => c(x, 32, 4, SOLID, INK, 1.5)) +
    p('M6 48H96M96 43v10M6 60H70M70 55v10', INK, 3, 'opacity="0.6"'),
  blueprint:
    r(0, 0, 138, 70, '#14457c', 0, 1) +
    p(
      'M0 10H138M0 20H138M0 30H138M0 40H138M0 50H138M0 60H138M12 0V70M34 0V70M56 0V70M78 0V70M100 0V70M122 0V70',
      '#ffffff',
      0.5,
      'opacity="0.18"',
    ) +
    p('M8 8h62v28H8ZM78 8h52v54H78ZM8 44h62v18H8Z', '#ffffff') +
    p('M4 8h8M8 4v8M66 36h8M70 32v8', '#ffffff') +
    r(14, 14, 38, 9, '#ffffff', 0, 0.85) +
    p('M14 28h38M14 25v6M52 25v6', '#ffffff'),
  ticket:
    each([6, 38], (y) => r(6, y, 126, 26, SOLID, 5, 1) + r(6, y, 26, 26, ACCENT, 5, 1)) +
    each([6, 38], (y) => p(`M32 ${y}v26`, INK, 1, 'stroke-dasharray="3 3" opacity="0.6"')) +
    each([19, 51], (y) => c(6, y, 5, 'var(--color-bg)') + c(132, y, 5, 'var(--color-bg)')) +
    each([12, 44], (y) => r(40, y, 30, 4) + r(40, y + 8, 56, 7, INK, 2, 0.7)),
  chalkboard:
    r(0, 0, 138, 70, '#8a5f38', 4, 1) +
    r(5, 5, 128, 60, '#24463a', 2, 1) +
    p('M12 13q30-2 58 0t56-1', '#f1f4ee', 1.5, 'stroke-dasharray="7 2"') +
    p(
      'M12 22h36l1 17H11ZM56 22h32v17H55ZM96 22h30l1 17H96Z',
      '#f1f4ee',
      1.2,
      'stroke-dasharray="9 2"',
    ) +
    p('M14 48h70M14 57h46', '#f1f4ee', 5, 'stroke-dasharray="1.5 2" opacity="0.8"'),
};
