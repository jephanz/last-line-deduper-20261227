// Last-Line Deduper: keep the last copy of every distinct line, in order.
//
// Strategy, tuned for least CPU time on Node 22:
// - Read the whole input once as raw bytes (no UTF-8 decode, so a BOM and
//   every other byte survive untouched and line equality is byte equality).
// - Walk the buffer backwards line by line with lastIndexOf, so the first
//   time a line is met is its last occurrence: exactly the copy to keep.
// - Remember lines already met in a custom open-addressing hash table over
//   typed arrays. The hash mixes the line length with its bytes four at a
//   time; a hash hit is always verified byte for byte, so hash collisions
//   (the tests plant some) can never merge two different lines.
// - Kept line offsets are collected during the scan, then copied into one
//   output buffer back to front and written out in a single write.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const inputName = readdirSync("/input")[0];
const data = readFileSync("/input/" + inputName);
const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

// Hash table sized from the file size; it doubles if it ever gets half full.
let capacity = 1024;
while (capacity * 16 < data.length) capacity *= 2;
let starts = new Int32Array(capacity).fill(-1);
let lengths = new Int32Array(capacity);
let hashes = new Uint32Array(capacity);
let mask = capacity - 1;
let used = 0;

function grow(): void {
  const oldStarts = starts;
  const oldLengths = lengths;
  const oldHashes = hashes;
  capacity *= 2;
  mask = capacity - 1;
  starts = new Int32Array(capacity).fill(-1);
  lengths = new Int32Array(capacity);
  hashes = new Uint32Array(capacity);
  for (let i = 0; i < oldStarts.length; i++) {
    const start = oldStarts[i];
    if (start < 0) continue;
    let slot = oldHashes[i] & mask;
    while (starts[slot] >= 0) slot = (slot + 1) & mask;
    starts[slot] = start;
    lengths[slot] = oldLengths[i];
    hashes[slot] = oldHashes[i];
  }
}

// Returns true the first time a line is seen (its last occurrence).
function firstSeen(start: number, end: number): boolean {
  const length = end - start;
  let hash = (2166136261 ^ length) >>> 0;
  let i = start;
  const chunkEnd = end - 3;
  for (; i < chunkEnd; i += 4) {
    hash = Math.imul(hash ^ view.getUint32(i, true), 16777619);
  }
  for (; i < end; i++) {
    hash ^= data[i];
    hash = Math.imul(hash, 16777619);
  }
  hash >>>= 0;

  if (used * 2 > capacity) grow();

  let slot = hash & mask;
  for (;;) {
    const other = starts[slot];
    if (other < 0) {
      starts[slot] = start;
      lengths[slot] = length;
      hashes[slot] = hash;
      used++;
      return true;
    }
    if (hashes[slot] === hash && lengths[slot] === length) {
      let equal = true;
      let j = 0;
      const verifyEnd = length - 3;
      for (; j < verifyEnd; j += 4) {
        if (view.getUint32(other + j, true) !== view.getUint32(start + j, true)) {
          equal = false;
          break;
        }
      }
      if (equal) {
        for (; j < length; j++) {
          if (data[other + j] !== data[start + j]) {
            equal = false;
            break;
          }
        }
      }
      if (equal) return false;
    }
    slot = (slot + 1) & mask;
  }
}

// Scan backwards, remembering the offset of every line kept. The input
// buffer itself is never modified, so the offsets the hash table stores
// keep pointing at the exact bytes they were hashed from.
const kept: number[] = [];
let end = data.length - 1; // index of the final line feed
for (;;) {
  const start = data.lastIndexOf(10, end - 1) + 1;
  if (firstSeen(start, end)) kept.push(start, end + 1);
  if (start === 0) break;
  end = start - 1;
}

let total = 0;
for (let i = 0; i < kept.length; i += 2) total += kept[i + 1] - kept[i];
const output = Buffer.allocUnsafe(total);
let offset = total;
for (let i = 0; i < kept.length; i += 2) {
  const start = kept[i];
  const stop = kept[i + 1];
  offset -= stop - start;
  data.copy(output, offset, start, stop);
}

writeFileSync("/output/" + inputName.replace(/\.in$/, ".out"), output);
