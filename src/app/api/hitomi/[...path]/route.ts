import { NextRequest, NextResponse } from 'next/server';
import { bypassFetch } from '@/lib/server/bypass-fetch';
import {
  applyProxySecurityHeaders,
  buildProxyUpstreamHeaders,
} from '@/lib/server/proxy-headers';
import {
  MAX_BYPASS_RESPONSE_BYTES,
  readBoundedArrayBuffer,
} from '@/lib/server/response-bounds';

const LTN_BASE = 'https://ltn.gold-usergeneratedcontent.net';
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;

  // Validate each segment individually to block path traversal, empty segments,
  // backslashes, and control characters while allowing valid hitomi tag names
  // (e.g. "fate/grand order", "love live!", "dungeons & dragons", non-ASCII).
  if (
    !Array.isArray(path) ||
    path.length === 0 ||
    path.some((seg) => {
      if (!seg || seg === '.' || seg === '..') return true;
      if (/[\x00-\x1f\x7f\\]/.test(seg)) return true;
      return seg.split('/').some((part) => part === '.' || part === '..');
    })
  ) {
    return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
  }

  const url = new URL(request.url);
  // Encode each Next.js catch-all segment individually so encoded slashes inside
  // a single tag filename (e.g. "fate/grand order-all.nozomi") stay %2F.
  const encodedPath = path.map(encodeURIComponent).join('/');
  const targetUrl = `${LTN_BASE}/${encodedPath}${url.search}`;

  const headers = buildProxyUpstreamHeaders(request.headers);

  try {
    const response = await bypassFetch(targetUrl, {
      headers,
      signal: AbortSignal.timeout(15000),
      maxBytes: MAX_BYPASS_RESPONSE_BYTES,
    });

    const isNullBody = NULL_BODY_STATUSES.has(response.status);
    // Read full body with an upper byte cap to avoid Content-Length mismatch
    // from gzip decompression and prevent OOM from oversized upstream responses.
    const body = isNullBody
      ? null
      : await readBoundedArrayBuffer(response, MAX_BYPASS_RESPONSE_BYTES);

    const responseHeaders = new Headers();
    const contentType = response.headers.get('Content-Type');
    if (contentType) responseHeaders.set('Content-Type', contentType);

    const contentRange = response.headers.get('Content-Range');
    if (contentRange) responseHeaders.set('Content-Range', contentRange);

    if (body !== null) {
      responseHeaders.set('Content-Length', String(body.byteLength));
    }
    responseHeaders.set('Access-Control-Allow-Origin', '*');
    responseHeaders.set(
      'Cache-Control',
      response.ok || response.status === 206 ? 'public, max-age=3600' : 'no-store',
    );
    applyProxySecurityHeaders(responseHeaders);

    return new NextResponse(body, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch {
    return NextResponse.json(
      { error: 'Proxy fetch failed' },
      { status: 502 },
    );
  }
}
