const schedule = ParkingSchedule;
const testStorageKey = 'parking-prototype-v1';
const liveStorageKey = 'parking-live-v1';
const $ = (id) => document.getElementById(id);
const weekdays = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const ordinal = ['Первое', 'Второе', 'Третье'];
const alertText = 'SOS. Ограничение уже началось. Если машина ещё на участке, переставь её.';

function freshState(settings, now) {
  return { settings, now, parkedAt: null, sosFrom: null, departedWindow: null, history: [], readNotifications: [] };
}

function restoreState(saved) {
  const restored = JSON.parse(saved);
  restored.settings = schedule.migrateSettings(restored.settings);
  restored.readNotifications ??= [];
  return restored;
}

function readState(key, fallback) {
  try {
    const saved = localStorage.getItem(key);
    return saved ? restoreState(saved) : fallback;
  } catch {
    $('storage-warning').hidden = false;
    return fallback;
  }
}

const initialTime = schedule.currentMinute();
let liveState = readState(liveStorageKey, freshState(structuredClone(schedule.defaults), initialTime));
let liveSnapshot;
let testState;
let isTest = false;
let liveTestStartedAt = null;
let state = liveState;
let renderedNotifications;
let settingsDirty = false;
let settingsOpen = false;
let notificationsOpen = false;
let notificationFilter = 'new';
let parkingHint = '';
let cityName = '';
let bellState;
let bellAnimation;

function persistState(key, value) {
  try {
    const snapshot = JSON.stringify(value);
    localStorage.setItem(key, snapshot);
    if (key === liveStorageKey) liveSnapshot = snapshot;
  } catch {
    $('storage-warning').hidden = false;
  }
}

