/* feat/ui-polish: names and addresses in title case, only on the screen. */
import { describe, expect, it } from 'vitest';
import { nice, tidy } from '../../lib/domain';

describe('names and addresses on the screen', () => {
  it.each([
    ['JASON SKLAR', 'Jason Sklar'], ['362 MOUNT HOLYOKE AVE', '362 Mount Holyoke Ave'], ["MARY O'BRIEN-SMITH", "Mary O'Brien-Smith"], ['RONALD MCDONALD III', 'Ronald McDonald III'],
    ['SKLAR FAMILY TRUST', 'Sklar Family Trust'], ['PACIFIC HOLDINGS LLC', 'Pacific Holdings LLC'], ['1ST ST APT 12B', '1st St Apt 12B'], ['JOE & ANN LEE', 'Joe & Ann Lee'], ["OWNER'S HOUSE", "Owner's House"],
    ['MUÑOZ ÁLVAREZ', 'Muñoz Álvarez'], ['', ''],
  ])('%s', (a, b) => expect(nice(a)).toBe(b));
  it('what is already written with lower case stays as it is', () => {
    for (const s of ['Jason de la Cruz', '905 Arbolada Way', 'McAllister', 'P-1']) expect(nice(s)).toBe(s);
  });
  it('inside a sentence, only the names and addresses', () => {
    expect(tidy('JASON SKLAR said Not Interested')).toBe('Jason Sklar said Not Interested');
    expect(tidy('Handed to sales for 362 MOUNT HOLYOKE AVE')).toBe('Handed to sales for 362 Mount Holyoke Ave');
    for (const s of ['Hand-off to AB sales: a Potential Lead', 'Back in the pool on Wed, Nov 4 (3 business days), any rep', 'On hold: 6 attempts (max 6)', 'Comes back to you on Tue, Nov 3 at 10:30 AM', 'Next call goes to (310) 555-0142 on Tue']) expect(tidy(s)).toBe(s);
  });
});
