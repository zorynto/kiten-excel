// The only file that calls Excel. Everything it does is small on purpose; the rules are in plan.ts.
// NOT covered by the automated tests (they run in Node, without Excel): try it in Excel before release.
import type { Cell, Selection, SheetIO } from "./plan.ts";

/** The selected column, cut to the cells that hold data (a whole-column selection has a million rows). null: nothing usable is selected. */
export async function readSelection(): Promise<Selection | null> {
  try {
    return await Excel.run(async (ctx: any) => {
      const sheet = ctx.workbook.worksheets.getActiveWorksheet();
      const sel = ctx.workbook.getSelectedRange();
      sheet.load("name");
      sel.load(["address", "rowIndex", "columnIndex", "rowCount", "columnCount"]);
      const used = sheet.getUsedRangeOrNullObject(true);
      used.load(["isNullObject", "rowIndex", "columnIndex", "rowCount", "columnCount"]);
      await ctx.sync();
      const base = { sheet: sheet.name as string, address: String(sel.address), col: sel.columnIndex as number, cols: sel.columnCount as number };
      if (used.isNullObject) return { ...base, row: sel.rowIndex, rows: 0, values: [] };
      const r0 = Math.max(sel.rowIndex, used.rowIndex);
      const r1 = Math.min(sel.rowIndex + sel.rowCount, used.rowIndex + used.rowCount);
      const rows = Math.max(0, r1 - r0);
      if (!rows) return { ...base, row: r0, rows: 0, values: [] };
      const range = sheet.getRangeByIndexes(r0, sel.columnIndex, rows, sel.columnCount);
      range.load("values");
      await ctx.sync();
      return { ...base, row: r0, rows, values: range.values as unknown[][] };
    });
  } catch {
    return null; // for example a selection made of several areas
  }
}

/** The output block sits right of the selected column, same rows. */
export function makeIO(sel: Selection, nCols: number): SheetIO {
  const sheetOf = (ctx: any) => ctx.workbook.worksheets.getItem(sel.sheet);
  return {
    async countFilled() {
      return Excel.run(async (ctx: any) => {
        const block = sheetOf(ctx).getRangeByIndexes(sel.row, sel.col + 1, sel.rows, nCols);
        block.load("values");
        await ctx.sync();
        return (block.values as unknown[][]).flat().filter((v) => v !== "" && v !== null && v !== undefined).length;
      });
    },
    async prepare(formats: string[], header: string[] | null) {
      await Excel.run(async (ctx: any) => {
        const sheet = sheetOf(ctx);
        // formats first, values after: "1-2" must stay text, not become a date
        sheet.getRangeByIndexes(sel.row, sel.col + 1, sel.rows, nCols).numberFormat = Array.from({ length: sel.rows }, () => formats);
        if (header) sheet.getRangeByIndexes(sel.row, sel.col + 1, 1, nCols).values = [header];
        await ctx.sync();
      });
    },
    async write(entries: { rel: number; cells: Cell[] }[]) {
      await Excel.run(async (ctx: any) => {
        const sheet = sheetOf(ctx);
        for (const e of entries) sheet.getRangeByIndexes(sel.row + e.rel, sel.col + 1, 1, nCols).values = [e.cells];
        await ctx.sync();
      });
    },
  };
}
