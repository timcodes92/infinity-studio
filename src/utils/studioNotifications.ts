import { useCallback, useEffect, useState } from 'react';

const NOTIF_PREF_KEY = 'infinitystudio_notifications_enabled';
const STUDIO_ICON_URL = '/pwa-192x192.png';

export type StudioNotificationPermission = NotificationPermission | 'unsupported';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): StudioNotificationPermission {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export function isNotificationsEnabledPref(): boolean {
  try {
    return localStorage.getItem(NOTIF_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

function setNotificationsEnabledPref(enabled: boolean): void {
  try {
    localStorage.setItem(NOTIF_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

async function getReadyServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 900)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

export async function dispatchNativeNotification(
  title: string,
  body: string,
  tag?: string
): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  const options: NotificationOptions = {
    body,
    icon: STUDIO_ICON_URL,
    badge: STUDIO_ICON_URL,
    tag: tag || `infinitystudio-${Date.now()}`,
  };

  try {
    const reg = await getReadyServiceWorkerRegistration();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, options);
      return true;
    }
  } catch {
    // Fall back to direct Notification constructor below
  }

  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export async function sendStudioNotification(
  title: string,
  body: string,
  tag?: string
): Promise<boolean> {
  if (!isNotificationsEnabledPref()) return false;
  return dispatchNativeNotification(title, body, tag);
}

export async function sendTestStudioNotification(): Promise<{ ok: boolean; reason?: string }> {
  if (!isNotificationSupported()) {
    return { ok: false, reason: 'Notifications are not supported in this browser.' };
  }
  if (Notification.permission === 'denied') {
    return { ok: false, reason: 'Notifications are blocked in browser site settings.' };
  }
  if (Notification.permission !== 'granted') {
    const result = await Notification.requestPermission();
    if (result !== 'granted') {
      return { ok: false, reason: 'Allow notification permission to test alerts.' };
    }
    setNotificationsEnabledPref(true);
  }
  const sent = await dispatchNativeNotification(
    'InfinityStudio Ready',
    'Smart Studio Alerts are active! You will be notified when projects save or WAV masters finish.',
    'infinitystudio-test'
  );
  return sent
    ? { ok: true }
    : { ok: false, reason: 'Unable to display notification in this embedded view.' };
}

export function useStudioNotifications() {
  const [supported] = useState<boolean>(() => isNotificationSupported());
  const [permission, setPermission] = useState<StudioNotificationPermission>(() =>
    getNotificationPermission()
  );
  const [enabled, setEnabled] = useState<boolean>(
    () => getNotificationPermission() === 'granted' && isNotificationsEnabledPref()
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const perm = getNotificationPermission();
      setPermission(perm);
      setEnabled(perm === 'granted' && isNotificationsEnabledPref());
    };
    window.addEventListener('focus', sync);
    return () => window.removeEventListener('focus', sync);
  }, []);

  const clearFeedbackLater = useCallback((msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  const toggleNotifications = useCallback(async () => {
    if (!isNotificationSupported()) {
      clearFeedbackLater('Notifications are not supported on this browser.');
      return;
    }

    if (enabled) {
      setNotificationsEnabledPref(false);
      setEnabled(false);
      clearFeedbackLater('Studio notifications paused.');
      return;
    }

    let perm: NotificationPermission = Notification.permission;
    if (perm === 'default') {
      try {
        perm = await Notification.requestPermission();
      } catch {
        perm = Notification.permission;
      }
    }
    setPermission(perm);

    if (perm === 'granted') {
      setNotificationsEnabledPref(true);
      setEnabled(true);
      clearFeedbackLater('Notifications enabled!');
      await dispatchNativeNotification(
        'InfinityStudio Notifications On',
        'You will receive studio alerts when saving projects and completing WAV exports.',
        'infinitystudio-enabled'
      );
    } else if (perm === 'denied') {
      setNotificationsEnabledPref(false);
      setEnabled(false);
      clearFeedbackLater('Permission blocked in browser settings — allow notifications for this site.');
    } else {
      clearFeedbackLater('Notification prompt dismissed.');
    }
  }, [clearFeedbackLater, enabled]);

  const triggerTestNotification = useCallback(async () => {
    const res = await sendTestStudioNotification();
    const perm = getNotificationPermission();
    setPermission(perm);
    if (perm === 'granted') {
      setEnabled(isNotificationsEnabledPref());
    }
    if (res.ok) {
      clearFeedbackLater('Test notification sent!');
    } else if (res.reason) {
      clearFeedbackLater(res.reason);
    }
  }, [clearFeedbackLater]);

  return {
    supported,
    permission,
    enabled,
    feedback,
    toggleNotifications,
    triggerTestNotification,
  };
}
