/* ===== TEXT FOR THE SCREEN ===== Names and addresses come from the data loads in capitals ("JASON SKLAR",
 * "362 MOUNT HOLYOKE AVE"). These only change how they are shown: the stored data stays as it came. */
const KEEP = new Set(['LLC', 'LLP', 'LP', 'INC', 'PLC', 'USA', 'US', 'II', 'III', 'IV', 'NE', 'NW', 'SE', 'SW', 'PO', 'PCH', 'TR', 'AB', 'AM', 'PM']);
const word = (w: string) => {
  if (KEEP.has(w.replace(/[.,]/g, ''))) return w;
  if (/^\d/.test(w)) return /^\d+(ST|ND|RD|TH)\b/.test(w) ? w.toLowerCase() : w; // "1ST", but "12B"
  const t = w.toLowerCase().replace(/(^|[-'’/&.(])([a-zà-ÿ])/g, (_, a, b) => a + b.toUpperCase()).replace(/(['’])S\b/, '$1s');
  return t.replace(/^Mc([a-z])/, (_, c) => 'Mc' + c.toUpperCase());
};
/** A name or address in title case, when it is written all in capitals; otherwise as it is. */
export const nice = (s: string) => /[a-zà-ÿ]/.test(s) || !/[A-ZÀ-Þ]{2}/.test(s) ? s : s.split(' ').map(word).join(' ');
/** The same for the names and addresses inside a sentence: two or more words in capitals together. */
export const tidy = (s: string) => s.replace(/(?<![:\w])(?:[A-ZÀ-Þ0-9][A-ZÀ-Þ0-9'’.&-]*\s+)+[A-ZÀ-Þ][A-ZÀ-Þ'’.&-]+(?![a-zà-ÿ])/g, m => nice(m));
