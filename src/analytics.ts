interface Attribution {
  source: string;
  medium: string;
  campaign: string;
  content: string;
  term: string;
  startParam: string;
}

declare global {
  interface Window {
    ym?: (counterId: number, method: string, ...args: unknown[]) => void;
  }
}

const COUNTER_ID = Number((import.meta as any).env?.VITE_YM_COUNTER_ID || 0);
let metrikaInitialized = false;

export function initYandexMetrika() {
  if (!COUNTER_ID || metrikaInitialized) return;

  if (!window.ym) {
    (window as any).ym = (...args: unknown[]) => {
      ((window as any).ym.a ||= []).push(args);
    };
  }
  (window as any).ym.a = (window as any).ym.a || [];

  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://mc.yandex.ru/metrika/tag.js';
  document.head.appendChild(script);

  (window as any).ym(COUNTER_ID, 'init', {
    clickmap: true,
    trackLinks: true,
    accurateTrackBounce: true,
    webvisor: true,
  });
  metrikaInitialized = true;
}

export function getAttribution(startParam?: string): Attribution {
  const params = new URLSearchParams(window.location.search);
  const attribution = {
    source: params.get('utm_source') || '',
    medium: params.get('utm_medium') || '',
    campaign: params.get('utm_campaign') || '',
    content: params.get('utm_content') || '',
    term: params.get('utm_term') || '',
    startParam: startParam || '',
  };

  if (!attribution.source && startParam?.startsWith('ad_')) {
    attribution.source = 'telegram';
    attribution.medium = 'paid';
    attribution.campaign = startParam.slice(3).replace(/_/g, '-');
  }

  const stored = (() => {
    try {
      return JSON.parse(localStorage.getItem('chess_attribution') || '{}');
    } catch {
      return {};
    }
  })();
  const hasCurrentSource = Boolean(attribution.source || attribution.startParam);
  const result = hasCurrentSource ? attribution : stored;

  if (hasCurrentSource) {
    try {
      localStorage.setItem('chess_attribution', JSON.stringify(result));
    } catch {
      // Attribution persistence is optional for private/restricted browsers.
    }
  }

  return {
    source: result.source || '',
    medium: result.medium || '',
    campaign: result.campaign || '',
    content: result.content || '',
    term: result.term || '',
    startParam: result.startParam || '',
  };
}

export function reachGoal(goal: string, params: Record<string, string | number | boolean> = {}) {
  if (COUNTER_ID && metrikaInitialized) {
    window.ym?.(COUNTER_ID, 'reachGoal', goal, params);
  }
}

export async function identifyUser(options: {
  apiBase: string;
  userId: string;
  initData: string;
  startParam?: string;
}) {
  const attribution = getAttribution(options.startParam);
  try {
    const response = await fetch(`${options.apiBase.replace(/\/$/, '')}/api/analytics/identify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: options.userId,
        initData: options.initData,
        ...attribution,
      }),
    });
    if (!response.ok) return;
    const data = await response.json();
    if (data.isNew) reachGoal('new_user', { source: attribution.source || 'direct' });
  } catch (error) {
    console.error('Не удалось сохранить атрибуцию пользователя:', error);
  }
}

export async function trackAnalyticsEvent(options: {
  apiBase: string;
  userId: string;
  initData: string;
  name: string;
  roomId?: string;
  params?: Record<string, string | number | boolean>;
}) {
  const goalParams = options.params || {};
  reachGoal(options.name, goalParams);
  try {
    await fetch(`${options.apiBase.replace(/\/$/, '')}/api/analytics/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: options.userId,
        initData: options.initData,
        name: options.name,
        roomId: options.roomId,
        params: goalParams,
      }),
    });
  } catch (error) {
    console.error('Не удалось отправить аналитическое событие:', error);
  }
}
