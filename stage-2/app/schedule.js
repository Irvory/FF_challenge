const ParkingSchedule = (() => {
  const DAY = 1440;
  const WEEK = 7 * DAY;
  const SOS_INTERVAL = 15;
  const defaults = { day: 5, start: 540, end: 1080, quarterHour: false, exact: true, times: [540, 1425, 510] };
  // Represent Moscow wall time on a UTC calendar for both clock modes.
  const parse = (value) => Date.parse(value + 'Z') / 60000;
  const format = (minute) => new Date(minute * 60000).toISOString().slice(0, 16);
  const firstDateMinute = parse('0001-01-01T00:00');
  const lastDateMinute = parse('9999-12-31T23:59');
  const validRange = (range) => Number.isInteger(range?.start) && Number.isInteger(range?.end)
    && firstDateMinute <= range.start && range.start < range.end && range.end <= lastDateMinute;
  const timeOfDay = (minute) => (minute % DAY + DAY) % DAY;
  const endDay = ({ day, start, end, endDay }) => endDay ?? (day + Number(end < start)) % 7;
  const weeklyStart = ({ day, start }) => day * DAY + start;
  function weeklyDuration(settings) {
    const finishDay = endDay(settings);
    if (finishDay === settings.day) return settings.end - settings.start;
    return (finishDay * DAY + settings.end - weeklyStart(settings) + WEEK) % WEEK;
  }
  const moscowClock = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

  function wallMinuteAt(instant) {
    const parts = Object.fromEntries(moscowClock.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) / 60000;
  }
  const currentMinute = () => wallMinuteAt(Date.now());

  function windows(settings, from, to) {
    if (settings.range) return [settings.range];
    const dayStart = Math.floor(from / DAY) * DAY;
    const weekday = new Date(dayStart * 60000).getUTCDay();
    const thisWeek = dayStart + ((settings.day - weekday + 7) % 7) * DAY;
    const duration = weeklyDuration(settings);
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

  function configuredReminders(settings) {
    if (settings.slots) return settings.slots;
    const start = settings.range?.start ?? weeklyStart(settings);
    return settings.times.map((minute) => {
      if (minute === null) return null;
      const instant = start - ((timeOfDay(start) - minute + DAY) % DAY || DAY);
      return settings.range ? instant : (instant + WEEK) % WEEK;
    });
  }

  function reminderOffset(settings, slot) {
    return settings.range ? settings.range.start - slot : (weeklyStart(settings) - slot + WEEK) % WEEK;
  }

  function validReminder(settings, slot, maxOffset = DAY) {
    if (!Number.isInteger(slot)) return false;
    if (settings.range && slot < firstDateMinute) return false;
    if (!settings.range && (slot < 0 || slot >= WEEK)) return false;
    const offset = reminderOffset(settings, slot);
    const available = settings.range ? maxOffset : Math.min(maxOffset, WEEK - weeklyDuration(settings));
    return offset > 0 && offset <= available;
  }

  function reminderTime(settings, slot, start) {
    return validReminder(settings, slot) ? start - reminderOffset(settings, slot) : null;
  }

  function reminders(settings, start) {
    const byTime = new Map();
    const available = settings.range ? Infinity : WEEK - weeklyDuration(settings);
    const add = (offset, index) => {
      const time = start - offset;
      if (!byTime.has(time)) byTime.set(time, { kind: 'reminder', time, index, start });
    };
    if (settings.exact) {
      configuredReminders(settings).forEach((slot, index) => {
        const time = reminderTime(settings, slot, start);
        if (time !== null) add(start - time, index);
      });
    }
    if (settings.quarterHour) [60, 45, 30, 15].filter(offset => offset <= available).forEach(offset => add(offset, null));
    return [...byTime.values()].sort((left, right) => left.time - right.time);
  }

  function nextReminder(settings, start, now, parkedAt) {
    return reminders(settings, start).find(({ time }) => parkedAt === null
      ? time >= now
      : time > now && time >= parkedAt);
  }

  function migrateSettings(settings) {
    if (!Array.isArray(settings.offsets)) return settings;
    const { offsets, ...rest } = settings;
    const times = offsets.map(offset => offset > 0 && offset <= DAY ? (settings.start - offset + DAY) % DAY : null);
    return { ...rest, quarterHour: false, exact: times.some(minute => minute !== null), times };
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
    const start = settings.range?.start ?? period(settings, currentMinute() - 1).upcoming.start;
    const beforeReminder = (reminders(settings, start)[0]?.time ?? start) - SOS_INTERVAL;
    return settings.range ? beforeReminder : Math.max(beforeReminder, start - (WEEK - weeklyDuration(settings)));
  }

  return { DAY, SOS_INTERVAL, defaults, parse, format, timeOfDay, endDay, weeklyDuration, validRange,
    configuredReminders, validReminder, reminderTime, currentMinute, wallMinuteAt, period, reminders, nextReminder,
    collect, demoStart, migrateSettings };
})();
globalThis.ParkingSchedule = ParkingSchedule;
