// Cloudflare Worker for Mingo / Kiku to Yomu:
// - Persistent Cloud Profile Sync (GET/PUT /profile and /profile/<account_id>) stored in R2
// - Private Anime Media Storage & Streaming (GET/PUT/HEAD /media/<series>/<file> with HTTP 206 Range support)
// - Remote Library Discovery (GET /media-list)
// Set secret once via: `wrangler secret put KIKU_SYNC_SECRET`

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, HEAD, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, If-Match, X-Base-Revision',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag, X-Cloud-Revision',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    // Bearer secret check (header or ?k= for <audio>/<video> redirects)
    const auth = request.headers.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : (url.searchParams.get('k') || '');
    if (!env.KIKU_SYNC_SECRET || token !== env.KIKU_SYNC_SECRET) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    // 1. Persistent Cloud Profile (known words, listening history, progress, playlists)
    // Supports default account (/profile) and named accounts (/profile/<account_id>)
    // SG-011: Optimistic concurrency via monotonic X-Cloud-Revision + ETag / If-Match / X-Base-Revision
    if (url.pathname === '/profile' || url.pathname.startsWith('/profile/')) {
      const sub = url.pathname === '/profile' ? '' : url.pathname.slice('/profile/'.length).replace(/[^a-zA-Z0-9_-]/g, '');
      const key = (!sub || sub === 'default') ? 'profile/profile.json' : `profile/accounts/${sub}.json`;
      const normEtag = (v) => String(v || '').trim().replace(/^W\//i, '').replace(/^"|"$/g, '').trim();
      const extractRev = (metaObj, parsedBody) => {
        const metaRev = parseInt(metaObj?.customMetadata?.revision || '', 10);
        if (Number.isFinite(metaRev) && metaRev >= 1) return metaRev;
        const bodyRev = parseInt(parsedBody?.cloud_revision || '', 10);
        if (Number.isFinite(bodyRev) && bodyRev >= 1) return bodyRev;
        return metaObj ? 1 : 0;
      };

      if (request.method === 'GET') {
        const obj = await env.KIKU_BUCKET.get(key);
        if (!obj) {
          return new Response('null', {
            status: 404,
            headers: { ...cors, 'Content-Type': 'application/json', 'X-Cloud-Revision': '0' },
          });
        }
        const rawText = typeof obj.text === 'function'
          ? await obj.text()
          : (typeof obj.body === 'string' ? obj.body : await new Response(obj.body).text());
        let parsed = null;
        try { parsed = JSON.parse(rawText); } catch (_) {}
        const rev = extractRev(obj, parsed);
        const etag = obj.httpEtag || obj.etag || `"rev-${rev}"`;
        return new Response(rawText, {
          status: 200,
          headers: {
            ...cors,
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'ETag': etag,
            'X-Cloud-Revision': String(rev),
          },
        });
      }
      if (request.method === 'PUT') {
        const body = await request.text();
        try {
          JSON.parse(body);
        } catch (_) {
          return new Response(JSON.stringify({ error: 'Invalid JSON profile payload' }), {
            status: 400,
            headers: { ...cors, 'Content-Type': 'application/json' },
          });
        }

        const existing = typeof env.KIKU_BUCKET.head === 'function'
          ? await env.KIKU_BUCKET.head(key)
          : await env.KIKU_BUCKET.get(key);
        let existingParsed = null;
        if (existing && !existing.customMetadata?.revision && typeof existing.text === 'function') {
          try { existingParsed = JSON.parse(await existing.text()); } catch (_) {}
        }
        const currentRev = existing ? extractRev(existing, existingParsed) : 0;
        const currentEtag = existing ? (existing.httpEtag || existing.etag || `"rev-${currentRev}"`) : null;

        const ifMatch = (request.headers.get('If-Match') || '').trim();
        const baseRevHdr = (request.headers.get('X-Base-Revision') || '').trim();

        const conflictResp = (rev, etag, msg) => {
          const hdrs = {
            ...cors,
            'Content-Type': 'application/json',
            'X-Cloud-Revision': String(rev),
          };
          if (etag) hdrs['ETag'] = etag;
          return new Response(JSON.stringify({
            error: msg,
            conflict: true,
            revision: rev,
            etag: etag || null,
          }), { status: 409, headers: hdrs });
        };

        if (currentRev === 0) {
          if (baseRevHdr && baseRevHdr !== '0') {
            return conflictResp(0, null, 'Conflict: remote profile does not exist yet (expected base revision 0)');
          }
          if (ifMatch && ifMatch !== '*' && normEtag(ifMatch) !== '0' && normEtag(ifMatch) !== 'rev-0') {
            return conflictResp(0, null, 'Conflict: If-Match does not match missing remote profile');
          }
        } else {
          if (!baseRevHdr && !ifMatch) {
            return conflictResp(
              currentRev,
              currentEtag,
              'Conflict: conditional write required (If-Match or X-Base-Revision)',
            );
          }
          if (baseRevHdr && baseRevHdr !== String(currentRev)) {
            return conflictResp(
              currentRev,
              currentEtag,
              `Conflict: stale base revision ${baseRevHdr} (current is ${currentRev})`,
            );
          }
          if (ifMatch) {
            if (ifMatch === '*') {
              return conflictResp(currentRev, currentEtag, 'Conflict: wildcard If-Match is not allowed for profile updates');
            }
            const want = normEtag(ifMatch);
            const curNorm = normEtag(currentEtag);
            if (want !== curNorm && want !== `rev-${currentRev}` && want !== String(currentRev)) {
              return conflictResp(currentRev, currentEtag, 'Conflict: stale If-Match ETag');
            }
          }
        }

        const nextRev = currentRev + 1;
        const putOpts = {
          httpMetadata: { contentType: 'application/json' },
          customMetadata: { revision: String(nextRev) },
        };
        if (existing && existing.etag) {
          putOpts.onlyIf = { etagMatches: existing.etag };
        } else if (!existing) {
          putOpts.onlyIf = { etagDoesNotMatch: '*' };
        }
        const putRes = await env.KIKU_BUCKET.put(key, body, putOpts);
        if (putRes === null) {
          const latest = typeof env.KIKU_BUCKET.head === 'function'
            ? await env.KIKU_BUCKET.head(key)
            : await env.KIKU_BUCKET.get(key);
          const latestRev = Math.max(currentRev + 1, latest ? extractRev(latest, null) : currentRev + 1);
          const latestEtag = latest?.httpEtag || latest?.etag || `"rev-${latestRev}"`;
          return conflictResp(latestRev, latestEtag, 'Conflict: concurrent remote write detected');
        }
        const outEtag = (putRes && (putRes.httpEtag || putRes.etag)) || `"rev-${nextRev}"`;
        return new Response(JSON.stringify({ ok: true, key, revision: nextRev, etag: outEtag }), {
          status: 200,
          headers: {
            ...cors,
            'Content-Type': 'application/json',
            'ETag': outEtag,
            'X-Cloud-Revision': String(nextRev),
          },
        });
      }
    }

    // 2. Remote Media Discovery (lists all objects under media/)
    if (url.pathname === '/media-list' && request.method === 'GET') {
      const files = [];
      let cursor = undefined;
      for (let page = 0; page < 20; page++) {
        const listed = await env.KIKU_BUCKET.list({ prefix: 'media/', cursor, limit: 1000 });
        for (const obj of listed.objects) {
          files.push({ key: obj.key, size: obj.size, uploaded: obj.uploaded });
        }
        if (!listed.truncated) break;
        cursor = listed.cursor;
      }
      return new Response(JSON.stringify({ files }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    // 2b. R2 Multipart Upload (supports multi-GB files in 24 MB chunks with zero 100 MB limit)
    if (url.pathname === '/r2-mpu/create' && request.method === 'POST') {
      const key = (url.searchParams.get('key') || '').replace(/^\/+/, '');
      const ct = url.searchParams.get('ct') || 'application/octet-stream';
      if (!key.startsWith('media/')) return new Response(JSON.stringify({ error: 'Invalid key' }), { status: 400, headers: cors });
      const mpu = await env.KIKU_BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: ct } });
      return new Response(JSON.stringify({ ok: true, key: mpu.key, uploadId: mpu.uploadId }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
    if (url.pathname === '/r2-mpu/part' && request.method === 'PUT') {
      const key = (url.searchParams.get('key') || '').replace(/^\/+/, '');
      const uploadId = url.searchParams.get('uploadId') || '';
      const partNumber = parseInt(url.searchParams.get('partNumber') || '0', 10);
      if (!key.startsWith('media/') || !uploadId || partNumber < 1) {
        return new Response(JSON.stringify({ error: 'Invalid part params' }), { status: 400, headers: cors });
      }
      const mpu = env.KIKU_BUCKET.resumeMultipartUpload(key, uploadId);
      const uploaded = await mpu.uploadPart(partNumber, request.body);
      return new Response(JSON.stringify({ ok: true, partNumber: uploaded.partNumber, etag: uploaded.etag }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
    if (url.pathname === '/r2-mpu/complete' && request.method === 'POST') {
      const key = (url.searchParams.get('key') || '').replace(/^\/+/, '');
      const uploadId = url.searchParams.get('uploadId') || '';
      const body = await request.json();
      const mpu = env.KIKU_BUCKET.resumeMultipartUpload(key, uploadId);
      await mpu.complete(body.parts || []);
      return new Response(JSON.stringify({ ok: true, key }), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    // 3. Remote Media Upload, Delete & HTTP 206 Range Streaming
    if (url.pathname === '/manifest.json' || url.pathname.startsWith('/media/')) {
      const key = decodeURIComponent(url.pathname.slice(1));

      if (request.method === 'PUT') {
        const ct = request.headers.get('Content-Type') || 'application/octet-stream';
        await env.KIKU_BUCKET.put(key, request.body, {
          httpMetadata: { contentType: ct },
        });
        return new Response(JSON.stringify({ ok: true, key }), {
          status: 200,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }

      if (request.method === 'DELETE') {
        await env.KIKU_BUCKET.delete(key);
        return new Response(JSON.stringify({ ok: true, deleted: key }), {
          status: 200,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }

      if (request.method === 'HEAD') {
        const head = await env.KIKU_BUCKET.head(key);
        if (!head) return new Response('Not found', { status: 404, headers: cors });
        const headers = new Headers(cors);
        head.writeHttpMetadata(headers);
        headers.set('Accept-Ranges', 'bytes');
        headers.set('Content-Length', String(head.size));
        return new Response(null, { status: 200, headers });
      }

      const rangeHeader = request.headers.get('Range');
      const obj = await env.KIKU_BUCKET.get(key, rangeHeader ? { range: request.headers } : undefined);
      if (!obj) return new Response('Not found', { status: 404, headers: cors });

      const headers = new Headers(cors);
      obj.writeHttpMetadata(headers);
      headers.set('Accept-Ranges', 'bytes');
      if (obj.range && rangeHeader) {
        const start = obj.range.offset ?? 0;
        const length = obj.range.length ?? (obj.size - start);
        const end = start + length - 1;
        headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
        headers.set('Content-Length', String(length));
        return new Response(obj.body, { status: 206, headers });
      }
      headers.set('Content-Length', String(obj.size));
      return new Response(obj.body, { status: 200, headers });
    }

    // 4. Faithful Downward Outpainting via FLUX.2 Klein 4B (receives a 3:4 canvas with exact 16:9 frame at top + blurred seed below!)
    if (url.pathname === '/ai/extend-card' && request.method === 'POST') {
      if (!env.AI) {
        return new Response(JSON.stringify({ error: 'Workers AI binding not configured' }), {
          status: 503,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }
      try {
        const payload = await request.json();
        const imgB64 = String(payload.image_b64 || '');
        if (!imgB64) {
          return new Response(JSON.stringify({ error: 'Missing image_b64' }), {
            status: 400,
            headers: { ...cors, 'Content-Type': 'application/json' },
          });
        }
        const b64ToBytes = s => {
          const bin = atob(s);
          const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          return u8;
        };
        const bytes = b64ToBytes(imgB64);
        const attempts = [
          {
            model: '@cf/black-forest-labs/flux-2-klein-4b',
            prompt:
              'Keep the upper anime scene untouched in exact position and scale, and replace only the vertically stretched color stripes in the lower half with a seamless crisp cel-shaded anime continuation of the exact same scene extending downward. ' +
              'Single continuous unbroken scene, crisp anime lineart, sharp focus, no blur, no extra faces, no split panel, no text, no borders.',
          },
          {
            model: '@cf/black-forest-labs/flux-2-dev',
            prompt:
              'Keep the upper half of this 3:4 anime illustration completely unchanged in exact position, scale, and framing. ' +
              'Replace only the vertical color stripes in the lower half with a seamless, crisp cel-shaded anime continuation of the exact same scene extending straight downward from the bottom edge of the upper half. ' +
              'Single continuous unbroken scene, crisp anime lineart, sharp focus, no blur, no extra faces, no split panel, no text, no borders.',
          },
        ];
        let lastErr = '';
        for (const att of attempts) {
          try {
            const form = new FormData();
            form.append('prompt', att.prompt);
            form.append('input_image_0', new Blob([bytes], { type: 'image/jpeg' }), 'canvas.jpg');
            form.append('width', '576');
            form.append('height', '768');
            const formRes = new Response(form);
            const out = await env.AI.run(att.model, {
              multipart: { body: formRes.body, contentType: formRes.headers.get('content-type') },
            });
            if (out && typeof out.image === 'string' && out.image.length > 100) {
              return new Response(b64ToBytes(out.image), {
                status: 200,
                headers: {
                  ...cors,
                  'Content-Type': 'image/jpeg',
                  'X-Card-Art-Model': att.model,
                  'X-Card-Art-Mode': 'outpaint',
                },
              });
            }
          } catch (e) {
            lastErr = String(e && e.message ? e.message : e);
          }
        }
        return new Response(JSON.stringify({ error: lastErr || 'Outpaint declined' }), {
          status: 422,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: String(err && err.message ? err.message : err) }), {
          status: 500,
          headers: { ...cors, 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response('Not found', { status: 404, headers: cors });
  },
};
