import { describe, expect, it } from 'vitest';
import { expectFailure, expectSuccess } from '../support/assertions.ts';
import { insertCompleted } from '../support/database.ts';
import { booking, TOKEN_A } from '../support/fixtures.ts';
import { type ApiRequest, type AppointmentData, call, dataOf } from '../support/http.ts';
import { flushLogs, notificationMessage, notificationsFor, useServer } from '../support/use-server.ts';

const COMPLETED_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
// Beyond the 1 MiB limit of POST /appointments (§5), which does not apply to the ignored cancel body.
const OVER_ONE_MIB = 1_048_576 + 100_000;

// Contract §4.1 / §4.4 and §1.1: notifications are observed black-box through the email stand-in's log
// lines; flushLogs() makes "no further line" a deterministic assertion.
describe('conformance: cancellation and notifications (contract §4.1, §4.4, BR5, D2)', () => {
  const ctx = useServer();
  const book = async (): Promise<AppointmentData> => dataOf(await call(ctx().baseUrl, 'POST', '/appointments', { token: TOKEN_A, json: booking() }));
  const cancel = (id: string, request: ApiRequest = {}) => call(ctx().baseUrl, 'POST', `/appointments/${id}/cancel`, { token: TOKEN_A, ...request });

  it('a create logs exactly one confirmation request for the new id, at level info', async () => {
    const created = await book();
    await flushLogs(ctx());

    const lines = ctx().server.logLines().filter((line) => line.msg === notificationMessage('confirmation') && line.appointmentId === created.id);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'info', notification: 'confirmation', appointmentId: created.id });
  });

  it('cancel scheduled → 200 cancelled with one cancellation notice; cancel again → 200 cancelled, no second notice (idempotent)', async () => {
    const appointment = await book();

    const first = await cancel(appointment.id);
    const second = await cancel(appointment.id);
    await flushLogs(ctx());

    expectSuccess(first, 200, { ...appointment, status: 'cancelled' });
    expectSuccess(second, 200, { ...appointment, status: 'cancelled' });
    expect(notificationsFor(ctx(), 'cancellation_notice', appointment.id)).toBe(1);
  });

  it('cancel completed → 409 INVALID_STATE_TRANSITION, no notice, the row stays completed', async () => {
    await insertCompleted(ctx().pool, COMPLETED_ID);

    const response = await cancel(COMPLETED_ID);
    await flushLogs(ctx());

    expectFailure(response, 409, 'INVALID_STATE_TRANSITION');
    expect(notificationsFor(ctx(), 'cancellation_notice', COMPLETED_ID)).toBe(0);
    const { rows } = await ctx().pool.query<{ status: string }>('SELECT status FROM appointments WHERE id = $1', [COMPLETED_ID]);
    expect(rows).toEqual([{ status: 'completed' }]);
  });

  it.each<[string, ApiRequest]>([
    ['no body', {}],
    ['{}', { json: {} }],
    ['an empty JSON body', { rawBody: '', headers: { 'content-type': 'application/json' } }],
    ['invalid JSON', { rawBody: '{not json', headers: { 'content-type': 'application/json' } }],
    ['plain text', { rawBody: 'please cancel', headers: { 'content-type': 'text/plain' } }],
    ['unknown fields', { json: { tenant_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', status: 'completed' } }],
    ['plain text over 1 MiB', { rawBody: 'x'.repeat(OVER_ONE_MIB), headers: { 'content-type': 'text/plain' } }],
    ['JSON over 1 MiB', { rawBody: `{"pad":"${'x'.repeat(OVER_ONE_MIB)}"}`, headers: { 'content-type': 'application/json' } }],
  ])('cancel ignores its body (%s) → 200 cancelled', async (_name, request) => {
    const appointment = await book();

    const response = await cancel(appointment.id, request);

    expectSuccess(response, 200, { ...appointment, status: 'cancelled' });
  });
});