function refreshLiveState() {
  try {
    const snapshot = localStorage.getItem(liveStorageKey);
    if (snapshot === liveSnapshot) return false;
    liveSnapshot = snapshot;
    if (!snapshot) return false;
    liveState = restoreState(snapshot);
    if (!isTest) {
      state = liveState;
      if (!settingsDirty) fillSettings();
    }
    return true;
  } catch {
    $('storage-warning').hidden = false;
    return false;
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
const rangeDateLabel = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function showDate(minute) {
  return dateLabel.format(new Date(minute * 60000));
}

function notificationMessage(event) {
  if (event.kind === 'sos') return alertText;
  const label = event.index === null ? 'Напоминание' : ordinal[event.index] + ' напоминание';
  return label + '. До ограничения ' + durationLabel(event.start - event.time) + '.';
}

function notificationId(event) {
  return [event.kind, event.time, event.start ?? ''].join(':');
}

function unreadNotifications() {
  const readIds = new Set(state.readNotifications);
  return state.history.filter(event => !readIds.has(notificationId(event)));
}

function markNotificationsRead(ids) {
  synchronizeLiveClock();
  const readIds = new Set(state.readNotifications);
  ids.forEach(id => readIds.add(id));
  state.readNotifications = [...readIds];
  commit();
}

function animateNotificationBell(unread) {
  const changed = bellState?.test === isTest && bellState.history !== state.history
    && unread.some(event => !bellState.ids.has(notificationId(event)));
  if (bellState?.test !== isTest || bellState.history !== state.history) {
    bellState = { test: isTest, history: state.history, ids: new Set(state.history.map(notificationId)) };
  }
  if (!changed || notificationsOpen || settingsOpen || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const bell = $('notifications-open').querySelector('.bell-icon');
  bellAnimation?.cancel();
  bellAnimation = bell.animate([
    { transform: 'rotate(0)' },
    { transform: 'rotate(-20deg)' },
    { transform: 'rotate(16deg)' },
    { transform: 'rotate(-9deg)' },
    { transform: 'rotate(6deg)' },
    { transform: 'rotate(0)' },
  ], { duration: 550, easing: 'ease-in-out' });
}

function renderNotifications() {
  const unread = unreadNotifications();
  animateNotificationBell(unread);
  const count = unread.length;
  $('notifications-count').textContent = count;
  $('notifications-count').hidden = count === 0;
  $('notifications-open').setAttribute('aria-label', count ? 'Уведомления, непрочитанных: ' + count : 'Уведомления');
  $('notifications-open').setAttribute('aria-expanded', String(notificationsOpen));
  $('notifications-panel').hidden = !notificationsOpen;
  $('parking-title').closest('.parking-card').classList.toggle('notifications-open', notificationsOpen);
  if (!notificationsOpen) return;
  const isNew = notificationFilter === 'new';
  $('notifications-title').textContent = isTest ? 'Тестовые уведомления' : 'Уведомления';
  $('notifications-new').textContent = count ? 'Новые (' + count + ')' : 'Новые';
  $('notifications-new').setAttribute('aria-pressed', String(isNew));
  $('notifications-all').setAttribute('aria-pressed', String(!isNew));
  const previous = renderedNotifications;
  if (previous?.history === state.history && previous.read === state.readNotifications && previous.filter === notificationFilter) return;
  renderedNotifications = { history: state.history, read: state.readNotifications, filter: notificationFilter };
  const events = isNew ? unread : state.history;
  $('empty').hidden = events.length > 0;
  $('empty').textContent = isNew
    ? 'Новых уведомлений нет.'
    : 'Здесь появятся напоминания и SOS после того, как ты отметишь парковку.';
  const unreadIds = new Set(unread.map(notificationId));
  $('notifications').replaceChildren(...events.slice().reverse().map(event => {
    const item = document.createElement('li');
    const id = notificationId(event);
    const timestamp = document.createElement('time');
    timestamp.dateTime = schedule.format(event.time);
    timestamp.textContent = showDate(event.time);
    const message = document.createElement('p');
    message.textContent = notificationMessage(event);
    item.append(timestamp, message);
    if (unreadIds.has(id)) {
      const read = document.createElement('button');
      read.type = 'button';
      read.textContent = 'Отметить прочитанным';
      read.addEventListener('click', () => {
        markNotificationsRead([id]);
        ($('notifications').querySelector('button') || $(isNew ? 'notifications-new' : 'notifications-all')).focus();
      });
      item.append(read);
    }
    return item;
  }));
}

function selectNotificationFilter(filter) {
  notificationFilter = filter;
  renderNotifications();
}

$('notifications-open').addEventListener('click', () => {
  synchronizeLiveClock();
  notificationsOpen = true;
  selectNotificationFilter(unreadNotifications().length ? 'new' : 'all');
  $('notifications-title').focus();
});
$('notifications-back').addEventListener('click', () => {
  notificationsOpen = false;
  renderNotifications();
  $('notifications-open').focus();
});
$('notifications-new').addEventListener('click', () => selectNotificationFilter('new'));
$('notifications-all').addEventListener('click', () => selectNotificationFilter('all'));

function localClockMinute() {
  const date = new Date();
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()) / 60000;
}

function renderAnalogClock(scheduleTime) {
  const now = isTest ? scheduleTime : localClockMinute();
  const minuteOfDay = now % schedule.DAY;
  const face = $('analog-clock');
  face.style.setProperty('--hour-angle', (minuteOfDay % 720) / 2 + 'deg');
  face.style.setProperty('--minute-angle', (minuteOfDay % 60) * 6 + 'deg');
  $('analog-label').textContent = isTest ? 'тестовое время' : cityName || 'Местное время';
  $('analog-time').dateTime = schedule.format(now);
  const day = new Date(now * 60000).getUTCDay();
  $('analog-time').textContent = weekdays[day].toLowerCase() + ', ' + clockLabel(minuteOfDay);
  $('restriction-zone').hidden = isTest || now === scheduleTime;
}

$('locate-city').addEventListener('click', async () => {
  const button = $('locate-city');
  const result = $('city-result');
  button.disabled = true;
  result.textContent = 'Определяю город…';
  try {
    if (!navigator.geolocation) throw new Error('Geolocation unavailable');
    const { coords } = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000 });
    });
    const endpoint = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
    endpoint.search = new URLSearchParams({
      latitude: String(coords.latitude), longitude: String(coords.longitude), localityLanguage: 'ru',
    });
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(8000), referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('City lookup failed');
    const data = await response.json();
    const city = [data.city, data.locality].find(value => typeof value === 'string' && value.trim());
    if (!city) throw new Error('City unavailable');
    cityName = city.trim();
    result.textContent = 'Город: ' + cityName;
    renderAnalogClock(state.now);
  } catch {
    result.textContent = 'Не удалось определить город. Часы показывают местное время устройства.';
  } finally {
    button.disabled = false;
  }
});

