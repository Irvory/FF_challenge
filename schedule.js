const ParkingSchedule = (() => {
  const DAY = 1440;
  const WEEK = 7 * DAY;
  const SOS_INTERVAL = 15;
  const defaults = { day: 5, start: 540, end: 1080, offsets: [1440, 555, 30] };
  // Store simulated Moscow wall time as minutes on a UTC calendar.
  const parse = (value) => Date.parse(value + 'Z') / 60000;
  const format = (minute) => new Date(minute * 60000).toISOString().slice(0, 16);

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

  function collect(settings, parkedAt, sosFrom, from, to) {
    if (parkedAt === null) return [];
    const events = [];
    for (const { start, end } of windows(settings, from, to)) {
      settings.offsets.forEach((offset, index) => {
        const time = start - offset;
        if (from < time && time <= to && time >= parkedAt) {
          events.push({ kind: 'reminder', time, index, start });
        }
      });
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

  return { DAY, WEEK, SOS_INTERVAL, defaults, parse, format, period, collect, demoStart };
})();
