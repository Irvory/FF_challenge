const schedule = ParkingSchedule;
const testStorageKey = 'parking-prototype-v1';
const liveStorageKey = 'parking-live-v1';
const $ = (id) => document.getElementById(id);
const weekdays = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const ordinal = ['Первое', 'Второе', 'Третье'];
const alertText = 'SOS. Ограничение уже началось. Если машина ещё на участке, переставь её.';

function freshState(settings, now) {
  return { settings, now, parkedAt: null, sosFrom: null, reminder: null, history: [] };
}

function readState(key, fallback) {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : fallback;
  } catch {
    $('storage-warning').hidden = false;
    return fallback;
  }
}

const initialTime = schedule.currentMinute();
let liveState = readState(liveStorageKey, freshState(structuredClone(schedule.defaults), initialTime));
liveState.now = initialTime;
let testState;
let isTest = false;
let state = liveState;
let renderedHistory;
let settingsDirty = false;
let settingsOpen = false;

function saveState() {
  if (isTest) testState = state;
  else liveState = state;
  try {
    localStorage.setItem(isTest ? testStorageKey : liveStorageKey, JSON.stringify(state));
  } catch {
    $('storage-warning').hidden = false;
  }
}

function clockLabel(minute) {
  const hours = String(Math.floor(minute / 60)).padStart(2, '0');
  const minutes = String(minute % 60).padStart(2, '0');
  return hours + ':' + minutes;
}

