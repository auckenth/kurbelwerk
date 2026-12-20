import { settings } from '../services/settings';
import { de, Messages } from './de';
import { en } from './en';
import { es } from './es';
import { fr } from './fr';
import { it } from './it';

export const LANGUAGES = { de, en, it, es, fr } satisfies Record<string, Messages>;
export type Lang = keyof typeof LANGUAGES;
/** Each language in its own name */
export const LANGUAGE_NAMES: Record<Lang, string> = { de: 'Deutsch', en: 'English', it: 'Italiano', es: 'Español', fr: 'Français' };

const isLang = (s: string): s is Lang => Object.hasOwn(LANGUAGES, s);
const device = (): readonly string[] => (typeof navigator === 'undefined' ? [] : navigator.languages ?? []);

/** First supported device language, otherwise English */
export function pickLanguage(chosen: string, preferred: readonly string[]): { lang: Lang; locale: string } {
  const base = (tag: string) => tag.toLowerCase().split('-')[0];
  const lang = isLang(chosen) ? chosen : preferred.map(base).find(isLang) ?? 'en';
  // The device region determines how dates and times are written.
  return { lang, locale: preferred.find(tag => base(tag) === lang) ?? (lang === 'en' ? 'en-GB' : lang) };
}

/** Texts in the current language. Read them when rendering, never store them in constants. */
export let T: Messages = en;
export let locale = 'en-GB';

export function applyLanguage() {
  const p = pickLanguage(settings.language, device());
  T = LANGUAGES[p.lang];
  locale = p.locale;
  if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = p.lang;
}
applyLanguage();
