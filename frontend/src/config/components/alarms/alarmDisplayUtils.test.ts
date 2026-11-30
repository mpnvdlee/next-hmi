import { describe, expect, it, afterEach } from 'vitest';
import { useTranslationStore } from '@shared/store/translationStore';
import { resolveAlarmImage, resolveAlarmString } from './alarmDisplayUtils';

const original = useTranslationStore.getState();

afterEach(() => {
  useTranslationStore.setState(original, true);
});

function seedDictionary(activeLanguage: string) {
  useTranslationStore.setState({
    languages: [{ code: 'en-EN' }, { code: 'de-DE' }],
    translations: { Measurement: { 'en-EN': 'Measurement', 'de-DE': 'Messung' } },
    activeLanguage,
  });
}

describe('resolveAlarmString', () => {
  it('resolves a $loc alarm title against the dictionary', () => {
    seedDictionary('de-DE');
    expect(resolveAlarmString({ $loc: 'Measurement' })).toBe('Messung');
  });

  it('renders the key in the base language, where keys are the text', () => {
    seedDictionary('en-EN');
    expect(resolveAlarmString({ $loc: 'Measurement' })).toBe('Measurement');
  });

  it('falls back to the key when the dictionary has no entry', () => {
    seedDictionary('de-DE');
    expect(resolveAlarmString({ $loc: 'alarm.unknown' })).toBe('alarm.unknown');
  });

  it('passes plain and $static titles through untouched', () => {
    seedDictionary('de-DE');
    expect(resolveAlarmString('Tank B level low')).toBe('Tank B level low');
    expect(resolveAlarmString({ $static: 'Tank B level low' })).toBe('Tank B level low');
  });

  it('yields an empty string for an unset title', () => {
    seedDictionary('de-DE');
    expect(resolveAlarmString(undefined)).toBe('');
  });
});

describe('resolveAlarmImage', () => {
  it('puts a bare filename under images/', () => {
    expect(resolveAlarmImage('boiler.png')).toBe('/assets/images/boiler.png');
    expect(resolveAlarmImage({ $static: 'boiler.png' })).toBe('/assets/images/boiler.png');
  });

  it('keeps a path already rooted at an asset folder, like the live dialog', () => {
    expect(resolveAlarmImage('images/boiler.png')).toBe('/assets/images/boiler.png');
    expect(resolveAlarmImage({ $static: { path: 'icons/warn.svg' } })).toBe(
      '/assets/icons/warn.svg',
    );
  });

  it('passes an absolute URL through', () => {
    expect(resolveAlarmImage('https://example.com/a.png')).toBe('https://example.com/a.png');
  });

  it('returns an empty string when no image is set', () => {
    expect(resolveAlarmImage(undefined)).toBe('');
    expect(resolveAlarmImage('')).toBe('');
    expect(resolveAlarmImage({ $static: '' })).toBe('');
  });
});
