import { appointmentRepositoryContract } from '../../contract/appointment-repository.contract.ts';
import { InMemoryAppointmentRepository } from '../../support/in-memory-appointment-repository.ts';

appointmentRepositoryContract('in-memory fake', () => Promise.resolve(new InMemoryAppointmentRepository()));
