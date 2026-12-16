"use client";

import { useEffect, useRef, useState } from "react";
import { useDueReminders, useUpdateReminder } from "@/features/focus/queries";
import { usePreferences } from "@/features/settings/queries";

/** Shows browser notifications for due reminders while the authenticated app is open. */
export function ReminderMonitor() {
  const due = useDueReminders();
  const preferences = usePreferences();
  const update = useUpdateReminder();
  const announced = useRef(new Set<string>());
  const [hasPushSubscription, setHasPushSubscription] = useState(false);
  const [pushCheckComplete, setPushCheckComplete] = useState(false);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const registration = await navigator.serviceWorker?.getRegistration("/");
        const subscription = await registration?.pushManager.getSubscription();
        if (active) { setHasPushSubscription(Boolean(subscription)); setPushCheckComplete(true); }
      } catch {
        if (active) { setHasPushSubscription(false); setPushCheckComplete(true); }
      }
    };
    const handleChanged = () => { void check(); };
    void check();
    window.addEventListener("nexora-push-subscription-changed", handleChanged);
    return () => {
      active = false;
      window.removeEventListener("nexora-push-subscription-changed", handleChanged);
    };
  }, []);

  useEffect(() => {
    if (!pushCheckComplete || hasPushSubscription || !preferences.data?.remindersEnabled || typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;

    for (const reminder of due.data ?? []) {
      if (announced.current.has(reminder.id)) continue;
      announced.current.add(reminder.id);
      update.mutate({ id: reminder.id, action: "sent" }, {
        onSuccess: () => {
          try {
            const notification = new Notification(reminder.title, {
              body: reminder.message || (reminder.task?.title ? `Related task: ${reminder.task.title}` : "Your reminder is due."),
              tag: `nexora-reminder-${reminder.id}`,
            });
            notification.onclick = () => {
              window.focus();
              window.location.assign("/tasks");
              notification.close();
            };
          } catch {
            // The reminder remains visible in the in-app reminder center.
          }
        },
        onError: () => {
          // Refresh to distinguish a competing tab's successful claim from a transient API failure.
          void due.refetch().then((result) => {
            if (result.data?.some((item) => item.id === reminder.id)) announced.current.delete(reminder.id);
          });
        },
      });
    }
  }, [due.data, preferences.data?.remindersEnabled, update, hasPushSubscription, pushCheckComplete]);

  return null;
}
