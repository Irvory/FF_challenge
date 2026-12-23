const ParkingSchedule = (() => {
  const DAY = 1440;
  const WEEK = 7 * DAY;
  const SOS_INTERVAL = 15;
  const defaults = { day: 5, start: 540, end: 1080, offsets: [1440, 555, 30] };
  // Represent Moscow wall time on a UTC calendar for both clock modes.
  const parse = (value) => Date.parse(value + 'Z') / 60000;
  const format = (minute) => new Date(minute * 60000).toISOString().slice(0, 16);
  const moscowClock = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

  function currentMinute() {
    const parts = Object.fromEntries(moscowClock.formatToParts(new Date()).map(({ type, value }) => [type, value]));
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) / 60000;
  }

  function windows(settings, from, to) {
    const dayStart = Math.floor(from / DAY) * DAY;
    const weekday = new Date(dayStart * 60000).getUTCDay();
    const thisWeek = dayStart + ((settings.day - weekday + 7) % 7) * DAY;
    const duration = (settings.end - settings.start + DAY) % DAY;
    const result = [];
    for (let start = thisWeek - 2 * WEEK + settings.start; start <= to + WEEK; start += WEEK) {
      result.push({ start, end: start + duration });
    }
    return result;
  }

  function period(settings, now) {
    const nearby = windows(settings, now, now + DAY);
    return {
      active: nearby.find(({ start, end }) => start <= now && now < end),
      upcoming: nearby.find(({ start }) => start > now),
    };
  }

  function reminders(settings, start) {
    const byTime = new Map();
    settings.offsets.forEach((offset, index) => {
      const time = start - offset;
      if (!byTime.has(time)) byTime.set(time, { kind: 'reminder', time, index, start });
    });
    return [...byTime.values()].sort((left, right) => left.time - right.time);
  }

  function collect(settings, parkedAt, sosFrom, from, to) {
    if (parkedAt === null) return [];
    const events = [];
    for (const { start, end } of windows(settings, from, to)) {
      events.push(...reminders(settings, start).filter(({ time }) => from < time && time <= to && time >= parkedAt));
      const first = Math.max(start, sosFrom);
      const elapsed = Math.max(0, Math.floor((from - first) / SOS_INTERVAL) + 1);
      for (let time = first + elapsed * SOS_INTERVAL; time < end && time <= to; time += SOS_INTERVAL) {
        events.push({ kind: 'sos', time });
      }
    }
    return events.sort((left, right) => left.time - right.time);
  }

  function demoStart(settings) {
    const reference = parse('2026-12-20T00:00');
    const start = period(settings, reference - 1).upcoming.start;
    return start - Math.max(...settings.offsets) - SOS_INTERVAL;
  }

  return { DAY, WEEK, SOS_INTERVAL, defaults, parse, format, currentMinute, period, reminders, collect, demoStart };
})();
