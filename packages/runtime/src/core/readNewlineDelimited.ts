import type { Readable } from 'node:stream';

/**
 * Calls `onLine` for each `\n`-terminated line and for an unterminated last line, then `onEnd`.
 * Node's readline also splits on U+2028 and U+2029, which JSON strings may contain raw.
 */
export function readNewlineDelimited(stream: Readable, onLine: (line: string) => void, onEnd?: () => void): void {
  let fragments: string[] = [];
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    let offset = 0;
    for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', offset)) {
      fragments.push(chunk.slice(offset, end));
      const line = fragments.join('');
      fragments = [];
      offset = end + 1;
      onLine(line);
    }
    if (offset < chunk.length) fragments.push(chunk.slice(offset));
  });
  stream.on('end', () => {
    if (fragments.length > 0) onLine(fragments.join(''));
    fragments = [];
    onEnd?.();
  });
}
