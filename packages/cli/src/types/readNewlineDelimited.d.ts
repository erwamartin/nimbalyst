import type { Readable } from 'node:stream';

/**
 * Types for `@nimbalyst/runtime/core/readNewlineDelimited`, the app's line reader.
 * Wired like pageMarkSyntax.d.ts. Keep this a subset of that file's exports.
 */
export function readNewlineDelimited(stream: Readable, onLine: (line: string) => void, onEnd?: () => void): void;
