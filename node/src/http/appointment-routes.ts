import type { FastifyInstance } from 'fastify';
import type { AppointmentService } from '../application/appointment-service.ts';
import type { TenantId } from '../domain/ids.ts';
import { toAppointmentDto } from './appointment-dto.ts';
import type { AuthAdapter } from './auth.ts';
import { success } from './envelope.ts';
import { HttpProblem } from './http-errors.ts';
import { HttpStatus } from './http-status.ts';
import { registerBodyDiscarder, requireJsonBody } from './request-body.ts';
import { createAppointmentBody, idPathParams, validate } from './schemas.ts';

declare module 'fastify' {
  interface FastifyRequest {
    tenantId: TenantId;
  }
}

export interface RouteDependencies {
  readonly service: AppointmentService;
  readonly auth: AuthAdapter;
}

// Each handler follows the contract's validation order (§5): authentication (onRequest hook, before
// the body is even parsed) → JSON body → schema → domain rules (in the service) → persistence.
export function registerAppointmentRoutes(routes: FastifyInstance, { service, auth }: RouteDependencies): void {
  routes.addHook('onRequest', (request, _reply, done) => {
    const tenantId = auth.resolveTenant(request.headers.authorization);
    if (tenantId === null) {
      done(HttpProblem.unauthenticated());
      return;
    }
    request.tenantId = tenantId;
    done();
  });

  routes.post('/appointments', async (request, reply) => {
    const body = validate(createAppointmentBody, requireJsonBody(request.body));
    const appointment = await service.create({
      tenantId: request.tenantId,
      doctorId: body.doctor_id,
      patientId: body.patient_id,
      scheduledAt: body.scheduled_at,
    });
    return reply.code(HttpStatus.Created).send(success(toAppointmentDto(appointment)));
  });

  routes.get('/appointments/:id', async (request, reply) => {
    const { id } = validate(idPathParams, request.params);
    const appointment = await service.getById(request.tenantId, id);
    return reply.code(HttpStatus.Ok).send(success(toAppointmentDto(appointment)));
  });

  routes.get('/doctors/:id/appointments', async (request, reply) => {
    const { id } = validate(idPathParams, request.params);
    const appointments = await service.listScheduledForDoctor(request.tenantId, id);
    return reply.code(HttpStatus.Ok).send(success(appointments.map(toAppointmentDto)));
  });

  // The body is ignored: none, {}, anything else, of any size (behavioral-contract §4.4). A child
  // context keeps the authentication hook but swaps the JSON parser for one that drains the body.
  void routes.register((cancelRoutes) => {
    registerBodyDiscarder(cancelRoutes);
    cancelRoutes.post('/appointments/:id/cancel', async (request, reply) => {
      const { id } = validate(idPathParams, request.params);
      const appointment = await service.cancel(request.tenantId, id);
      return reply.code(HttpStatus.Ok).send(success(toAppointmentDto(appointment)));
    });
    return Promise.resolve();
  });
}
