import { describe, expect, it } from 'vitest';
import { storedAppointment } from '../../support/fixtures.ts';
import { AUTH_A, makeHttpHarness } from '../../support/http-harness.ts';

const MALFORMED_IDS = ['not-a-uuid', '12345', '11111111-1111-4111-8111-11111111111g', 'x'.repeat(200)];

const ROUTES = [
  { method: 'GET', path: (id: string) => `/appointments/${id}` },
  { method: 'GET', path: (id: string) => `/doctors/${id}/appointments` },
  { method: 'POST', path: (id: string) => `/appointments/${id}/cancel` },
] as const;

const CASES = ROUTES.flatMap((route) => MALFORMED_IDS.map((id) => ({ method: route.method, url: route.path(id), id })));

describe('path parameters (behavioral-contract §5: malformed UUID in the path)', () => {
  it.each(CASES)('$method with a malformed id (length $id.length) → 400 VALIDATION_FAILED', async ({ method, url }) => {
    const { app, notifier } = makeHttpHarness();

    const response = await app.inject({ method, url, headers: AUTH_A });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: { code: 'VALIDATION_FAILED', message: expect.any(String) as unknown },
    });
    expect(notifier.calls).toEqual([]);
  });

  it('accepts an upper-case id in the path', async () => {
    const { app, repository } = makeHttpHarness();
    const stored = storedAppointment();
    await repository.create(stored);

    const response = await app.inject({ method: 'GET', url: `/appointments/${stored.id.toUpperCase()}`, headers: AUTH_A });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ data: { id: stored.id } });
  });
});
