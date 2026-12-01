import { ConfigurationError } from '../../config.js';
export function readAllowedOrigins(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  try {
    return [...new Set(value.split(',').map((item) => {
      const url = new URL(item.trim());
      if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) throw new Error();
      return url.origin;
    }))];
  } catch { throw new ConfigurationError(['ALLOWED_ORIGINS']); }
}
