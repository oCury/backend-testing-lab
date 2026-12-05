export const AppointmentStatus = {
  Scheduled: 'scheduled',
  Cancelled: 'cancelled',
  Completed: 'completed',
} as const;

export type AppointmentStatus = (typeof AppointmentStatus)[keyof typeof AppointmentStatus];
