import type { MetadataRoute } from 'next';

/**
 * Sitemap for the robots-allowed public surfaces. Mirrors public/robots.txt
 * (which disallows /shop/, /api/, /orders/ — audit P1-8: robots.txt
 * advertised this file but it 404'd).
 */
const BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://printelyx.cc.cd';

export default function sitemap(): MetadataRoute.Sitemap {
  const routes = [
    '',
    '/about',
    '/contact',
    '/find-a-shop',
    '/help',
    '/how-it-works',
    '/pricing',
    '/privacy',
    '/refund-policy',
    '/terms',
    '/track',
    '/download-app',
  ];
  return routes.map((path) => ({
    url: `${BASE_URL}${path}`,
    changeFrequency: path === '' ? 'daily' : 'weekly',
    priority: path === '' ? 1 : path === '/find-a-shop' ? 0.9 : 0.6,
  }));
}
