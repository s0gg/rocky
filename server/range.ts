/**
 * The bytes a `Range` header asks for, as inclusive offsets into a file of `size`
 * bytes. Null means the header is missing or not understood, which lets the
 * whole file be sent; only a single range is understood.
 */
export function byteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const [first, last] = [match[1] ? Number(match[1]) : null, match[2] ? Number(match[2]) : null];

  if (first === null) {
    // The last bytes of the file.
    if (last === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - last!), end: size - 1 };
  }
  if (last !== null && last < first) return null;
  if (first >= size) return "unsatisfiable";
  return { start: first, end: Math.min(last ?? size - 1, size - 1) };
}
