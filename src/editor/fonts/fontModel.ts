import type { DocumentFontReference, UploadedFont } from '../document/documentTypes';
import type { ParsedFontMetadata } from '../document/fontEntries';

export interface PersistedUploadedFont extends UploadedFont {
  bytes: ArrayBuffer;
  kind: 'uploaded';
}

const WEIGHT_TOKENS = new Set(['bold']);
// A word that turns the "Bold" after it into another weight: "SemiBold", "Extra Bold".
const BOLD_MODIFIER_TOKENS = new Set(['semi', 'demi', 'extra', 'ultra']);
const ITALIC_TOKENS = new Set(['italic', 'oblique']);
const NORMAL_TOKENS = new Set(['regular', 'book']);
// A word that is as often part of a family name ("Times New Roman") as a
// style: it only counts after the one hyphen or underscore of the
// "Family-Style" form, as in "Palatino-Roman". "Times-New-Roman" has two.
const AMBIGUOUS_NORMAL_TOKENS = new Set(['roman']);

interface FontNameToken {
  text: string;
  /** Joined to the word before it by a hyphen, an underscore or a change of case ("SemiBold"). */
  attached: boolean;
  /** Set off from the word before it by the first hyphen or underscore of the name, and no other. */
  dashed: boolean;
}

function splitFontTokens(fileName: string): FontNameToken[] {
  const name = fileName.replace(/\.[^.]+$/, '');
  const tokens: FontNameToken[] = [];
  let previousEnd = 0;
  let dashSeen = false;
  // Letters and digits of every script: a file name is not always ASCII.
  for (const word of name.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    const dashed = /[-_]/.test(name.slice(previousEnd, word.index));
    const firstDash = dashed && !dashSeen;
    dashSeen ||= dashed;
    previousEnd = word.index + word[0].length;
    word[0].split(/(?<=\p{Ll})(?=\p{Lu})/u).forEach((text, index) => {
      tokens.push({
        text,
        attached: index > 0 || dashed,
        dashed: index === 0 && firstDash,
      });
    });
  }
  return tokens;
}

function isStyleWord(token: FontNameToken): boolean {
  const lower = token.text.toLowerCase();
  if (AMBIGUOUS_NORMAL_TOKENS.has(lower)) {
    return token.dashed;
  }
  return WEIGHT_TOKENS.has(lower) || ITALIC_TOKENS.has(lower) || NORMAL_TOKENS.has(lower);
}

export function parseFontSourceName(fileName: string): ParsedFontMetadata {
  const tokens = splitFontTokens(fileName);
  let style: UploadedFont['style'] = 'normal';
  let weight: UploadedFont['weight'] = '400';
  const familyTokens: string[] = [];

  // A style word is part of the name unless it ends the name ("Acme Sans Bold
  // Italic") or is joined to the word before it ("Acme-Bold", "AcmeBold"): the
  // "Bold" of "Bold Barlow" is a word of the family.
  let styleStart = tokens.length;
  while (styleStart > 0 && isStyleWord(tokens[styleStart - 1])) {
    styleStart -= 1;
  }

  tokens.forEach((token, index) => {
    if (!isStyleWord(token) || (!token.attached && index < styleStart)) {
      familyTokens.push(token.text);
      return;
    }
    const lower = token.text.toLowerCase();
    if (WEIGHT_TOKENS.has(lower)) {
      const modifier = familyTokens.at(-1);
      if (modifier && BOLD_MODIFIER_TOKENS.has(modifier.toLowerCase())) {
        // Not the bold of the family but a weight of its own, which the editor
        // lists as a separate regular-weight entry: the two tokens go back
        // together as one word of the name ("Roboto SemiBold").
        familyTokens[familyTokens.length - 1] = modifier + token.text;
        return;
      }
      weight = '700';
    } else if (ITALIC_TOKENS.has(lower)) {
      style = 'italic';
    }
    // A word for the regular weight changes nothing.
  });

  return {
    family: familyTokens.join(' ').trim() || 'Uploaded Font',
    sourceName: fileName,
    weight,
    style,
  };
}

export function toFontReference(font: UploadedFont): DocumentFontReference {
  return {
    family: font.family,
    sourceName: font.sourceName,
    kind: font.kind,
  };
}
