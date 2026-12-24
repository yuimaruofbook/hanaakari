// Sakura by day, cherry blossoms at night (yozakura) in the dark mode. `node build.mjs` compiles it to theme.css.
import { defineTheme } from '@astryxdesign/core/theme';
import { themePalette } from '@astryxdesign/core/palette';
import { neutralTheme } from '@astryxdesign/theme-neutral';

const gothic = { family: 'Yu Gothic UI', fallbacks: '"Hiragino Sans", "Noto Sans CJK JP", "Noto Sans JP", system-ui, sans-serif' };
const mincho = { family: 'Yu Mincho', fallbacks: 'YuMincho, "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Serif JP", serif' };
const mono = { family: 'Consolas', fallbacks: '"SF Mono", Menlo, "DejaVu Sans Mono", "BIZ UDGothic", "Hiragino Sans", "Noto Sans Mono CJK JP", monospace' };

export const sakuraTheme = defineTheme({
  name: 'sakura',
  extends: neutralTheme,
  palette: themePalette({ accent: '#b23a5c', neutral: '#8f7179', danger: '#b3261e', recipe: 'astryx-oklch-v2' }),
  typography: { scale: { base: 15, ratio: 1.18 }, body: gothic, heading: mincho, code: mono },
  radius: { base: 5, multiplier: 1.2 },
  tokens: {
    '--color-accent': ['#b23a5c', '#eb93ac'],
    '--color-on-accent': ['#ffffff', '#2b131d'],
    '--color-accent-muted': ['#f9dbe3', '#4a2c3b'],
    '--color-text-accent': ['#a02f51', '#f5aec2'],
    '--color-icon-accent': ['#b23a5c', '#f08fab'],
    '--color-background-body': ['#fdecf0', '#17121b'],
    '--color-background-surface': ['#fffafa', '#1e1723'],
    '--color-background-card': ['#ffffff', '#271e2d'],
    '--color-background-popover': ['#ffffff', '#2d2334'],
    '--color-background-muted': ['#fbeef1', '#291f2f'],
    // What Astryx paints grey: chosen items, quiet buttons, the user's messages.
    '--color-neutral': ['#b23a5c1c', '#f5aec226'],
    '--color-overlay-hover': ['#b23a5c0f', '#ffffff0f'],
    '--color-overlay-pressed': ['#b23a5c1f', '#ffffff1f'],
    '--color-border': ['#f3d9df', '#3a2d42'],
    '--color-border-emphasized': ['#e8bcc8', '#5a4663'],
    '--color-syntax-background': ['#ffffff', '#17121b'],
    '--color-text-primary': ['#33252a', '#f6ebef'],
    '--color-text-secondary': ['#6d525b', '#c9b1bb'],
  },
});
