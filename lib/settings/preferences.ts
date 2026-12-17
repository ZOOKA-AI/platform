export const consentKey = "zooka-cookie-consent";
export const alertKey = (id: string) => `zooka:reply-alert:${id}`;
export const changed = "zooka:preference-changed";

export function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function save(key: string, value: string | null) {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
  }
}

export function watch(refresh: () => void) {
  refresh();
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
  };
}
