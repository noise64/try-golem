import { defineHttpRouter } from '@golemcloud/golem-ts-sdk';

// Serves the page in web/ as files, and answers the remaining paths below /app itself.
export const WebRouter = defineHttpRouter('WebRouter')
  .mount('/app')
  .static('/', '/public/index.html')
  .static('/assets/*', '/public/assets/$1')
  .implement((request) => {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith('/ticks')) return ticks();
    if (pathname.endsWith('/about')) {
      return new Response(
        '<!doctype html><title>About</title><link rel="stylesheet" href="assets/style.css"><h1>About</h1><p>This page was rendered by a Golem router.</p><p><a href="./">Back</a></p>',
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      );
    }
    return new Response('Not found\n', { status: 404 });
  });

// Five server-sent events, half a second apart.
function ticks(): Response {
  const encoder = new TextEncoder();
  let n = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (n > 0) await new Promise((resolve) => setTimeout(resolve, 500));
      n += 1;
      controller.enqueue(encoder.encode(`data: tick ${n}\n\n`));
      if (n === 5) controller.close();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
