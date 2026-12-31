import { describe, expect, it } from 'vitest';
import { GENERAL_PRIVACY_TEXT, WEATHER_PRIVACY_TEXT } from './privacy-text.js';

describe('WEATHER_PRIVACY_TEXT (T048)', () => {
  it('has non-empty string fields', () => {
    for (const k of ['sent', 'deviceLocation', 'storage', 'attribution'] as const) {
      expect(typeof WEATHER_PRIVACY_TEXT[k]).toBe('string');
      expect(WEATHER_PRIVACY_TEXT[k].length).toBeGreaterThan(0);
    }
  });

  it('states what is sent, what is not, and how location is handled', () => {
    expect(WEATHER_PRIVACY_TEXT.sent).toContain('two-decimal');
    expect(WEATHER_PRIVACY_TEXT.sent).toContain('No account or personal data');
    expect(WEATHER_PRIVACY_TEXT.deviceLocation).toContain('once');
    expect(WEATHER_PRIVACY_TEXT.deviceLocation).toContain('rounded');
    expect(WEATHER_PRIVACY_TEXT.storage).toContain('never stored');
    expect(WEATHER_PRIVACY_TEXT.storage).toContain('approximate');
    expect(WEATHER_PRIVACY_TEXT.storage).toContain('always confirmed by you');
  });

  it('cites Open-Meteo.com under CC-BY 4.0', () => {
    expect(WEATHER_PRIVACY_TEXT.attribution).toContain('Open-Meteo.com');
    expect(WEATHER_PRIVACY_TEXT.attribution).toContain('CC-BY 4.0');
  });
});

describe('GENERAL_PRIVACY_TEXT', () => {
  it('has a non-empty value for every key', () => {
    for (const [k, v] of Object.entries(GENERAL_PRIVACY_TEXT)) {
      expect(v.length, k).toBeGreaterThan(0);
    }
  });

  it('lists five third parties and states the Limited Use commitment', () => {
    expect(GENERAL_PRIVACY_TEXT.thirdParties).toHaveLength(5);
    expect(GENERAL_PRIVACY_TEXT.google).toContain('Limited Use');
  });

  it('says where news comes from, and that no account details go there', () => {
    const news = GENERAL_PRIVACY_TEXT.thirdParties.find((t) => t.includes('The Guardian'));
    expect(news).toContain('news');
    expect(news).toContain('without sending your account details');
  });

  it('names air quality from CAMS beside the weather', () => {
    const weather = GENERAL_PRIVACY_TEXT.thirdParties.find((t) => t.includes('Open-Meteo'));
    expect(weather).toContain('air quality');
    expect(weather).toContain('CAMS');
    expect(WEATHER_PRIVACY_TEXT.attribution).toContain('CAMS');
  });

  it('says the contents of widgets are kept, including what is typed into them', () => {
    expect(GENERAL_PRIVACY_TEXT.collect).toContain('widgets');
    for (const word of ['places', 'names', 'dates', 'cities']) {
      expect(GENERAL_PRIVACY_TEXT.collect).toContain(word);
    }
  });
});
