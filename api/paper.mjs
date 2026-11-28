import paperSources from '../paper-sources.mjs';

const SIZE_LIMIT = 64 * 1024 * 1024;
const TIME_LIMIT = 45_000;
const PDF_PREFIX = '%PDF-';
const mediaTypes = new Set([
  'application/pdf',
  'application/octet-stream',
  'application/x-msdownload',
  'application/force-download',
  'binary/octet-stream',
]);

function failure(status, code, detail = {}) {
  return Response.json({ error: code }, {
    status,
    headers: { 'Cache-Control': 'no-store', ...detail },
  });
}

function validRange(value) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match) return false;
  const [, first, last] = match;
  if (!first && !last) return false;
  const start = Number(first);
  const end = Number(last);
  return Number.isSafeInteger(start) && Number.isSafeInteger(end)
    && start <= SIZE_LIMIT && end <= SIZE_LIMIT
    && (first ? !last || end >= start : end > 0);
}

function pdfInfo(upstream, range) {
  const encoding = upstream.headers.get('content-encoding');
  const type = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if ((encoding && encoding !== 'identity') || (type && !mediaTypes.has(type))) return null;

  const length = upstream.headers.get('content-length');
  const bytes = length === null ? null : Number(length);
  if (bytes !== null && (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > SIZE_LIMIT)) return null;

  if (upstream.status === 200) {
    return { status: 200, length: bytes, checkPrefix: true };
  }

  const contentRange = upstream.headers.get('content-range');
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange || '');
  if (!match) return null;
  const [first, last, total] = match.slice(1).map(Number);
  if (first > last || last >= total || total > SIZE_LIMIT) return null;
  const partialBytes = last - first + 1;
  if (bytes !== null && bytes !== partialBytes) return null;
  const coversWholeFile = first === 0 && partialBytes === total;
  if (!range && !coversWholeFile) return null;
  if (range) {
    const [requestedFirst, requestedLast] = range.slice('bytes='.length).split('-');
    const expectedFirst = requestedFirst ? Number(requestedFirst) : Math.max(0, total - Number(requestedLast));
    const expectedLast = requestedFirst && requestedLast ? Math.min(total - 1, Number(requestedLast)) : total - 1;
    if (first !== expectedFirst || last !== expectedLast) return null;
  }
  return {
    status: range ? 206 : 200,
    length: partialBytes,
    contentRange: range ? contentRange : null,
    checkPrefix: first === 0 && partialBytes >= PDF_PREFIX.length,
  };
}

async function pdfStream(upstream, info) {
  const reader = upstream.getReader();
  const initialChunks = [];
  let sent = 0;
  if (info.checkPrefix) {
    let prefix = '';
    while (prefix.length < PDF_PREFIX.length) {
      const { done, value } = await reader.read();
      if (done) break;
      initialChunks.push(value);
      const capture = value.subarray(0, PDF_PREFIX.length - prefix.length);
      prefix += String.fromCharCode(...capture);
    }
    if (prefix !== PDF_PREFIX) {
      await reader.cancel().catch(() => {});
      return null;
    }
  }

  const cap = info.length ?? SIZE_LIMIT;
  return new ReadableStream({
    async pull(controller) {
      const value = initialChunks.length ? initialChunks.shift() : null;
      const part = value ? { done: false, value } : await reader.read();
      if (part.done) {
        if (info.length !== null && sent !== info.length) {
          controller.error(new Error('Incomplete PDF'));
        } else {
          controller.close();
        }
        return;
      }
      sent += part.value.byteLength;
      if (sent > cap) {
        await reader.cancel().catch(() => {});
        controller.error(new Error('PDF exceeds its size limit'));
        return;
      }
      controller.enqueue(part.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

async function relayPaper(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return failure(405, 'method_not_allowed', { Allow: 'GET, HEAD' });
  }
  const exam = new URL(request.url).searchParams.get('exam');
  if (!exam || !Object.hasOwn(paperSources, exam)) return failure(404, 'paper_not_found');

  const range = request.headers.get('range');
  if (range && !validRange(range)) return failure(416, 'invalid_range');
  const source = new URL(paperSources[exam]);
  if (source.protocol !== 'https:' || source.username || source.password) return failure(502, 'invalid_paper_source');

  const headers = { 'Accept-Encoding': 'identity' };
  if (range) headers.Range = range;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(TIME_LIMIT)]);
  try {
    const response = await fetch(source, { headers, redirect: 'error', signal });
    if (range && response.status === 416) {
      await response.body?.cancel().catch(() => {});
      const contentRange = response.headers.get('content-range');
      return failure(416, 'invalid_range', /^bytes \*\/\d+$/.test(contentRange || '')
        ? { 'Content-Range': contentRange } : {});
    }
    if ((response.status !== 200 && response.status !== 206) || !response.body) {
      await response.body?.cancel().catch(() => {});
      console.error('Paper source HTTP error', exam, response.status);
      return failure(502, 'paper_source_unavailable');
    }
    const info = pdfInfo(response, range);
    if (!info) {
      await response.body.cancel().catch(() => {});
      console.error('Invalid paper headers', exam, response.status);
      return failure(502, 'invalid_paper_response');
    }
    const stream = await pdfStream(response.body, info);
    if (!stream) {
      console.error('Invalid paper signature', exam);
      return failure(502, 'invalid_paper_response');
    }

    const output = {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${exam}.pdf"`,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': range ? 'no-store' : 'public, max-age=3600, s-maxage=86400',
    };
    if (info.length !== null) output['Content-Length'] = String(info.length);
    if (info.contentRange) {
      output['Content-Range'] = info.contentRange;
      output['Accept-Ranges'] = 'bytes';
    } else if (!range && response.headers.get('accept-ranges') === 'bytes' && info.length !== null) {
      output['Accept-Ranges'] = 'bytes';
    }
    if (request.method === 'HEAD') {
      await stream.cancel().catch(() => {});
      return new Response(null, { status: info.status, headers: output });
    }
    return new Response(stream, { status: info.status, headers: output });
  } catch (error) {
    if (signal.aborted) return failure(504, 'paper_source_timeout');
    console.error('Paper source request failed', exam, error?.name || 'Error');
    return failure(502, 'paper_source_unavailable');
  }
}

export default { fetch: relayPaper };