function clockMinutes(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function durationLabel(duration) {
  const days = Math.floor(duration / schedule.DAY);
  const hours = Math.floor((duration % schedule.DAY) / 60);
  const minutes = duration % 60;
  return [days && days + ' д', hours && hours + ' ч', minutes && minutes + ' мин'].filter(Boolean).join(' ') || '0 мин';
}

const dateLabel = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

function showDate(minute) {
  return dateLabel.format(new Date(minute * 60000));
}

function renderAnalogClock(now) {
  const minuteOfDay = now % schedule.DAY;
  const face = $('analog-clock');
  face.style.setProperty('--hour-angle', (minuteOfDay % 720) / 2 + 'deg');
  face.style.setProperty('--minute-angle', (minuteOfDay % 60) * 6 + 'deg');
  $('analog-label').textContent = isTest ? 'Тестовое время' : 'Время Санкт-Петербурга';
  $('analog-time').dateTime = schedule.format(now);
  $('analog-time').textContent = clockLabel(minuteOfDay);
}

function render() {
  const { settings, now, parkedAt, sosFrom, reminder, history } = state;
  const { active, upcoming } = schedule.period(settings, now);
  const parked = parkedAt !== null;
  const showingSos = Boolean(active && parked);
  const overnight = settings.end < settings.start ? ' следующего дня' : '';
  $('restriction').textContent = weekdays[settings.day] + ', ' + clockLabel(settings.start) + ' — ' + clockLabel(settings.end) + overnight;
  renderAnalogClock(now);
  $('status').classList.toggle('sos', showingSos);
  $('status').dataset.countdown = String(!active);
  $('status-label').textContent = showingSos ? 'SOS' : active ? 'Ограничение действует' : 'До ограничения осталось:';
  $('status-value').textContent = showingSos ? 'Ограничение уже действует' : active ? 'До ' + clockLabel(settings.end) : durationLabel(upcoming.start - now);
  if (showingSos) {
    const elapsed = (now - Math.max(active.start, sosFrom)) % schedule.SOS_INTERVAL;
    const untilNext = schedule.SOS_INTERVAL - elapsed;
    $('status-detail').textContent = now + untilNext < active.end
      ? 'Следующее SOS через ' + durationLabel(untilNext)
      : 'Повторы прекратятся в ' + clockLabel(settings.end);
  } else {
    const nextReminder = parked && !active
      ? schedule.reminders(settings, upcoming.start).find(({ time }) => time > now)
      : null;
    $('status-detail').textContent = !parked ? ''
      : nextReminder ? 'Следующее напоминание — ' + showDate(nextReminder.time)
      : 'Следующее оповещение — SOS в начале ограничения.';
  }
  $('parking').textContent = parked ? 'Уехал' : 'Припарковался';
  $('parking').dataset.parked = String(parked);
  $('edit-schedule').hidden = parked;
  renderSettings();
  $('parking-hint').hidden = parked;
  const banner = $('reminder-banner');
  const showReminder = parked && !active && reminder?.start === upcoming.start;
  banner.hidden = !showReminder;
  banner.textContent = showReminder ? 'Напоминание · До ограничения ' + durationLabel(upcoming.start - now) : '';
  $('clock-title').textContent = isTest ? 'Тестовые часы' : 'Время Санкт-Петербурга';
  $('current-time').textContent = showDate(now);
  $('clock-mode').textContent = isTest ? 'Выйти из тестового режима' : 'Включить тестовый режим';
  $('clock-mode').setAttribute('aria-expanded', String(isTest));
  $('test-badge').hidden = !isTest;
  $('notification-note').textContent = isTest
    ? 'Передвинь тестовые часы, чтобы увидеть напоминания.'
    : 'Напоминания видны на открытой странице. Пуши на телефон пока не подключены.';
  $('clock').hidden = !isTest;
  $('reset').hidden = !isTest;
  $('test-parking').hidden = !isTest;
  if (isTest) {
    $('test-parking').classList.toggle('sos', showingSos);
    $('test-parking-toggle').textContent = parked ? 'Завершить тестовую парковку' : 'Отметить тестовую парковку';
    $('test-parking-status').textContent = showingSos
      ? 'SOS. Ограничение действует, машина отмечена как припаркованная.'
      : active
        ? 'Ограничение уже действует. Отметьте тестовую парковку, чтобы увидеть SOS.'
        : 'До начала ограничения ' + durationLabel(upcoming.start - now) + '.';
  }
  if (history === renderedHistory) return;
  renderedHistory = history;
  $('empty').hidden = history.length > 0;
  $('notifications').replaceChildren(...history.slice().reverse().map((event) => {
    const item = document.createElement('li');
    const message = event.kind === 'sos' ? alertText
      : ordinal[event.index] + ' напоминание. До ограничения ' + durationLabel(event.start - event.time) + '.';
    item.textContent = showDate(event.time) + ' — ' + message;
    return item;
  }));
}

function fillSettings() {
  settingsDirty = false;
  $('parking-hint').textContent = 'Проверьте расписание ограничений, а потом отметьте парковку.';
  $('day').value = state.settings.day;
  $('start').value = clockLabel(state.settings.start);
  $('end').value = clockLabel(state.settings.end);
  state.settings.offsets.forEach((offset, index) => {
    $('hours-' + index).value = Math.floor(offset / 60);
    $('minutes-' + index).value = offset % 60;
  });
}

function renderSettings() {
  const visible = settingsOpen && state.parkedAt === null;
  $('schedule-panel').hidden = !visible;
  $('edit-schedule').setAttribute('aria-expanded', String(visible));
}

$('edit-schedule').addEventListener('click', () => {
  settingsOpen = !settingsOpen;
  renderSettings();
});

function appendEvents(events) {
  if (!events.length) return;
  state.history = state.history.concat(events).slice(-100);
  const latest = events.at(-1);
  state.reminder = latest.kind === 'reminder' ? latest : null;
}

function recordReminderDueNow() {
  const { settings, now, parkedAt } = state;
  if (parkedAt === null) return;
  const { upcoming } = schedule.period(settings, now);
  const due = schedule.reminders(settings, upcoming.start).find(({ time }) => time === now);
  if (!due) return;
  const delivered = state.history.find(({ kind, time, start }) => kind === 'reminder' && time === now && start === due.start);
  if (delivered) state.reminder = delivered;
  else appendEvents([due]);
}

function commit() {
  saveState();
  render();
}

function fillTestClock() {
  const [date, time] = schedule.format(state.now).split('T');
  $('test-date').value = date;
  $('test-time').value = time;
}

function synchronizeLiveClock() {
  if (isTest) return;
  const now = schedule.currentMinute();
  if (now === state.now) return;
  if (now > state.now) {
    appendEvents(schedule.collect(state.settings, state.parkedAt, state.sosFrom, state.now, now));
  }
  state.now = now;
  commit();
}

$('clock-mode').addEventListener('click', () => {
  if (isTest) {
    isTest = false;
    state = liveState;
    state.now = schedule.currentMinute();
    recordReminderDueNow();
    saveState();
  } else {
    synchronizeLiveClock();
    if (!testState) {
      const settings = structuredClone(liveState.settings);
      testState = readState(testStorageKey, freshState(settings, schedule.demoStart(settings)));
    }
    isTest = true;
    state = testState;
  }
  $('clock-result').textContent = '';
  $('settings-result').textContent = '';
  settingsOpen = false;
  fillSettings();
  if (isTest) fillTestClock();
  render();
});

function advance(target) {
  if (!isTest) return;
  const result = $('clock-result');
  if (!Number.isFinite(target) || target < schedule.parse('2000-01-01T00:00') || target > schedule.parse('2099-12-31T23:59')) {
    result.textContent = 'Выбери дату с 2000 по 2099 год и укажи время.';
    return;
  }
  if (target < state.now) {
    state = freshState(state.settings, target);
    result.textContent = 'Начат новый тест. Тестовое расписание сохранено.';
    fillTestClock();
    commit();
    return;
  }
  const events = schedule.collect(state.settings, state.parkedAt, state.sosFrom, state.now, target);
  appendEvents(events);
  state.now = target;
  result.textContent = events.length ? 'Новых уведомлений: ' + events.length : 'Новых уведомлений нет.';
  fillTestClock();
  commit();
}

function toggleParking() {
  synchronizeLiveClock();
  if (state.parkedAt !== null) {
    state.parkedAt = null;
    state.sosFrom = null;
    state.reminder = null;
  } else {
    if (settingsDirty) {
      $('parking-hint').textContent = 'Сначала сохраните расписание, затем отметьте парковку.';
      settingsOpen = true;
      renderSettings();
      $('settings').querySelector('button[type="submit"]').focus();
      return;
    }
    state.parkedAt = state.now;
    state.sosFrom = state.now;
    settingsOpen = false;
    if (schedule.period(state.settings, state.now).active) {
      appendEvents([{ kind: 'sos', time: state.now }]);
    }
    recordReminderDueNow();
  }
  commit();
}

$('parking').addEventListener('click', toggleParking);
$('test-parking-toggle').addEventListener('click', () => {
  if (isTest) toggleParking();
});

$('clock').addEventListener('submit', (event) => {
  event.preventDefault();
  advance(schedule.parse($('test-date').value + 'T' + $('test-time').value));
});
$('advance').addEventListener('click', () => advance(state.now + 15));
$('reset').addEventListener('click', () => {
  if (!isTest) return;
  state = freshState(state.settings, schedule.demoStart(state.settings));
  $('clock-result').textContent = 'Тест сброшен. Расписание сохранено.';
  fillTestClock();
  commit();
});

$('settings').addEventListener('input', () => {
  settingsDirty = true;
  $('parking-hint').textContent = 'Сначала сохраните расписание, затем отметьте парковку.';
});

$('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  synchronizeLiveClock();
  if (state.parkedAt !== null) return;
  const result = $('settings-result');
  const next = {
    day: Number($('day').value),
    start: clockMinutes($('start').value),
    end: clockMinutes($('end').value),
    offsets: [0, 1, 2].map((index) => Number($('hours-' + index).value) * 60 + Number($('minutes-' + index).value)),
  };
  if (next.start === next.end || next.offsets.some((offset) => offset < 1 || offset > schedule.WEEK)) {
    result.textContent = 'Начало и конец должны отличаться. Интервал напоминания — от минуты до 7 суток.';
    return;
  }
  state.settings = next;
  fillSettings();
  result.textContent = '';
  $('parking-hint').textContent = 'Расписание сохранено. Теперь можно отметить парковку.';
  settingsOpen = false;
  commit();
  $('edit-schedule').focus();
});

fillSettings();
recordReminderDueNow();
commit();
window.setInterval(synchronizeLiveClock, 1000);
window.addEventListener('focus', synchronizeLiveClock);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) synchronizeLiveClock();
});
