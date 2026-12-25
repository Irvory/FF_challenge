import '../stage-2/app/schedule.js';

const schedule = globalThis.ParkingSchedule;
const MINUTE = 60_000;

export function nextDelivery(state, now, lastTime = -Infinity) {
  if (state.parkedAt === null) return null;
  const wallNow = schedule.wallMinuteAt(now);
  const from = Math.max(wallNow - 1, lastTime);
  const horizon = Math.max(wallNow + 8 * schedule.DAY, state.settings.range?.start ?? wallNow);
  const event = schedule.collect(state.settings, state.parkedAt, state.sosFrom, from, horizon)[0];
  if (!event) return null;
  const window = event.kind === 'sos' ? schedule.period(state.settings, event.time).active : null;
  const deadline = event.kind === 'sos' ? window.end : event.start;
  const minuteStart = Math.floor(now / MINUTE) * MINUTE;
  const instant = minute => minuteStart + (minute - wallNow) * MINUTE;
  return {
    event,
    due: instant(event.time),
    expires: event.kind === 'reminder'
      ? Math.min(instant(deadline), instant(event.time) + 15 * MINUTE)
      : Math.min(instant(deadline), instant(event.time) + 2 * MINUTE),
  };
}

export function notificationFor({ kind, time, start }) {
  if (kind === 'test') return {
    title: 'ПаркОкно · проверка пушей',
    body: 'Телефон получил тестовое уведомление.',
    tag: 'parking-test-' + time,
  };
  if (kind === 'sos') return {
    title: 'ПаркОкно · SOS',
    body: 'Ограничение парковки уже действует. Переставь машину и отметь отъезд.',
    tag: 'parking-sos-' + time,
  };
  const remaining = start - time;
  const days = Math.floor(remaining / schedule.DAY);
  const hours = Math.floor((remaining % schedule.DAY) / 60);
  const minutes = remaining % 60;
  const duration = [days && days + ' д', hours && hours + ' ч', minutes && minutes + ' мин'].filter(Boolean).join(' ');
  return {
    title: 'ПаркОкно · напоминание',
    body: 'До ограничения парковки ' + duration + '.',
    tag: 'parking-reminder-' + time,
  };
}
