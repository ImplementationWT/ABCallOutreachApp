/* Andrew's feedback of December 17: log a text (Text Sent), and the property in Google Maps. */
import { beforeEach, describe, expect, it } from 'vitest';
import { C, CALLS, P, TODAY, appCallSource, callsOn, dailyReport, effectsOf, mOf, mapUrl, saveOutcome, setToday } from '../../lib/domain';
import { DAY0, ct, load, prop, started } from '../sprint18/fixture';

beforeEach(() => {
  setToday(DAY0);
  load({ props: [prop('P-1', 'pp', { addr: '801 ALMA REAL DR', city: 'LOS ANGELES', zip: '90272' } as never), prop('P-2', 'pp', { addr: '' })], contacts: [ct('C-1', 'P-1', { att: 2 }), ct('C-2', 'P-1')], workdays: started() });
});

describe('Text Sent', () => {
  it('stays in the history and is not a call or an attempt', () => {
    const calls = mOf(callsOn('may', TODAY)).calls, rep = dailyReport(appCallSource, TODAY).team.m.calls, log = CALLS.length;
    saveOutcome('C-1', 'may', 'Text Sent', 'Sent my number');
    expect(CALLS.length).toBe(log + 1);
    expect(CALLS[log]).toMatchObject({ ct: 'C-1', out: 'Text Sent', note: 'Sent my number' });
    expect(mOf(callsOn('may', TODAY)).calls).toBe(calls);
    expect(dailyReport(appCallSource, TODAY).team.m.calls).toBe(rep);
    expect(C('C-1').att).toBe(2);
    saveOutcome('C-2', 'may', 'Left VM', '');
    expect(mOf(callsOn('may', TODAY)).calls).toBe(calls + 1);
  });
  it('comes back in 3 business days, to any rep, and leaves the number as it was', () => {
    expect(effectsOf(C('C-1'), 'Text Sent').join('\n')).toContain('not counted as a call or an attempt');
    saveOutcome('C-1', 'may', 'Text Sent', '');
    expect(C('C-1').nextAt).toBe('2026-11-05');
    expect(C('C-1').phones[0].st).toBe('untested');
  });
});

describe('Google Maps', () => {
  it('opens the address in satellite view; no link without an address', () => {
    expect(mapUrl(P('P-1'))).toBe('https://www.google.com/maps/place/801%20Alma%20Real%20Dr%2C%20Los%20Angeles%2C%20CA%2090272/data=!3m1!1e3');
    expect(mapUrl(P('P-2'))).toBeNull();
  });
});
