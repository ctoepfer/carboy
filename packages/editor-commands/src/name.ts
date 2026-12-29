/**
 * Whether text holds a control character (Unicode Cc: U+0000 to U+001F and
 * U+007F to U+009F), which a new recipe name may not. This is a rule for
 * edits, not for reading: names stored before it stay valid.
 */
export function hasControlCharacter(text: string): boolean {
  return /\p{Cc}/u.test(text);
}
