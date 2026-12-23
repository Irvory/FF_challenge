const schedule = ParkingSchedule;
const storageKey = 'parking-prototype-v1';
const $ = (id) => document.getElementById(id);
const weekdays = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const ordinal = ['Первое', 'Второе', 'Третье'];
const alertText = 'SOS. Ограничение уже началось. Если машина ещё на участке, переставь её.';

function freshState(settings = structuredClone(schedule.defaults)) {
  return { settings, now: schedule.demoStart(settings), parkedAt: null, sosFrom: null, history: [] };
}

function readState() {
  try {
    const saved = localStorage.getItem(storageKey);
    return saved ? JSON.parse(saved) : freshState();
  } catch {
    $('storage-warning').hidden = false;
    return freshState();
  }
}

let state = readState();

function saveState() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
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

function render() {
  const { settings, now, parkedAt, sosFrom, history } = state;
  const { active, upcoming } = schedule.period(settings, now);
  const parked = parkedAt !== null;
  const showingSos = Boolean(active && parked);
  const overnight = settings.end < settings.start ? ' следующего дня' : '';
  $('restriction').textContent = weekdays[settings.day] + ', ' + clockLabel(settings.start) + '–' + clockLabel(settings.end) + overnight;
  $('status').classList.toggle('sos', showingSos);
  $('status-label').textContent = showingSos ? 'SOS' : active ? 'Ограничение действует' : 'До ограничения';
  $('status-value').textContent = showingSos ? 'Ограничение уже действует' : active ? 'До ' + clockLabel(settings.end) : durationLabel(upcoming.start - now);
  if (showingSos) {
    const elapsed = (now - Math.max(active.start, sosFrom)) % schedule.SOS_INTERVAL;
    const untilNext = schedule.SOS_INTERVAL - elapsed;
    $('status-detail').textContent = now + untilNext < active.end
      ? 'Следующее SOS через ' + durationLabel(untilNext)
      : 'Повторы прекратятся в ' + clockLabel(settings.end);
  } else {
    $('status-detail').textContent = parked ? 'Машина отмечена как припаркованная' : '';
  }
  $('parking').textContent = parked ? 'Уехал' : 'Припарковался';
  $('parking').dataset.parked = String(parked);
  $('clock-value').value = schedule.format(now);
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
  $('day').value = state.settings.day;
  $('start').value = clockLabel(state.settings.start);
  $('end').value = clockLabel(state.settings.end);
  state.settings.offsets.forEach((offset, index) => {
    $('hours-' + index).value = Math.floor(offset / 60);
    $('minutes-' + index).value = offset % 60;
  });
}

function appendEvents(events) {
  state.history = state.history.concat(events).slice(-100);
}

function commit() {
  saveState();
  render();
}

function advance(target) {
  const result = $('clock-result');
  if (!Number.isFinite(target) || target < state.now || target > schedule.parse('2099-12-31T23:59')) {
    result.textContent = 'Выбери более позднее время в пределах календаря. Для нового прогона нажми «Сбросить тест».';
    return;
  }
  const events = schedule.collect(state.settings, state.parkedAt, state.sosFrom, state.now, target);
  appendEvents(events);
  state.now = target;
  result.textContent = events.length ? 'Новых уведомлений: ' + events.length : 'Новых уведомлений нет.';
  commit();
}

$('parking').addEventListener('click', () => {
  if (state.parkedAt !== null) {
    state.parkedAt = null;
    state.sosFrom = null;
  } else {
    state.parkedAt = state.now;
    state.sosFrom = state.now;
    if (schedule.period(state.settings, state.now).active) {
      appendEvents([{ kind: 'sos', time: state.now }]);
    }
  }
  commit();
});

$('clock').addEventListener('submit', (event) => {
  event.preventDefault();
  advance(schedule.parse($('clock-value').value));
});
$('advance').addEventListener('click', () => advance(state.now + 15));
$('reset').addEventListener('click', () => {
  state = freshState(state.settings);
  $('clock-result').textContent = 'Тест сброшен. Расписание сохранено.';
  commit();
});

$('settings').addEventListener('submit', (event) => {
  event.preventDefault();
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
  const previous = state.settings;
  const changedWindow = next.day !== previous.day || next.start !== previous.start || next.end !== previous.end;
  const previousActive = schedule.period(previous, state.now).active;
  state.settings = next;
  if (changedWindow && state.parkedAt !== null) {
    const nextActive = schedule.period(next, state.now).active;
    if (nextActive && (!previousActive || previousActive.start !== nextActive.start)) {
      state.sosFrom = state.now;
      appendEvents([{ kind: 'sos', time: state.now }]);
    }
  }
  result.textContent = 'Расписание сохранено. Будущие уведомления пересчитаны.';
  commit();
});

fillSettings();
render();
