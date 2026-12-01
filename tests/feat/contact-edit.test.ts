/* feat/contacts-filters-record: a contact is edited from its modal (Properties → Contacts).
 * The person changes on every property it owns; the outreach state of each property does not. */
import { beforeEach, describe, expect, it } from 'vitest';
import { C, applyContactEdit, ctModal, fmtPhone, nameParts, setToday, slotsOf, toDocs } from '../../lib/domain';
import { DAY0, ct, load, prop } from '../sprint18/fixture';

beforeEach(() => {
  setToday(DAY0);
  load({
    props: [prop('P-1', 'pp'), prop('P-2', 'pp')],
    contacts: [ct('C-1', 'P-1', { n: 'ROBERT ASSIL', firstName: 'ROBERT', lastName: 'ASSIL', props: ['P-1', 'P-2'], out: 'Voicemail', att: 2 }), ct('C-2', 'P-1', { n: 'Mary Ann Lee' })],
  });
});
const edit = (k: string, o: Partial<ReturnType<typeof ctModal>> = {}) => ({ ...ctModal(C(k)), ...o });

describe('contact edit', () => {
  it('the modal starts from the person: first and last name from the load, or the name split', () => {
    expect(nameParts(C('C-1'))).toEqual(['ROBERT', 'ASSIL']);
    expect(nameParts(C('C-2'))).toEqual(['Mary', 'Ann Lee']);
    // Opened from the second property, it is still the person's document
    expect(ctModal(C('C-1@P-2')).ct).toBe('C-1');
  });
  it('writes name, role, email and phones to every property of the owner, and keeps each one\'s outreach state', () => {
    const m = edit('C-1', { fn: 'Robert', ln: 'Assil', role: 'Other', other: 'Trustee', email: 'r@x.com' });
    m.phones.push({ id: 9, n: '1 424 555 0199', st: 'ok' });
    expect(applyContactEdit('C-1', m)).toMatchObject({ n: 'Robert Assil' });
    for (const s of slotsOf(C('C-1'))) expect(s).toMatchObject({ n: 'Robert Assil', firstName: 'Robert', lastName: 'Assil', role: 'Other', other: 'Trustee', email: 'r@x.com' });
    expect(C('C-1@P-2').phones.map(p => p.n)).toEqual(['(310) 555-1000', '(424) 555-0199']);
    expect(C('C-1')).toMatchObject({ out: 'Voicemail', att: 2 });
    // Saved as one document with its phones
    const d = toDocs();
    expect(d.contacts.find(x => x._id === 'C-1')).toMatchObject({ n: 'Robert Assil', role: 'Other', other: 'Trustee' });
    expect(d.phone_numbers.filter(x => x.ct === 'C-1').map(x => x.n)).toEqual(['(310) 555-1000', '(424) 555-0199']);
  });
  it('removes a phone and changes its status', () => {
    const m = edit('C-1');
    m.phones = [{ id: 1, n: '(310) 555-2222', st: 'bad' }];
    applyContactEdit('C-1', m);
    expect(C('C-1').phones).toEqual([{ n: '(310) 555-2222', st: 'bad' }]);
  });
  it('rejects what cannot be saved, and leaves the contact as it was', () => {
    expect(applyContactEdit('C-1', edit('C-1', { fn: ' ', ln: '' }))).toBe('The contact needs a name');
    expect(applyContactEdit('C-1', edit('C-1', { email: 'not-an-email' }))).toBe('not-an-email is not a valid email');
    const m = edit('C-1'); m.phones.push({ id: 5, n: '555-12', st: 'untested' });
    expect(applyContactEdit('C-1', m)).toBe('555-12 is not a valid phone number');
    expect(C('C-1')).toMatchObject({ n: 'ROBERT ASSIL', email: '' });
    expect(C('C-1').phones).toHaveLength(1);
  });
  it('a number that was not changed is kept as loaded, even if it cannot be dialed', () => {
    C('C-1').phones[0].n = '555-0000';
    const m = edit('C-1', { email: 'r@x.com' });
    expect(applyContactEdit('C-1', m)).not.toBeTypeOf('string');
    expect(C('C-1').phones[0].n).toBe('555-0000');
  });
  it('formats phones the way the app stores them; duplicates are kept once', () => {
    expect(fmtPhone('3105550143')).toBe('(310) 555-0143');
    expect(fmtPhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(fmtPhone('123')).toBeNull();
    const m = edit('C-2'); m.phones.push({ id: 3, n: '310-555-1001', st: 'untested' });
    applyContactEdit('C-2', m);
    expect(C('C-2').phones).toHaveLength(1);
  });
});
