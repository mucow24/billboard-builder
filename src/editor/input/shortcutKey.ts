/**
 * The key a keyboard shortcut is matched by, in lower case.
 *
 * On a layout whose letters are not Latin (Russian, Greek, Hebrew and the
 * like) the key of S types another letter, so the shortcut is found by the
 * key's position instead: `event.code` names it ("KeyS") whatever the layout.
 * A Latin layout keeps its own letters wherever they are (AZERTY's Z is
 * Ctrl+Z), and so does anything that is not a letter, such as Dvorak's
 * punctuation on the keys of Q, W and E. A letter typed with AltGr (Ctrl+Alt
 * on Windows) is a character, not a shortcut, and is left as it is.
 */
export function getShortcutKey(event: KeyboardEvent): string {
  const key = event.key.toLowerCase();
  if (/^[a-z]$/.test(key) || event.altKey || !/^\p{L}$/u.test(key)) {
    return key;
  }
  const position = /^Key([A-Z])$/.exec(event.code);
  return position ? position[1].toLowerCase() : key;
}
