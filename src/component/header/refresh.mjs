export function nextDisplayDelay(now, precision) {
  if (precision === 'second') return 1000 - now.getMilliseconds();
  if (precision === 'minute') return (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
  const next = new Date(now);
  if (precision === 'hour') next.setHours(now.getHours() + 1, 0, 0, 0);
  else next.setHours(24, 0, 0, 0);
  return Math.max(1, next.getTime() - now.getTime());
}

export function displayRefresh(render, precision, live, {
  page = document, events = window, now = () => new Date(),
  schedule = setTimeout, cancel = clearTimeout
} = {}) {
  let timeout;
  let disposed = false;
  const stop = () => {
    if (timeout === undefined) return;
    cancel(timeout);
    timeout = undefined;
  };
  const refresh = () => {
    if (disposed) return;
    stop();
    render();
    if (live && !page.hidden) timeout = schedule(onWake, nextDisplayDelay(now(), precision()));
  };
  const onWake = () => {
    if (page.hidden) stop();
    else refresh();
  };
  if (live) {
    page.addEventListener('visibilitychange', onWake);
    events.addEventListener('focus', onWake);
    events.addEventListener('pageshow', onWake);
  }
  return {
    refresh,
    dispose() {
      disposed = true;
      stop();
      if (live) {
        page.removeEventListener('visibilitychange', onWake);
        events.removeEventListener('focus', onWake);
        events.removeEventListener('pageshow', onWake);
      }
    }
  };
}
