export function appointmentReminder(input: {
  patientName: string;
  facilityName: string;
  clinic: string;
  scheduledAt: Date;
}) {
  const firstName = input.patientName.trim().split(/\s+/)[0] || "there";
  const when = input.scheduledAt.toLocaleString("en-KE", {
    timeZone: "Africa/Nairobi",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Hello ${firstName}, this is a reminder of your ${input.clinic} appointment at ${input.facilityName} on ${when}. Please arrive 15 minutes early. Reply or call the facility if you need to reschedule.`;
}

/**
 * Refill reminder. It does not name the medicine: phones are shared, so the message says only
 * that a refill is due.
 */
export function refillReminder(input: { patientName: string; facilityName: string; scheduledAt: Date }) {
  const firstName = input.patientName.trim().split(/\s+/)[0] || "there";
  const when = input.scheduledAt.toLocaleString("en-KE", {
    timeZone: "Africa/Nairobi",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Hello ${firstName}, this is a reminder that your medicine refill is due at ${input.facilityName} on ${when}. Please come so you do not run out. Reply or call the facility if you need to change the date.`;
}

export function maskContact(value: string) {
  const visible = value.replace(/\s/g, "");
  return visible.length <= 4 ? "****" : `${visible.slice(0, 3)}***${visible.slice(-3)}`;
}
