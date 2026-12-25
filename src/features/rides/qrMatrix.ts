import { create } from 'qrcode';

/** One horizontal run of dark modules in a QR row. */
export interface QrRun {
  row: number;
  col: number;
  length: number;
}

/** A QR symbol as runs of dark modules, ready to draw with plain views. */
export interface QrMatrix {
  /** Modules per side, without the quiet zone. */
  size: number;
  runs: QrRun[];
}

/**
 * Encodes text as a QR symbol (error correction M, which phone scanners read easily from a
 * screen) and merges each row's dark modules into runs, so a 41×41 symbol needs a few hundred
 * views instead of one per module. Throws only if the text can't fit in a QR code, which a
 * `upi://pay` payment text never approaches.
 */
export function qrMatrix(text: string): QrMatrix {
  const { modules } = create(text, { errorCorrectionLevel: 'M' });
  const { size } = modules;
  const runs: QrRun[] = [];
  for (let row = 0; row < size; row += 1) {
    let start = -1;
    for (let col = 0; col <= size; col += 1) {
      const dark = col < size && modules.get(row, col) === 1;
      if (dark && start < 0) start = col;
      if (!dark && start >= 0) {
        runs.push({ row, col: start, length: col - start });
        start = -1;
      }
    }
  }
  return { size, runs };
}
