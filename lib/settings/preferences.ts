export const consentKey = "zooka-cookie-consent";
export const profileKey = (id: string) => "zooka:profile:" + id;
export const alertKey = (id: string) => "zooka:reply-alert:" + id;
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
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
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

export function profile(raw: string | null): { name: string; photo: string } {
  const empty = { name: "", photo: "" };
  if (!raw || raw.length > 50000) return empty;
  try {
    const { name, photo } = JSON.parse(raw);
    if (typeof name !== "string" || name.length > 60 || typeof photo !== "string") return empty;
    if (photo && !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(photo)) return empty;
    return { name, photo };
  } catch {
    return empty;
  }
}
