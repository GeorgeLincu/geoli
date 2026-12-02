import { describe, it, expect } from 'vitest';
import { sameEtag, setEtag, ETAG_HEADER } from './http';

describe('sameEtag', () => {
  it('matches the same tag, strong or weakened by the edge', () => {
    expect(sameEtag('"abc"', '"abc"')).toBe(true);
    expect(sameEtag('W/"abc"', '"abc"')).toBe(true);
    expect(sameEtag(' W/"abc" ', '"abc"')).toBe(true);
  });
  it('rejects a different or missing tag', () => {
    expect(sameEtag('"abd"', '"abc"')).toBe(false);
    expect(sameEtag('W/"abd"', '"abc"')).toBe(false);
    expect(sameEtag(null, '"abc"')).toBe(false);
    expect(sameEtag('', '"abc"')).toBe(false);
  });
});

describe('setEtag', () => {
  it('sets the standard and the custom header', () => {
    const res = setEtag(new Response('{}'), '"abc"');
    expect(res.headers.get('ETag')).toBe('"abc"');
    expect(res.headers.get(ETAG_HEADER)).toBe('"abc"');
  });
});
