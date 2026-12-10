export const ORPHANS_WIDGET_PATH = "/orphansservice/assistant";

export function isOrphansWidgetPath(pathname: string | null) {
  return (
    pathname === ORPHANS_WIDGET_PATH || pathname === ORPHANS_WIDGET_PATH + "/"
  );
}
