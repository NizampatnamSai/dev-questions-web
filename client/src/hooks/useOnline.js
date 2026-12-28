import { useSyncExternalStore } from "react";

// navigator.onLine as React state. "true" only means a network is connected,
// not that the API answers — callers still fall back on network errors.
function subscribe(cb) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export default function useOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine !== false, () => true);
}
