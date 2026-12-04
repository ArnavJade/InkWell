import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaInfo } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { sniff } from '../src/routes/media.ts';

let t: Awaited<ReturnType<typeof setup>>;
let alice: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['register']>>;
let bob: typeof alice;
let docId: string;

beforeAll(async () => {
  t = await setup();
  alice = await t.register('alice');
  bob = await t.register('bob');
  docId = (await t.app.inject({ method: 'POST', url: '/api/docs', headers: alice.headers, payload: {} })).json().id;
});
afterAll(async () => t.close());

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-body-0123456789'),
]);

function multipart(filename: string, mime: string, data: Buffer) {
  const boundary = '----inkwellTestBoundary' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, contentType: `multipart/form-data; boundary=${boundary}` };
}

const upload = (who: typeof alice, filename: string, mime: string, data: Buffer, doc = docId) => {
  const { payload, contentType } = multipart(filename, mime, data);
  return t.app.inject({
    method: 'POST',
    url: `/api/media?docId=${doc}`,
    headers: { ...who.headers, 'content-type': contentType },
    payload,
  });
};

describe('media', () => {
  let media: MediaInfo;

  it('uploads a PNG', async () => {
    const res = await upload(alice, 'pic.png', 'image/png', PNG);
    expect(res.statusCode).toBe(201);
    media = res.json();
    expect(media).toMatchObject({ mime: 'image/png', kind: 'image', size: PNG.length, name: 'pic.png' });
    expect(media.url).toBe(`/api/media/${media.id}`);
  });

  it('serves the file with safe headers', async () => {
    const res = await t.app.inject({ method: 'GET', url: media.url, headers: alice.headers });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(String(res.headers['content-disposition'])).toMatch(/^inline/);
    expect(String(res.headers['cache-control'])).toContain('immutable');
    expect(res.rawPayload.equals(PNG)).toBe(true);

    const cached = await t.app.inject({ method: 'GET', url: media.url, headers: { ...alice.headers, 'if-none-match': String(res.headers.etag) } });
    expect(cached.statusCode).toBe(304);
  });

  it('supports range requests', async () => {
    const res = await t.app.inject({ method: 'GET', url: media.url, headers: { ...alice.headers, range: 'bytes=0-7' } });
    expect(res.statusCode).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 0-7/${PNG.length}`);
    expect(res.rawPayload.equals(PNG.subarray(0, 8))).toBe(true);

    const suffix = await t.app.inject({ method: 'GET', url: media.url, headers: { ...alice.headers, range: 'bytes=-4' } });
    expect(suffix.statusCode).toBe(206);
    expect(suffix.rawPayload.equals(PNG.subarray(PNG.length - 4))).toBe(true);

    const bad = await t.app.inject({ method: 'GET', url: media.url, headers: { ...alice.headers, range: 'bytes=9999-' } });
    expect(bad.statusCode).toBe(416);
  });

  it('enforces access', async () => {
    expect((await t.app.inject({ method: 'GET', url: media.url })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: media.url, headers: bob.headers })).statusCode).toBe(404);
    expect((await upload(bob, 'pic.png', 'image/png', PNG)).statusCode).toBe(404);
    await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: alice.headers, payload: { email: bob.email, role: 'viewer' } });
    expect((await t.app.inject({ method: 'GET', url: media.url, headers: bob.headers })).statusCode).toBe(200);
    expect((await upload(bob, 'pic.png', 'image/png', PNG)).statusCode).toBe(403);
  });

  it('rejects SVG, mismatched and unknown types', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect((await upload(alice, 'x.svg', 'image/svg+xml', svg)).statusCode).toBe(415);
    expect((await upload(alice, 'x.png', 'image/png', svg)).statusCode).toBe(415);
    expect((await upload(alice, 'x.jpg', 'image/jpeg', PNG)).statusCode).toBe(415);
    expect((await upload(alice, 'x.html', 'text/html', Buffer.from('<html></html>'))).statusCode).toBe(415);
  });

  it('accepts generic octet-stream when sniffable', async () => {
    const res = await upload(alice, 'blob', 'application/octet-stream', PNG);
    expect(res.statusCode).toBe(201);
    expect(res.json().mime).toBe('image/png');
  });

  it('sniffs common containers', () => {
    expect(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.mime).toBe('image/jpeg');
    expect(sniff(Buffer.from('GIF89a......'))?.mime).toBe('image/gif');
    expect(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))?.mime).toBe('image/webp');
    expect(sniff(Buffer.from('\0\0\0\x18ftypisom\0\0\0\0', 'latin1'))?.mime).toBe('video/mp4');
    expect(sniff(Buffer.from('\0\0\0\x18ftypavif\0\0\0\0', 'latin1'))?.mime).toBe('image/avif');
    expect(sniff(Buffer.from('ID3\x04\0\0', 'latin1'))?.mime).toBe('audio/mpeg');
    expect(sniff(Buffer.from('%PDF-1.7'))?.mime).toBe('application/pdf');
    expect(sniff(Buffer.from('OggS\0'))?.mime).toBe('audio/ogg');
    expect(sniff(Buffer.from('<svg'))).toBeNull();
  });
});
