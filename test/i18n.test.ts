import { describe, expect, it } from 'vitest';
import { LANGUAGES, pickLanguage } from '../src/i18n';

/** All texts with their path; text functions are called with recognisable sample values. */
function texts(o: object, path = ''): [string, string, number][] {
  return Object.entries(o).flatMap(([k, v]): [string, string, number][] => {
    const p = path ? `${path}.${k}` : k;
    if (typeof v === 'string') return [[p, v, 0]];
    if (typeof v === 'function') return [[p, (v as (...a: unknown[]) => string)(71, 83), v.length]];
    return texts(v as object, p);
  });
}

describe('Languages', () => {
  const german = texts(LANGUAGES.de);
  for (const [lang, messages] of Object.entries(LANGUAGES)) {
    it(`${lang}: all texts present, all values inserted`, () => {
      const own = texts(messages);
      expect(own.map(x => x[0])).toEqual(german.map(x => x[0]));
      own.forEach(([path, text], i) => {
        expect(text.trim(), path).not.toBe('');
        expect(text, path).not.toMatch(/undefined|NaN|\[object/);
        for (const value of ['71', '83']) expect(text.includes(value), `${path} with ${value}`).toBe(german[i][1].includes(value));
      });
    });
    if (lang !== 'de') it(`${lang}: contains no German leftovers`, () => {
      for (const [path, text] of texts(messages)) expect(text, path).not.toMatch(/[äß„]|(?<!\p{L})(und|nicht|wird|der|die|das|Einheit|Fahrt)(?!\p{L})/u);
    });
  }
  it('follows the device language, otherwise English', () => {
    expect(pickLanguage('auto', ['it-IT', 'de-DE'])).toEqual({ lang: 'it', locale: 'it-IT' });
    expect(pickLanguage('auto', ['pl-PL', 'fr-CA'])).toEqual({ lang: 'fr', locale: 'fr-CA' });
    expect(pickLanguage('auto', ['pl-PL'])).toEqual({ lang: 'en', locale: 'en-GB' });
    expect(pickLanguage('auto', [])).toEqual({ lang: 'en', locale: 'en-GB' });
  });
  it('the chosen language takes precedence', () => {
    expect(pickLanguage('es', ['de-AT'])).toEqual({ lang: 'es', locale: 'es' });
    expect(pickLanguage('de', ['en-US', 'de-AT'])).toEqual({ lang: 'de', locale: 'de-AT' });
  });
});
