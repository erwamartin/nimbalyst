// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { readNewlineDelimited } from '../../../../../core/readNewlineDelimited';
import { JsonRpcClient } from '../jsonRpcClient';

// `slow` writes one byte at a time so multi-byte characters straddle chunks.
const ECHO_SERVER = `
  require('readline').createInterface({ input: process.stdin }).on('line', async (line) => {
    const { id, params } = JSON.parse(line);
    const text = String.fromCodePoint(...params.codePoints);
    const bytes = Buffer.from(JSON.stringify({ id, result: { text } }) + params.ending);
    if (!params.slow) { process.stdout.write(bytes); }
    else for (const byte of bytes) {
      await new Promise((done) => process.stdout.write(Buffer.from([byte]), done));
      await new Promise(setImmediate);
    }
  });
`;

const SEPARATORS = 'before\u2028middle\u2029after \u{1F600}';

describe('JsonRpcClient framing', () => {
  it.each([
    { name: 'in one chunk', ending: '\n', slow: false },
    { name: 'split across chunks', ending: '\n', slow: true },
    { name: 'with CRLF endings', ending: '\r\n', slow: false },
  ])('keeps Unicode line separators inside a message $name', async ({ ending, slow }) => {
    const child = spawn(process.execPath, ['-e', ECHO_SERVER], {
      stdio: ['pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams;
    const warn = vi.fn();
    const client = new JsonRpcClient(child, { defaultTimeoutMs: 10_000, logger: { warn } });
    try {
      const codePoints = Array.from(SEPARATORS, (char) => char.codePointAt(0));
      const result = await client.request('echo', { codePoints, ending, slow });
      expect(result).toEqual({ text: SEPARATORS });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      client.close();
      child.kill();
    }
  }, 15_000);

  it('delivers a last line that has no newline', async () => {
    const stream = new PassThrough();
    const lines: string[] = [];
    readNewlineDelimited(stream, (line) => lines.push(line));
    const ended = new Promise((resolve) => stream.once('end', resolve));
    stream.end('first\n\nlast');
    await ended;
    expect(lines).toEqual(['first', '', 'last']);
  });
});
