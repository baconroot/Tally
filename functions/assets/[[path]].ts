export const onRequest: PagesFunction = async (context) => {
  const response = await context.next();
  const contentType = response.headers.get('content-type') || '';

  // Prevent Cloudflare Pages SPA fallback from serving text/html (200 OK) for missing
  // or not-yet-propagated /assets/* bundles, which would poison browser HTTP disk cache.
  if (contentType.includes('text/html')) {
    return new Response('Asset not found', {
      status: 404,
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  }

  return response;
};
