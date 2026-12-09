import fs from 'node:fs';

const BLOCK_LEN = 64;
const CHUNK_LEN = 1024;

const CHUNK_START = 1 << 0;
const CHUNK_END = 1 << 1;
const PARENT = 1 << 2;
const ROOT = 1 << 3;

const IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const MSG_PERMUTATION = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function g(state: Uint32Array, a: number, b: number, c: number, d: number, mx: number, my: number): void {
  state[a] = (state[a] + state[b] + mx) | 0;
  state[d] = rotr32(state[d] ^ state[a], 16);
  state[c] = (state[c] + state[d]) | 0;
  state[b] = rotr32(state[b] ^ state[c], 12);
  state[a] = (state[a] + state[b] + my) | 0;
  state[d] = rotr32(state[d] ^ state[a], 8);
  state[c] = (state[c] + state[d]) | 0;
  state[b] = rotr32(state[b] ^ state[c], 7);
}

function round(state: Uint32Array, m: Uint32Array): void {
  g(state, 0, 4, 8, 12, m[0], m[1]);
  g(state, 1, 5, 9, 13, m[2], m[3]);
  g(state, 2, 6, 10, 14, m[4], m[5]);
  g(state, 3, 7, 11, 15, m[6], m[7]);
  g(state, 0, 5, 10, 15, m[8], m[9]);
  g(state, 1, 6, 11, 12, m[10], m[11]);
  g(state, 2, 7, 8, 13, m[12], m[13]);
  g(state, 3, 4, 9, 14, m[14], m[15]);
}

function permute(m: Uint32Array): Uint32Array {
  const out = new Uint32Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = m[MSG_PERMUTATION[i]];
  }
  return out;
}

function compress(
  cv: Uint32Array,
  blockWords: Uint32Array,
  counter: bigint,
  blockLen: number,
  flags: number
): Uint32Array {
  const state = new Uint32Array([
    cv[0], cv[1], cv[2], cv[3],
    cv[4], cv[5], cv[6], cv[7],
    IV[0], IV[1], IV[2], IV[3],
    Number(counter & 0xffffffffn),
    Number((counter >> 32n) & 0xffffffffn),
    blockLen,
    flags,
  ]);

  let m = blockWords;
  round(state, m); m = permute(m);
  round(state, m); m = permute(m);
  round(state, m); m = permute(m);
  round(state, m); m = permute(m);
  round(state, m); m = permute(m);
  round(state, m); m = permute(m);
  round(state, m);

  for (let i = 0; i < 8; i++) {
    state[i] ^= state[i + 8];
    state[i + 8] ^= cv[i];
  }
  return state;
}

function wordsFromLittleEndianBytes(bytes: Uint8Array): Uint32Array {
  const words = new Uint32Array(16);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fullWords = Math.floor(bytes.byteLength / 4);
  for (let i = 0; i < fullWords && i < 16; i++) {
    words[i] = view.getUint32(i * 4, true);
  }
  return words;
}

interface OutputNode {
  inputCv: Uint32Array;
  blockWords: Uint32Array;
  counter: bigint;
  blockLen: number;
  flags: number;
}

function outputChainingValue(node: OutputNode): Uint32Array {
  return compress(node.inputCv, node.blockWords, node.counter, node.blockLen, node.flags).subarray(0, 8);
}

function outputRootBytes(node: OutputNode): Uint8Array {
  const words = compress(node.inputCv, node.blockWords, 0n, node.blockLen, node.flags | ROOT);
  const out = new Uint8Array(32);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) {
    view.setUint32(i * 4, words[i], true);
  }
  return out;
}

function parentOutput(leftCv: Uint32Array, rightCv: Uint32Array): OutputNode {
  const blockWords = new Uint32Array(16);
  blockWords.set(leftCv, 0);
  blockWords.set(rightCv, 8);
  return {
    inputCv: IV,
    blockWords,
    counter: 0n,
    blockLen: BLOCK_LEN,
    flags: PARENT,
  };
}

class ChunkState {
  cv: Uint32Array = new Uint32Array(IV);
  chunkCounter: bigint;
  block = new Uint8Array(BLOCK_LEN);
  blockLen = 0;
  blocksCompressed = 0;

