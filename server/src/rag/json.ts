import { HttpError } from "../errors.js";
import { CHUNK_CHARS, splitText, type Chunk } from "./chunk.js";

const MAX_DEPTH = 100; // deeper nesting is rejected instead of risking a stack overflow

// Turns a JSON file into readable "path: value" lines and chunks them.
//   {"users":[{"name":"Ana"}]}  ->  users[0].name: Ana
// Lines are grouped by their top-level path ("$.users", or "$[3]" for a top-level array).
// Small neighbouring groups share a chunk (location "$[0] – $[12]"); a big group spans several chunks.
export function chunkJson(text: string): Chunk[] {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new HttpError(422, "This file isn't valid JSON. Please check its format and try again.");
  }

  // 1. Flatten into lines, grouped by top-level path.
  const groups: { location: string; lines: string[] }[] = [];
  if (Array.isArray(data)) {
    data.forEach((item, i) => groups.push({ location: `$[${i}]`, lines: flatten(item, `[${i}]`, 1) }));
  } else if (data !== null && typeof data === "object") {
    for (const [key, value] of Object.entries(data)) {
      const path = keyPath("", key);
      groups.push({ location: `$${path.startsWith("[") ? "" : "."}${path}`, lines: flatten(value, path, 1) });
    }
  } else {
    groups.push({ location: "$", lines: [`$: ${String(data)}`] });
  }

  // 2. Pack lines into ~800-token chunks, remembering which top-level paths each chunk covers.
  const chunks: Chunk[] = [];
  let lines: string[] = [];
  let size = 0;
  let locations: string[] = [];

  const flush = () => {
    if (lines.length === 0) return;
    const location = locations.length === 1 ? locations[0] : `${locations[0]} – ${locations.at(-1)}`;
    chunks.push({ content: lines.join("\n"), location, chunkIndex: chunks.length });
    lines = [];
    size = 0;
    locations = [];
  };

  for (const group of groups) {
    for (const rawLine of group.lines) {
      // A single very long value (e.g. a whole article in one string) is split like normal text.
      for (const line of rawLine.length > CHUNK_CHARS ? splitText(rawLine) : [rawLine]) {
        if (size + line.length > CHUNK_CHARS) flush();
        if (locations.at(-1) !== group.location) locations.push(group.location);
        lines.push(line);
        size += line.length + 1;
      }
    }
  }
  flush();

  if (chunks.length === 0) throw new HttpError(422, "This JSON file is empty.");
  return chunks;
}

// Recursively turns a value into "path: value" lines.
function flatten(value: unknown, path: string, depth: number): string[] {
  if (depth > MAX_DEPTH) {
    throw new HttpError(422, `This JSON is nested too deeply (more than ${MAX_DEPTH} levels).`);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${path}: []`];
    return value.flatMap((item, i) => flatten(item, `${path}[${i}]`, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) return [`${path}: {}`];
    return entries.flatMap(([key, item]) => flatten(item, keyPath(path, key), depth + 1));
  }
  return [`${path}: ${typeof value === "string" ? value : JSON.stringify(value)}`];
}

// "users" + "name" -> "users.name"; keys that aren't simple words use brackets: users["first name"].
function keyPath(parent: string, key: string) {
  if (/^[A-Za-z_$][\w$]*$/.test(key)) return parent ? `${parent}.${key}` : key;
  return `${parent}[${JSON.stringify(key)}]`;
}
