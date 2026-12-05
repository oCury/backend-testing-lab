import type { AppointmentRepository } from '../../src/application/ports.ts';

// Stub: every call fails with the given error, as a repository does when its database is down.
export function repositoryFailingWith(error: Error): AppointmentRepository {
  return {
    create: () => Promise.reject(error),
    findById: () => Promise.reject(error),
    listScheduledForDoctor: () => Promise.reject(error),
    cancelIfScheduled: () => Promise.reject(error),
  };
}