function render() {
  const { settings, now, parkedAt, sosFrom, departedWindow } = state;
  const { active, upcoming } = schedule.period(settings, now);
  const parked = parkedAt !== null;
  const showingSos = Boolean(active && parked);
  const blocked = Boolean(active && !parked);
  const rangeEnded = !active && !upcoming;
  const departedDuringRestriction = blocked && departedWindow === active.start;
  const card = $('parking-title').closest('.parking-card');
  const phase = showingSos ? 'sos' : blocked ? 'blocked' : parked ? 'parked' : 'ready';
  const previousPhase = card.dataset.phase;
  const showSosOverNotifications = showingSos && previousPhase !== phase && notificationsOpen;
  if (previousPhase !== phase) {
    const parkingTransition = (previousPhase === 'ready' && phase === 'parked')
      || (previousPhase === 'parked' && phase === 'ready');
    card.classList.toggle('parking-transition', parkingTransition);
    card.dataset.phase = phase;
  }
  if (showSosOverNotifications) notificationsOpen = false;
  const restrictionEnd = active && (settings.range
    ? rangeDateLabel.format(active.end * 60000)
    : clockLabel(settings.end) + (
      Math.floor(active.end / schedule.DAY) > Math.floor(now / schedule.DAY) ? ' завтра' : ''
    ));
  $('parking-title').textContent = showingSos ? 'Ограничения уже действуют!'
    : blocked ? 'Ограничения парковки до ' + restrictionEnd
    : parked ? 'Собираешься уехать?'
    : rangeEnded ? 'Ограничение завершилось' : 'Привет, готов припарковаться?';
  $('parking-hint').textContent = showingSos ? 'Срочно перепаркуй машину, чтобы не получить штраф.'
    : blocked ? 'На участке уже действуют ограничения.'
    : parked ? 'Если ты готов покинуть место парковки, не забудь отметить, что ты уехал.'
    : rangeEnded ? 'Укажи новое расписание, чтобы получать напоминания.'
    : parkingHint || 'Укажи расписание ограничений, а потом отметь парковку.';
  const overnight = settings.end < settings.start ? ' следующего дня' : '';
  $('restriction').textContent = settings.range
    ? rangeDateLabel.format(settings.range.start * 60000) + ' — ' + rangeDateLabel.format(settings.range.end * 60000)
    : weekdays[settings.day] + ', ' + clockLabel(settings.start) + ' — ' + clockLabel(settings.end) + overnight;
  renderAnalogClock(now);
  $('status').classList.toggle('sos', Boolean(active));
  $('status').dataset.countdown = String(!active && !rangeEnded);
  $('status-label').textContent = rangeEnded ? 'Период ограничения завершён'
    : blocked ? 'Ограничения действуют ещё'
    : showingSos ? 'Ограничения действуют' : 'До ограничения осталось:';
  $('status-value').textContent = rangeEnded ? '' : durationLabel(blocked ? active.end - now
    : showingSos ? now - active.start : upcoming.start - now);
  if (showingSos) {
    const elapsed = (now - Math.max(active.start, sosFrom)) % schedule.SOS_INTERVAL;
    const untilNext = schedule.SOS_INTERVAL - elapsed;
    $('status-detail').textContent = now + untilNext < active.end
      ? 'Следующее SOS через ' + durationLabel(untilNext)
      : 'Повторы прекратятся в ' + clockLabel(schedule.timeOfDay(active.end));
  } else {
    const nextReminder = parked && upcoming
      ? schedule.reminders(settings, upcoming.start).find(({ time }) => time > now)
      : null;
    $('status-detail').textContent = !parked || rangeEnded ? ''
      : nextReminder ? 'Следующее напоминание — ' + showDate(nextReminder.time)
      : 'Следующее оповещение — SOS в начале ограничения.';
  }
  $('parking').textContent = parked ? 'Уехать' : 'Припарковаться';
  $('parking').disabled = blocked || (rangeEnded && !parked);
  $('report-parked').hidden = !blocked || departedDuringRestriction;
  $('parking').dataset.parked = String(parked);
  $('edit-schedule').hidden = parked;
  renderSettings();
  $('clock-title').textContent = isTest ? 'Тестовые часы' : 'Время Санкт-Петербурга';
  $('current-time').textContent = showDate(now);
  $('clock-mode').textContent = isTest ? 'Выйти из тестового режима' : 'Включить тестовый режим';
  $('clock-mode').setAttribute('aria-expanded', String(isTest));
  $('test-badge').hidden = !isTest;
  const latestLive = isTest ? liveState.history.at(-1) : null;
  const showLiveNotice = latestLive && latestLive.time >= liveTestStartedAt;
  $('live-test-notice').hidden = !showLiveNotice;
  $('live-test-notice').textContent = showLiveNotice
    ? 'Рабочий режим · ' + showDate(latestLive.time) + ' — ' + notificationMessage(latestLive)
    : '';
  $('notification-note').textContent = isTest
    ? 'Передвинь тестовые часы, чтобы увидеть напоминания.'
    : 'Напоминания доступны в журнале. Пуши на Android можно включить ниже.';
  $('clock').hidden = !isTest;
  $('city-lookup').hidden = isTest;
  $('push-controls').hidden = isTest;
  $('reset').hidden = !isTest;
  $('test-parking').hidden = !isTest;
  if (isTest) {
    $('test-parking').classList.toggle('sos', showingSos);
    $('test-parking-toggle').textContent = parked ? 'Завершить тестовую парковку' : 'Отметить тестовую парковку';
    $('test-parking-toggle').disabled = $('parking').disabled;
    $('test-parking-status').textContent = showingSos
      ? 'SOS. Ограничение действует, машина отмечена как припаркованная.'
      : active
        ? 'Парковка сейчас недоступна. Чтобы проверить SOS, отметь парковку до начала ограничения.'
        : rangeEnded ? 'Период ограничения завершён.'
        : 'До начала ограничения ' + durationLabel(upcoming.start - now) + '.';
  }
  renderNotifications();
  if (showSosOverNotifications) $('parking-title').focus();
}

