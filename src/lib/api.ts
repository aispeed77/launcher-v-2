const DEFAULT_EXALT_API_URL = 'https://ais-pre-hoqdduh3mbnkiddocio75s-487239169886.europe-west2.run.app';
const configuredApiUrl = String(import.meta.env.VITE_EXALT_API_URL || '').trim();
const apiBaseUrl = import.meta.env.DEV || configuredApiUrl === 'same-origin'
  ? ''
  : (configuredApiUrl || DEFAULT_EXALT_API_URL).replace(/\/+$/, '');

export function exaltApiUrl(path: string): string {
  return `${apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

const configuredNewsApiUrl = String(import.meta.env.VITE_EXALT_NEWS_API_URL || '').trim();
const newsApiBaseUrl = import.meta.env.DEV || !configuredNewsApiUrl || configuredNewsApiUrl === 'same-origin'
  ? ''
  : configuredNewsApiUrl.replace(/\/+$/, '');

export function exaltNewsApiUrl(path: string): string {
  return `${newsApiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}
