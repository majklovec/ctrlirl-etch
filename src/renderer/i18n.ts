import { createInstance } from 'i18next';
import en from './locales/en.json';
import cs from './locales/cs.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
  }
}

export const languages = [
  { code: 'en', name: 'English' },
  { code: 'cs', name: 'Čeština' },
] as const;

type Language = (typeof languages)[number]['code'];

const resources = {
  en: { translation: en },
  cs: { translation: cs },
} satisfies Record<Language, { translation: typeof en }>;

const fallbackLanguage = 'en';
const storageKey = 'ctrlirl-etch.language';

export const i18n = createInstance();

function supportedLanguage(locale: string): Language | undefined {
  const primary = locale.toLowerCase().split('-')[0];
  return languages.find(({ code }) => code === primary)?.code;
}

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved !== null) {
      const language = supportedLanguage(saved);
      if (language) return language;
    }
  } catch (error) {
    console.warn('Could not read the saved language preference', error);
  }

  for (const locale of navigator.languages) {
    const language = supportedLanguage(locale);
    if (language) return language;
  }
  return fallbackLanguage;
}

export async function initLocalization(): Promise<void> {
  await i18n.init({
    resources,
    lng: initialLanguage(),
    supportedLngs: languages.map(({ code }) => code),
    fallbackLng: fallbackLanguage,
    // Translations are rendered as Mithril text nodes, not HTML.
    interpolation: { escapeValue: false },
  });
}

export async function selectLanguage(value: string): Promise<void> {
  const language = languages.find(({ code }) => code === value);
  if (!language) {
    console.warn('Unsupported language selection', value);
    return;
  }

  await i18n.changeLanguage(language.code);
  try {
    localStorage.setItem(storageKey, language.code);
  } catch (error) {
    console.warn('Could not save the language preference', error);
  }
}
