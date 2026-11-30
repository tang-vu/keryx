/** In Unicode mode a valid surrogate pair is one code point above this range. */
const loneSurrogate = /[\uD800-\uDFFF]/u;

export function isWellFormedUtf16(value: string): boolean {
  return !loneSurrogate.test(value);
}
