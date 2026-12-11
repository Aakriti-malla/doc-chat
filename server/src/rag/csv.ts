import Papa from "papaparse";
import { HttpError } from "../errors.js";
import { CHUNK_CHARS, type Chunk } from "./chunk.js";

const ROWS_PER_CHUNK = 50;

// Splits a CSV into chunks of ~50 rows. Every chunk repeats the header row, so each one makes sense
// on its own (the model sees column names next to the values). Location = data row range, e.g. "rows 1–50".
// A chunk holds fewer than 50 rows when rows are long, to stay within the ~800-token chunk size.
export function chunkCsv(text: string): { rowCount: number; chunks: Chunk[] } {
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: true });
  const [header, ...rows] = parsed.data;

  if (!header || rows.length === 0) {
    throw new HttpError(422, "This CSV file has no data rows.");
  }

  const toCsv = (batch: string[][]) => Papa.unparse([header, ...batch]);
  const chunks: Chunk[] = [];
  let batch: string[][] = [];
  let firstRow = 1; // data rows are numbered from 1 (the header is not counted)

  const flush = () => {
    if (batch.length === 0) return;
    const lastRow = firstRow + batch.length - 1;
    chunks.push({
      content: toCsv(batch),
      location: firstRow === lastRow ? `row ${firstRow}` : `rows ${firstRow}–${lastRow}`,
      chunkIndex: chunks.length,
    });
    firstRow = lastRow + 1;
    batch = [];
  };

  for (const row of rows) {
    const tooLong = batch.length > 0 && toCsv([...batch, row]).length > CHUNK_CHARS;
    if (batch.length === ROWS_PER_CHUNK || tooLong) flush();
    batch.push(row);
  }
  flush();

  return { rowCount: rows.length, chunks };
}
