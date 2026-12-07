const unicodeWhitespace = /\p{White_Space}/u;

// Match the API's Unicode White_Space boundaries, including NEL and excluding BOM.
export function trimUnicodeWhitespace(value: string) {
  let start = 0;
  let end = value.length;
  while (start < end && unicodeWhitespace.test(value.charAt(start))) start++;
  while (end > start && unicodeWhitespace.test(value.charAt(end - 1))) end--;
  return value.slice(start, end);
}
