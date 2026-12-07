import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';
import { meKey, retryUntilServerUp, signOutOn401 } from './auth';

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

describe('signOutOn401', () => {
  it('drops the cached user on 401 only', () => {
    const qc = new QueryClient();
    const signedIn = { user: { id: 'u1' } };
    qc.setQueryData(meKey, signedIn);
    signOutOn401(qc)(new ApiError(403, 'Forbidden'));
    signOutOn401(qc)(new ApiError(500, 'Boom'));
    expect(qc.getQueryData(meKey)).toBe(signedIn);
    signOutOn401(qc)(new ApiError(401, 'Unauthorized'));
    expect(qc.getQueryData(meKey)).toEqual({ user: null });
  });
});
