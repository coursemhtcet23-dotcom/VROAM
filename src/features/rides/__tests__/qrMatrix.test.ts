import { create } from 'qrcode';

import { qrMatrix } from '../qrMatrix';

const TEXT =
  'upi://pay?pa=dhruv.test@oksbi&pn=Dhruv%20Shah&am=268.05&cu=INR&tn=VROAM%20ride%20share';

describe('qrMatrix', () => {
  it('draws exactly the dark modules of the encoded symbol, as non-overlapping runs', () => {
    const { modules } = create(TEXT, { errorCorrectionLevel: 'M' });
    const matrix = qrMatrix(TEXT);
    expect(matrix.size).toBe(modules.size);

    const drawn = Array.from({ length: matrix.size }, () =>
      Array<boolean>(matrix.size).fill(false),
    );
    for (const run of matrix.runs) {
      expect(run.length).toBeGreaterThan(0);
      for (let col = run.col; col < run.col + run.length; col += 1) {
        expect(drawn[run.row]![col]).toBe(false);
        drawn[run.row]![col] = true;
      }
    }
    for (let row = 0; row < matrix.size; row += 1) {
      for (let col = 0; col < matrix.size; col += 1) {
        expect(drawn[row]![col]).toBe(modules.get(row, col) === 1);
      }
    }
  });

  it('merges each row into runs, far fewer than one view per module', () => {
    const matrix = qrMatrix(TEXT);
    // The top-left finder pattern's first row is one run of seven dark modules.
    expect(matrix.runs.find((run) => run.row === 0 && run.col === 0)).toEqual({
      row: 0,
      col: 0,
      length: 7,
    });
    expect(matrix.runs.length).toBeLessThan((matrix.size * matrix.size) / 2);
  });

  it('gives a different symbol for a different amount', () => {
    const other = qrMatrix(TEXT.replace('268.05', '268.06'));
    expect(other.runs).not.toEqual(qrMatrix(TEXT).runs);
  });
});
