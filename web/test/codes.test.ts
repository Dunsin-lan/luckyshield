import { describe, expect, it } from 'vitest';

import { cardAddress, cardLink, newCode, newCodes, readCode, showCode } from '../src/codes';

describe('the secret codes', () => {
  it('have 16 letters, and none that people mix up', () => {
    const letters = new Set(Array.from({ length: 500 }, newCode).join(''));
    expect(newCode()).toHaveLength(16);
    expect([...letters].sort().join('')).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
  });

  it('are all different', () => {
    expect(new Set(newCodes(500)).size).toBe(500);
  });

  it('can be typed in small letters, with or without spaces, and with O for 0', () => {
    expect(showCode('K7QM2XPA9TRDW401')).toBe('K7QM 2XPA 9TRD W401');
    for (const typed of ['K7QM 2XPA 9TRD W401', 'k7qm2xpa9trdw4oi', ' K7QM-2XPA-9TRD-W4OL '])
      expect(readCode(typed)).toBe('K7QM2XPA9TRDW401');
  });

  it('that are too short, too long or have a wrong letter are refused', () => {
    for (const typed of [
      '',
      'K7QM 2XPA 9TRD W40',
      'K7QM 2XPA 9TRD W4012',
      'K7QM 2XPA 9TRD W40U',
      'K7QM 2XPA 9TRD W40!',
    ])
      expect(readCode(typed)).toBeNull();
  });

  it('always give the same address, also in a later version', () => {
    // If this changes, cards that were already printed stop working.
    expect(cardAddress('K7QM2XPA9TRDW401')).toMatchInlineSnapshot(`"0x7475a2091A6A9FF534137e7c43fAF8bA11B6CdF5"`);
    expect(cardAddress('K7QM2XPA9TRDW402')).not.toBe(cardAddress('K7QM2XPA9TRDW401'));
  });

  it('stand behind the # in the link, so the website never receives them', () => {
    const { pathname, search, hash } = new URL(cardLink('https://example.org', '12', 'K7QM2XPA9TRDW401'));
    expect([pathname, search, hash]).toEqual(['/card', '', '#12.K7QM2XPA9TRDW401']);
  });
});
