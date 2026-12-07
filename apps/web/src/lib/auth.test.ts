import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { retryUntilServerUp } from './auth';

describe('retryUntilServerUp', () => {
  it('keeps retrying while the server is unreachable or erroring', () => {
    expect(retryUntilServerUp(10, new TypeError('Failed to fetch'))).toBe(true);
    expect(retryUntilServerUp(10, new ApiError(500, 'Internal Server Error'))).toBe(true);
    expect(retryUntilServerUp(10, new ApiError(502, 'Bad Gateway'))).toBe(true);
  });

  it('stops on client errors', () => {
    expect(retryUntilServerUp(0, new ApiError(401, 'Unauthorized'))).toBe(false);
    expect(retryUntilServerUp(0, new ApiError(429, 'Too many requests'))).toBe(false);
  });
});
