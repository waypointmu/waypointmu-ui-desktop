import { standardThemes } from '@common/api/mock-themes';

export const BUILTIN_THEMES = standardThemes();
export const [waypointmu, dark, light, highContrast, dungeon, sciFi, parchment] = BUILTIN_THEMES as [
  (typeof BUILTIN_THEMES)[0], (typeof BUILTIN_THEMES)[0], (typeof BUILTIN_THEMES)[0], (typeof BUILTIN_THEMES)[0],
  (typeof BUILTIN_THEMES)[0], (typeof BUILTIN_THEMES)[0], (typeof BUILTIN_THEMES)[0],
];