function fillSettings() {
  settingsDirty = false;
  parkingHint = '';
  const { day, start, end, range } = state.settings;
  const weekday = range ? new Date(range.start * 60000).getUTCDay() : day;
  $('settings').querySelector('input[name="day"][value="' + weekday + '"]').checked = true;
  $('restriction-type').value = range ? 'dated' : 'weekly';
  $('start-date').value = range ? schedule.format(range.start).slice(0, 10) : '';
  $('end-date').value = range ? schedule.format(range.end).slice(0, 10) : '';
  $('start').value = clockLabel(range ? schedule.timeOfDay(range.start) : start);
  $('end').value = clockLabel(range ? schedule.timeOfDay(range.end) : end);
  $('quarter-reminders').checked = state.settings.quarterHour;
  $('exact-reminders').checked = state.settings.exact;
  state.settings.times.forEach((minute, index) => {
    $('reminder-' + index).value = minute === null ? '' : clockLabel(minute);
  });
  renderScheduleFields();
}

function renderScheduleFields() {
  const dated = $('restriction-type').value === 'dated';
  $('weekly-days').hidden = $('weekly-days').disabled = dated;
  $('restriction-dates').hidden = $('restriction-dates').disabled = !dated;
  $('exact-times').hidden = !$('exact-reminders').checked;
}

function renderSettings() {
  const visible = settingsOpen && state.parkedAt === null;
  $('schedule-panel').hidden = !visible;
  $('edit-schedule').setAttribute('aria-expanded', String(visible));
  $('parking-title').closest('.parking-card').classList.toggle('settings-open', visible);
}

$('edit-schedule').addEventListener('click', () => {
  settingsOpen = !settingsOpen;
  renderSettings();
  if (settingsOpen) $('settings-back').focus();
});

function cancelSettings() {
  fillSettings();
  $('settings-result').textContent = '';
  settingsOpen = false;
  render();
  $('edit-schedule').focus();
}

$('settings-back').addEventListener('click', cancelSettings);
$('settings-cancel').addEventListener('click', cancelSettings);

function appendEvents(target, events) {
  if (!events.length) return;
  target.history = target.history.concat(events).slice(-100);
  const retained = new Set(target.history.map(notificationId));
  target.readNotifications = target.readNotifications.filter(id => retained.has(id));
}

function recordReminderDueNow() {
  const { settings, now, parkedAt } = state;
  if (parkedAt === null) return;
  const { upcoming } = schedule.period(settings, now);
  if (!upcoming) return;
  const due = schedule.reminders(settings, upcoming.start).find(({ time }) => time === now);
  if (!due) return;
  const delivered = state.history.find(({ kind, time, start }) => kind === 'reminder' && time === now && start === due.start);
  if (delivered) return false;
  appendEvents(state, [due]);
  return true;
}

function commit(syncPush = false) {
  if (isTest) {
    testState = state;
    persistState(testStorageKey, testState);
  } else {
    if (syncPush) liveState.pushRevision = Math.max(Date.now(), (liveState.pushRevision ?? 0) + 1);
    persistState(liveStorageKey, liveState);
    if (syncPush) ParkingPush.sync(liveState);
  }
  render();
}

function fillTestClock() {
  const [date, time] = schedule.format(state.now).split('T');
  $('test-date').value = date;
  $('test-time').value = time;
}