  constructor(chunkCounter: bigint) {
    this.chunkCounter = chunkCounter;
  }

  len(): number {
    return BLOCK_LEN * this.blocksCompressed + this.blockLen;
  }

  startFlag(): number {
    return this.blocksCompressed === 0 ? CHUNK_START : 0;
  }

  update(input: Uint8Array): void {
    let offset = 0;
    while (offset < input.length) {
      if (this.blockLen === BLOCK_LEN) {
        const words = wordsFromLittleEndianBytes(this.block);
        this.cv = compress(this.cv, words, this.chunkCounter, BLOCK_LEN, this.startFlag()).subarray(0, 8);
        this.blocksCompressed += 1;
        this.block.fill(0);
        this.blockLen = 0;
      }
      const want = BLOCK_LEN - this.blockLen;
      const take = Math.min(want, input.length - offset);
      this.block.set(input.subarray(offset, offset + take), this.blockLen);
      this.blockLen += take;
      offset += take;
    }
  }

  output(): OutputNode {
    const padded = new Uint8Array(BLOCK_LEN);
    padded.set(this.block.subarray(0, this.blockLen), 0);
    return {
      inputCv: this.cv,
      blockWords: wordsFromLittleEndianBytes(padded),
      counter: this.chunkCounter,
      blockLen: this.blockLen,
      flags: this.startFlag() | CHUNK_END,
    };
  }
}

/**
 * Standard zero-dependency streaming BLAKE3-256 hasher.
 */
export class Blake3Hasher {
  private chunkState = new ChunkState(0n);
  private readonly cvStack: Uint32Array[] = [];

  private addChunkChainingValue(newCv: Uint32Array, totalChunks: bigint): void {
    let cv = newCv;
    let count = totalChunks;
    while ((count & 1n) === 0n) {
      const left = this.cvStack.pop()!;
      cv = outputChainingValue(parentOutput(left, cv));
      count >>= 1n;
    }
    this.cvStack.push(cv);
  }

  update(input: Uint8Array): this {
    let offset = 0;
    while (offset < input.length) {
      if (this.chunkState.len() === CHUNK_LEN) {
        const chunkCv = outputChainingValue(this.chunkState.output());
        const totalChunks = this.chunkState.chunkCounter + 1n;
        this.addChunkChainingValue(chunkCv, totalChunks);
        this.chunkState = new ChunkState(totalChunks);
      }
      const want = CHUNK_LEN - this.chunkState.len();
      const take = Math.min(want, input.length - offset);
      this.chunkState.update(input.subarray(offset, offset + take));
      offset += take;
    }
    return this;
  }

  digest(): Uint8Array {
    let output = this.chunkState.output();
    let parentNodesRemaining = this.cvStack.length;
    while (parentNodesRemaining > 0) {
      parentNodesRemaining -= 1;
      output = parentOutput(this.cvStack[parentNodesRemaining], outputChainingValue(output));
    }
    return outputRootBytes(output);
  }

  digestHex(): string {
    const bytes = this.digest();
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
}

export function createBlake3(): Blake3Hasher {
  return new Blake3Hasher();
}

export function blake3Hex(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return createBlake3().update(bytes).digestHex();
}

export interface HashFileOptions {
  signal?: AbortSignal;
  chunkBytes?: number;
}

/**
 * Streams a file in chunks and returns its BLAKE3-256 hex digest.
 * Checks `signal.aborted` between chunks so large files can be cancelled mid-read.
 */
export async function hashFileBlake3(
  filePath: string,
  options: HashFileOptions = {}
): Promise<string> {
  const chunkBytes = Math.max(4096, options.chunkBytes ?? 1024 * 1024);
  const hasher = createBlake3();
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(chunkBytes);
    while (true) {
      if (options.signal?.aborted) {
        const err = new Error('Operation cancelled');
        err.name = 'AbortError';
        throw err;
      }
      const { bytesRead } = await handle.read(buf, 0, chunkBytes, null);
      if (bytesRead === 0) break;
      hasher.update(buf.subarray(0, bytesRead));
    }
    return hasher.digestHex();
  } finally {
    await handle.close();
  }
}
