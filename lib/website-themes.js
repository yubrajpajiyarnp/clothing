const palettes = {
  original: {
    label: 'Original Pink',
    background: '#fff0f5',
    soft: '#ffe7ef',
    accent: '#d6316f',
    ink: '#4a3350',
  },
  sage: {
    label: 'Soft Sage',
    background: '#eff7f1',
    soft: '#dfefe5',
    accent: '#256447',
    ink: '#213c31',
    nightBackground: '#14241e',
    nightSurface: '#203329',
    nightAccent: '#a6d9b9',
  },
  ocean: {
    label: 'Ocean Blue',
    background: '#edf5fc',
    soft: '#dcecf8',
    accent: '#205b91',
    ink: '#1e3b54',
    nightBackground: '#132435',
    nightSurface: '#1e354c',
    nightAccent: '#a6d2fa',
  },
  plum: {
    label: 'Lavender Plum',
    background: '#f6f1fb',
    soft: '#ede2f6',
    accent: '#704393',
    ink: '#423352',
    nightBackground: '#241b32',
    nightSurface: '#342443',
    nightAccent: '#d9b9f6',
  },
  amber: {
    label: 'Warm Terracotta',
    background: '#fdf3eb',
    soft: '#f8e5d8',
    accent: '#9b4531',
    ink: '#51352c',
    nightBackground: '#2b1f1b',
    nightSurface: '#402c23',
    nightAccent: '#ffc3ab',
  },
};

export const WEBSITE_THEME_KEY = 'appearance.theme';
export const WEBSITE_COLOR_FIELDS = [
  { name: 'accent', key: 'appearance.accent', label: 'Accent color' },
  { name: 'background', key: 'appearance.background', label: 'Page background' },
  { name: 'soft', key: 'appearance.soft', label: 'Highlight color' },
  { name: 'ink', key: 'appearance.ink', label: 'Text color' },
].map(field => ({ ...field, default: palettes.original[field.name] }));

export const websiteThemeOptions = [...Object.entries(palettes).map(([value, palette]) => ({
  value,
  label: palette.label,
  swatches: [palette.background, palette.soft, palette.accent, palette.ink],
})), { value: 'custom', label: 'Custom' }];

export function isWebsiteColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function rgb(color) {
  return [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
}

function luminance(color) {
  return rgb(color).reduce((sum, byte, index) => {
    const channel = byte / 255;
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
}

function mix(color, toward, amount) {
  return '#' + rgb(color).map(byte => Math.round(byte + (toward - byte) * amount).toString(16).padStart(2, '0')).join('');
}

function adjust(color, toward, readable) {
  for (let step = 0; step <= 20; step++) {
    const candidate = mix(color, toward, step / 20);
    if (readable(luminance(candidate))) return candidate;
  }
  return toward ? '#ffffff' : '#000000';
}

function customPalette(content) {
  const selected = Object.fromEntries(WEBSITE_COLOR_FIELDS.map(field => [
    field.name, isWebsiteColor(content[field.key]) ? content[field.key] : field.default,
  ]));
  const background = adjust(selected.background, 255, light => light >= 0.45);
  const soft = adjust(selected.soft, 255, light => light >= 0.45);
  const lowestSurface = Math.min(luminance(background), luminance(soft));
  return {
    background,
    soft,
    accent: adjust(selected.accent, 0, light => 1.05 / (light + 0.05) >= 4.5),
    ink: adjust(selected.ink, 0, light => (lowestSurface + 0.05) / (light + 0.05) >= 4.5),
    nightBackground: `color-mix(in srgb, ${selected.accent} 18%, #101219)`,
    nightSurface: `color-mix(in srgb, ${selected.accent} 27%, #1b1d25)`,
    nightAccent: adjust(selected.accent, 255, light => light >= 0.65),
  };
}

export function websiteThemeProps(content) {
  const value = content?.[WEBSITE_THEME_KEY];
  const id = value === 'custom' || Object.hasOwn(palettes, value) ? value : 'original';
  const palette = id === 'custom' ? customPalette(content) : palettes[id];
  return {
    'data-website-theme': id,
    style: id === 'original' ? undefined : {
      '--website-bg': palette.background,
      '--website-soft': palette.soft,
      '--website-accent': palette.accent,
      '--website-ink': palette.ink,
      '--website-night-bg': palette.nightBackground,
      '--website-night-surface': palette.nightSurface,
      '--website-night-accent': palette.nightAccent,
    },
  };
}
