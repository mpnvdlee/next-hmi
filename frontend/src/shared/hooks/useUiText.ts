import { useTranslationStore } from '@shared/store/translationStore';
import { intlLocale } from '@shared/utils/formatDate';

/**
 * `t(key)` for a built-in caption. Its English text is the key into the
 * project's dictionaries and comes back unchanged when no entry matches, so
 * changing a caption's wording orphans its translations. Re-renders the caller
 * on a language switch or a dictionary edit: `resolve` itself never changes.
 */
export function useUiText(): (key: string) => string {
  useTranslationStore((s) => s.activeLanguage);
  useTranslationStore((s) => s.translations);
  return useTranslationStore((s) => s.resolve);
}

/** The active language as a locale for `Intl` and `toLocale…String`; undefined, the browser's, when it is not one. */
export function useUiLocale(): string | undefined {
  return intlLocale(useTranslationStore((s) => s.activeLanguage));
}
