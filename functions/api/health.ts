// Cloudflare Pages Function: /api/health
export const onRequestGet = async () => {
  return new Response(
    JSON.stringify({
      status: 'ok',
      platform: 'cloudflare-pages',
      service: 'exalt-api',
      storage: 'cloudflare-r2',
      auth: 'firebase',
      database: 'firestore',
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
};
