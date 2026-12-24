const ParkingPush = (() => {
  const api = globalThis.PARKING_PUSH_API?.replace(/\/$/, '');
  const key = 'parkokno-push-v1';
  const button = document.getElementById('push-toggle');
  const result = document.getElementById('push-status');
  const supported = Boolean(api && isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
  let credentials;
  try {
    credentials = JSON.parse(localStorage.getItem(key));
  } catch {
    credentials = null;
  }
  let subscription;
  let latest;
  let sent;
  let sending = false;
  let busy = false;

  function render() {
    button.disabled = !supported || busy;
    button.textContent = credentials ? 'Отключить пуши' : 'Включить пуши на Android';
  }

  async function request(path, options) {
    const response = await fetch(api + path, { ...options, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Push API ' + response.status);
    return response;
  }

  function endpointOptions(method, body) {
    return {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + credentials.token },
      body: body ? JSON.stringify(body) : undefined,
    };
  }

  async function drain() {
    if (!supported || busy || sending || !credentials || latest === sent) return;
    sending = true;
    try {
      if (!subscription) {
        const registration = await navigator.serviceWorker.getRegistration();
        subscription = await registration?.pushManager.getSubscription();
      }
      if (!subscription || Notification.permission !== 'granted') {
        result.textContent = 'Для пушей нужно разрешить уведомления в браузере.';
        return;
      }
      while (latest && latest !== sent) {
        const snapshot = latest;
        await request('/device/' + credentials.id, endpointOptions('PUT', {
          ...JSON.parse(snapshot), subscription: subscription.toJSON(),
        }));
        sent = snapshot;
      }
      result.textContent = 'Пуши включены. Расписание синхронизировано.';
    } catch {
      result.textContent = 'Пуши не синхронизированы. Проверь подключение. Приложение попробует ещё раз при возврате на страницу.';
    } finally {
      sending = false;
      render();
    }
  }

  function sync(state) {
    latest = JSON.stringify({ settings: state.settings, parkedAt: state.parkedAt, sosFrom: state.sosFrom, revision: state.pushRevision ?? 0 });
    void drain();
  }

  function decodeKey(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
    return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
  }

  button.addEventListener('click', async () => {
    if (!supported || busy || sending) return;
    busy = true;
    render();
    try {
      if (credentials) {
        await request('/device/' + credentials.id, endpointOptions('DELETE'));
        const registration = await navigator.serviceWorker.getRegistration();
        await (subscription ?? await registration?.pushManager.getSubscription())?.unsubscribe();
        localStorage.removeItem(key);
        credentials = null;
        subscription = null;
        sent = null;
        result.textContent = 'Пуши отключены.';
      } else {
        if (await Notification.requestPermission() !== 'granted') {
          result.textContent = 'Браузер не разрешил уведомления.';
          return;
        }
        const response = await request('/config');
        const { publicKey } = await response.json();
        await navigator.serviceWorker.register('push-worker.js');
        const registration = await navigator.serviceWorker.ready;
        subscription = await registration.pushManager.getSubscription()
          ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(publicKey) });
        credentials = { id: crypto.randomUUID(), token: crypto.randomUUID() + crypto.randomUUID() };
        localStorage.setItem(key, JSON.stringify(credentials));
      }
    } catch {
      result.textContent = 'Не удалось изменить настройки пушей. Попробуй ещё раз.';
    } finally {
      busy = false;
      render();
    }
    if (credentials) void drain();
  });
  window.addEventListener('online', drain);
  window.addEventListener('focus', drain);
  if (!api) result.textContent = 'Сервер пушей пока не подключён.';
  else if (!supported) result.textContent = 'Открой сайт в браузере Android с поддержкой Web Push.';
  render();
  return { sync };
})();
