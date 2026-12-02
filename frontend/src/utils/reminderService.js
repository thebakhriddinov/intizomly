import { storage } from './storage';
import { audioManager } from './audio';

/**
 * Intizomly — Background Real-Time Reminder Engine
 * Runs continuously in the browser, watches active reminders, plays chimes,
 * and displays in-app banner & OS-level notifications at scheduled minutes.
 */

class ReminderService {
  constructor() {
    this.intervalId = null;
    this.firedMinutes = new Set();
    this.callbacks = new Set();
    this.isRunning = false;
  }

  /**
   * Start the real-time reminder watcher (runs every 10s)
   */
  start(onTriggerCallback) {
    if (onTriggerCallback) {
      this.callbacks.add(onTriggerCallback);
    }

    if (this.isRunning) return;
    this.isRunning = true;

    // Check immediately on startup
    this.checkReminders();

    // Check every 10 seconds
    this.intervalId = setInterval(() => {
      this.checkReminders();
    }, 10000);
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
  }

  subscribe(callback) {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }

  /**
   * Get formatted local HH:MM
   */
  getCurrentTimeStr() {
    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
  }

  /**
   * Har kun ertalab (07:00 - 11:59 oralig'ida, asosan 08:00 da) foydalanuvchi telefoniga SMS / Push yuborish
   */
  checkDailyMorningNotification(now, dateKey) {
    try {
      const hour = now.getHours();
      if (hour < 7 || hour >= 12) return;

      const sentKey = `intizomly_morning_sms_${dateKey}`;
      if (typeof localStorage !== 'undefined' && localStorage.getItem(sentKey) === 'true') {
        return;
      }

      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(sentKey, 'true');
      }

      const title = 'Intizomly ☀️';
      const body = "Bugungi vazifalarni bajaring va intizomni yo'qotmang!";

      audioManager.playNotification();
      this.sendNativeNotification(title, body, {
        url: '/?tab=home',
        tag: `intizomly-morning-${dateKey}`
      });

      this.callbacks.forEach((cb) => {
        try {
          cb({ title, message: body, isMorningSms: true });
        } catch (_) {}
      });
    } catch (_) {}
  }

  /**
   * Check all active reminders against current local time
   */
  checkReminders() {
    try {
      const now = new Date();
      const timeStr = this.getCurrentTimeStr();
      const dateKey = now.toISOString().split('T')[0];

      // 0. Har kun ertalab barcha foydalanuvchilar telefoniga kunlik SMS / eslatma
      this.checkDailyMorningNotification(now, dateKey);

      const reminders = storage.getReminders();
      if (!Array.isArray(reminders) || reminders.length === 0) return;

      reminders.forEach((rem) => {
        if (!rem || rem.enabled === false) return;

        // Check if reminder matches current minute
        if (rem.time === timeStr) {
          const fireKey = `${rem.id}_${dateKey}_${timeStr}`;

          // Avoid duplicate triggers in the exact same minute
          if (this.firedMinutes.has(fireKey)) return;
          this.firedMinutes.add(fireKey);

          // Clean up old memory (keep max 100 recent keys)
          if (this.firedMinutes.size > 100) {
            const arr = Array.from(this.firedMinutes);
            this.firedMinutes = new Set(arr.slice(50));
          }

          // 1. Play authentic Apple Tri-tone chime
          audioManager.playNotification();

          // 2. Trigger native OS / browser notification if permitted
          this.sendNativeNotification(rem.title, `Intizomly: ${rem.category} vaqti keldi! (${rem.time})`);

          // 3. Notify app components (Dynamic Island Banner & UI)
          const payload = {
            title: `⏰ ${rem.time} — ${rem.title}`,
            message: `Bugungi ${rem.category} vazifangizni unutmang! Intizom — yutuq kaliti. 🔔`,
            reminder: rem
          };

          this.callbacks.forEach((cb) => {
            try {
              cb(payload);
            } catch (err) {
              console.error('Reminder callback error:', err);
            }
          });
        }
      });

      // 4. Check scheduled habits with specific times (SMS / vaqt eslatmasi)
      const habits = typeof storage.getHabits === 'function' ? storage.getHabits() : (storage.habits || []);
      if (Array.isArray(habits)) {
        habits.forEach((habit) => {
          if (!habit || !habit.time) return;

          // Check if habit is scheduled for today (Custom schedule support)
          if (typeof storage.isHabitScheduledForDate === 'function' && !storage.isHabitScheduledForDate(habit, dateKey)) {
            return;
          }

          // If already completed today, don't disturb
          const isDone = typeof storage.isHabitCompleted === 'function' ? storage.isHabitCompleted(dateKey, habit.id) : false;
          if (isDone) return;

          if (habit.time === timeStr) {
            const fireKey = `habit_${habit.id}_${dateKey}_${timeStr}`;
            if (this.firedMinutes.has(fireKey)) return;
            this.firedMinutes.add(fireKey);

            if (this.firedMinutes.size > 120) {
              const arr = Array.from(this.firedMinutes);
              this.firedMinutes = new Set(arr.slice(60));
            }

            // Play authentic Apple chime & vibrate
            audioManager.playNotification();

            // Send native push / SMS styled alert to phone
            this.sendNativeNotification(
              `📩 SMS / Eslatma: ${habit.title}`,
              `Vaqt bo'ldi (${habit.time})! ${habit.emoji || '🎯'} "${habit.title}" odatini bajarish vaqti keldi.`
            );

            // Notify app components (Dynamic Island Banner)
            const payload = {
              title: `📩 SMS Eslatma: ${habit.emoji || '🎯'} ${habit.title}`,
              message: `Hozir ushbu odatni bajarish vaqti (${habit.time}) keldi! Hoziroq bajaring 🚀`,
              habit: habit,
              isSms: true
            };

            this.callbacks.forEach((cb) => {
              try {
                cb(payload);
              } catch (err) {
                console.error('Habit reminder callback error:', err);
              }
            });
          }
        });
      }
    } catch (e) {
      console.warn('Reminder check error:', e);
    }
  }

  /**
   * Send OS-level push notification if browser supports and allows it
   * Supports both ServiceWorker showNotification (for phones / Android / PWA) and direct Notification
   */
  async sendNativeNotification(title, body, extra = {}) {
    if (typeof window === 'undefined') return;

    // 1. Play authentic Apple iPhone "Ding" text chime
    try {
      audioManager.playNotification();
    } catch (_) { }

    // 2. Hardware vibration on phone
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([200, 100, 200, 100, 200]);
      }
    } catch (_) { }

    // 3. Dispatch native OS/mobile notification
    if (!('Notification' in window)) return;

    if (Notification.permission === 'granted') {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const options = {
        body: body || '',
        icon: `${origin}/icons/icon-192.png`,
        badge: `${origin}/icons/icon-192.png`,
        tag: 'intizomly-reminder-' + Date.now(),
        renotify: true,
        vibrate: [300, 150, 300, 150, 300],
        silent: false,
        requireInteraction: false,
        data: {
          url: extra.url || '/?tab=reminders',
          date: Date.now()
        }
      };

      // Priority 1: ServiceWorker Registration (Essential for Android & iOS PWA on phones)
      if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && reg.showNotification) {
            await reg.showNotification(title, options);
            return;
          }
        } catch (_) { }

        try {
          if (navigator.serviceWorker.ready) {
            const readyReg = await navigator.serviceWorker.ready;
            if (readyReg && readyReg.showNotification) {
              await readyReg.showNotification(title, options);
              return;
            }
          }
        } catch (_) { }

        // Fallback: Post message directly to active SW
        try {
          if (navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({
              type: 'SHOW_NOTIFICATION',
              title,
              options
            });
            return;
          }
        } catch (_) { }
      }

      // Priority 2: Standard desktop browser constructor
      try {
        const notif = new Notification(title, options);
        notif.onclick = () => {
          try {
            window.focus();
            notif.close();
          } catch (_) { }
        };
      } catch (err) {
        console.warn('Native notification dispatch failed:', err);
      }
    }
  }

  /**
   * Alias for sendNativeNotification
   */
  async showNotification(title, options = {}) {
    const body = typeof options === 'string' ? options : (options.body || '');
    return this.sendNativeNotification(title, body, options);
  }

  /**
   * Request permission for OS-level notifications
   */
  async requestPermission() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }

    try {
      const res = await Notification.requestPermission();
      if (res === 'granted') {
        // Send instant test notification on phone
        setTimeout(() => {
          this.sendNativeNotification(
            "🔔 Bildirishnomalar faollashtirildi!",
            "Intizomly: Telefoningizga eslatmalar va iPhone 'Ding' tovushi keladi."
          );
        }, 200);
      }
      return res;
    } catch (err) {
      console.warn('Permission request error:', err);
      return 'denied';
    }
  }

  getPermissionStatus() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission;
  }

  /**
   * Manually test a reminder or trigger immediate test notification on phone
   */
  async testReminder(rem) {
    const reminderItem = rem || {
      title: "Kundalik intizom eslatmasi",
      time: this.getCurrentTimeStr(),
      category: "Intizom"
    };

    // 1. Send native phone notification + play iPhone ding + vibrate
    await this.sendNativeNotification(
      `🔔 ${reminderItem.time} — ${reminderItem.title}`,
      `Intizomly: ${reminderItem.category} vaqti bo'ldi! Qat'iyat va intizomni saqlang.`
    );

    // 2. Broadcast to UI
    const payload = {
      title: `🔔 Sinov: ${reminderItem.time} — ${reminderItem.title}`,
      message: `Haqiqiy bildirishnoma va iPhone "Ding" ovozi muvaffaqiyatli yuborildi!`,
      reminder: reminderItem
    };

    this.callbacks.forEach((cb) => {
      try {
        cb(payload);
      } catch (_) { }
    });

    return payload;
  }
}

export const reminderService = new ReminderService();
