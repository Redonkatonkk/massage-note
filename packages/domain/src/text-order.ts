/**
 * `localeCompare` without ICU where the result is known.
 *
 * The first collation an isolate runs costs about 5 ms of CPU (ICU collator setup), whatever the strings, and Cloudflare
 * starts Worker isolates often enough that this landed on a large share of requests (the Workers Free plan allows 10 ms).
 * Most comparisons here are of dates, ids, enum values and object keys made of ASCII letters, digits, spaces and common
 * punctuation, whose order under the default (root) collation is fixed: case-insensitive primary order first (space,
 * punctuation in CLDR order, digits, letters), then at the first case difference lowercase before uppercase. Those are
 * compared directly; every other string still goes to `localeCompare`, so each function returns the same sign as the
 * call it replaces.
 */

// Primary order of printable ASCII in the default (root) collation, which zh-CN shares for these characters: space,
// punctuation and symbols in CLDR order, digits, then letters with upper and lower case sharing a weight. Read from
// workerd's ICU; other characters use localeCompare.
const primaryOrder = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz";
const digitRank = primaryOrder.indexOf("0");
const ranks = new Int8Array(128).fill(-1);
for (let index = 0; index < primaryOrder.length; index += 1) {
  const code = primaryOrder.charCodeAt(index);
  ranks[code] = index;
  if (code >= 97 && code <= 122) ranks[code - 32] = index;
}

function sign(value: number) {
  return value < 0 ? -1 : value > 0 ? 1 : 0;
}

function codeUnitOrder(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function directlyComparable(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code > 126 || ranks[code] === -1) return false;
  }
  return true;
}

/** The sign of `left.localeCompare(right)`. */
export function compareText(left: string, right: string): number {
  if (left === right) return 0;
  if (!directlyComparable(left) || !directlyComparable(right))
    return sign(left.localeCompare(right));
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = ranks[left.charCodeAt(index)]! - ranks[right.charCodeAt(index)]!;
    if (difference) return sign(difference);
  }
  if (left.length !== right.length) return sign(left.length - right.length);
  // Same letters, different case: the first position that differs decides, lowercase first.
  for (let index = 0; index < length; index += 1) {
    const a = left.charCodeAt(index),
      b = right.charCodeAt(index);
    if (a !== b) return a > b ? -1 : 1;
  }
  return 0;
}

function isDigit(code: number) {
  return code >= 48 && code <= 57;
}

/** The sign of `left.localeCompare(right, "zh-CN", { numeric: true, sensitivity: "base" })`, as gift card serials sort. */
export function compareSerialNumbers(left: string, right: string): number {
  if (!directlyComparable(left) || !directlyComparable(right))
    return sign(left.localeCompare(right, "zh-CN", { numeric: true, sensitivity: "base" }));
  // Numeric collation weighs each run of digits as one number among the digits: leading zeros do not count and equal
  // values compare equal. Base sensitivity ignores case.
  let i = 0,
    j = 0;
  while (i < left.length && j < right.length) {
    const a = left.charCodeAt(i),
      b = right.charCodeAt(j);
    if (isDigit(a) && isDigit(b)) {
      let endA = i,
        endB = j;
      while (endA < left.length && isDigit(left.charCodeAt(endA))) endA += 1;
      while (endB < right.length && isDigit(right.charCodeAt(endB))) endB += 1;
      // ICU splits longer runs; leave those to it.
      if (endA - i > 200 || endB - j > 200)
        return sign(left.localeCompare(right, "zh-CN", { numeric: true, sensitivity: "base" }));
      while (i < endA - 1 && left.charCodeAt(i) === 48) i += 1;
      while (j < endB - 1 && right.charCodeAt(j) === 48) j += 1;
      const order =
        sign(endA - i - (endB - j)) || codeUnitOrder(left.slice(i, endA), right.slice(j, endB));
      if (order) return order;
      i = endA;
      j = endB;
      continue;
    }
    const difference = (isDigit(a) ? digitRank : ranks[a]!) - (isDigit(b) ? digitRank : ranks[b]!);
    if (difference) return sign(difference);
    i += 1;
    j += 1;
  }
  return sign(left.length - i - (right.length - j));
}
