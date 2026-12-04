import { describe, expect, it } from 'vitest';
import { SseEventParser } from './stream';

describe('SseEventParser', () => {
  it('parses events split across chunks and ignores heartbeats', () => {
    const p = new SseEventParser();
    expect(p.push('data: {"type":"delta","te')).toEqual([]);
    expect(p.push('xt":"Hi"}\n\n: ping\n\ndata: {"type":"delta","text":" there"}\r\n\r\n')).toEqual([
      { type: 'delta', text: 'Hi' },
      { type: 'delta', text: ' there' },
    ]);
    expect(p.push('data: {"type":"done"}')).toEqual([]);
    expect(p.end()).toEqual([{ type: 'done' }]);
  });
});