function synchronizeLiveClock() {
  const refreshed = refreshLiveState();
  const now = schedule.currentMinute();
  const previous = liveState.now;
  if (!refreshed && now === previous) return;
  const { settings, parkedAt, sosFrom } = liveState;
  const events = now > previous ? schedule.collect(settings, parkedAt, sosFrom, previous, now) : [];
  appendEvents(liveState, events);
  liveState.now = now;
  if (events.length) persistState(liveStorageKey, liveState);
  if (!isTest || events.length || refreshed) render();
}

$('clock-mode').addEventListener('click', () => {
  synchronizeLiveClock();
  if (isTest) {
    isTest = false;
    state = liveState;
  } else {
    if (!testState) {
      const settings = structuredClone(liveState.settings);
      testState = readState(testStorageKey, freshState(settings, schedule.demoStart(settings)));
    }
    isTest = true;
    liveTestStartedAt = liveState.now;
    state = testState;
  }
  $('clock-result').textContent = '';
  $('settings-result').textContent = '';
  settingsOpen = false;
  notificationsOpen = false;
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
  appendEvents(state, events);
  state.now = target;
  result.textContent = events.length ? 'Новых уведомлений: ' + events.length : 'Новых уведомлений нет.';
  fillTestClock();
  commit();
}

function toggleParking() {
  synchronizeLiveClock();
  const { active, upcoming } = schedule.period(state.settings, state.now);
  if (state.parkedAt !== null) {
    state.departedWindow = active?.start ?? null;
    state.parkedAt = null;
    state.sosFrom = null;
  } else {
    if (active || !upcoming) return;
    if (settingsDirty) {
      parkingHint = 'Сначала сохрани расписание, затем отметь парковку.';
      settingsOpen = true;
      renderSettings();
      $('settings').querySelector('button[type="submit"]').focus();
      return;
    }
    state.parkedAt = state.now;
    state.sosFrom = state.now;
    settingsOpen = false;
    recordReminderDueNow();
  }
  commit(true);
}

$('parking').addEventListener('click', toggleParking);
$('report-parked').addEventListener('click', () => {
  synchronizeLiveClock();
  const { active } = schedule.period(state.settings, state.now);
  if (!active || state.parkedAt !== null || state.departedWindow === active.start) return;
  state.parkedAt = state.now;
  state.sosFrom = state.now;
  settingsOpen = false;
  appendEvents(state, [{ kind: 'sos', time: state.now }]);
  commit(true);
  $('parking-title').focus();
});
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
  parkingHint = 'Сначала сохрани расписание, затем отметь парковку.';
  renderScheduleFields();
});

$('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  synchronizeLiveClock();
  if (state.parkedAt !== null) return;
  const result = $('settings-result');
  const dated = $('restriction-type').value === 'dated';
  const start = $('start').value;
  const end = $('end').value;
  const windowSettings = dated
    ? { range: {
      start: schedule.parse($('start-date').value + 'T' + start),
      end: schedule.parse($('end-date').value + 'T' + end),
    } }
    : { day: Number($('settings').querySelector('input[name="day"]:checked').value),
      start: clockMinutes(start), end: clockMinutes(end) };
  if (dated && !schedule.validRange(windowSettings.range)) {
    result.textContent = 'Окончание ограничения должно быть позже начала.';
    return;
  }
  if (!dated && windowSettings.start === windowSettings.end) {
    result.textContent = 'Начало и конец должны отличаться.';
    return;
  }
  const next = {
    ...windowSettings,
    quarterHour: $('quarter-reminders').checked,
    exact: $('exact-reminders').checked,
    times: [0, 1, 2].map(index => {
      const value = $('reminder-' + index).value;
      return value ? clockMinutes(value) : null;
    }),
  };
  if (next.exact && next.times.every(minute => minute === null)) {
    result.textContent = 'Укажи хотя бы одно время напоминания.';
    return;
  }
  state.settings = next;
  fillSettings();
  result.textContent = '';
  parkingHint = 'Расписание сохранено. Теперь можно отметить парковку.';
  settingsOpen = false;
  commit(true);
  $('edit-schedule').focus();
});

try {
  liveSnapshot = localStorage.getItem(liveStorageKey);
} catch {
  $('storage-warning').hidden = false;
}
fillSettings();
synchronizeLiveClock();
if (recordReminderDueNow()) persistState(liveStorageKey, liveState);
render();
ParkingPush.sync(liveState);
window.setInterval(synchronizeLiveClock, 1000);
window.addEventListener('focus', synchronizeLiveClock);
window.addEventListener('storage', (event) => {
  if (event.key === liveStorageKey) synchronizeLiveClock();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) synchronizeLiveClock();
});
