const DEFAULT_THEME = 'light';

/**
 * Resolves the app theme class from the `mode` cookie value.
 *
 * Default is light: only `light` or `dark` pass through, so new (no-cookie)
 * sessions and any unexpected value fall back to light. Used by the root layouts
 * to set the `<body>` theme class at SSR (FOUC-free) and by every client theme
 * read.
 */
export const resolveThemeClass = (
  cookieValue?: string
): 'light' | 'dark' => {
  return cookieValue === 'light' || cookieValue === 'dark'
    ? cookieValue
    : DEFAULT_THEME;
};
