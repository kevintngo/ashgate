const NS = 'http://www.w3.org/2000/svg';

export type IconName =
  | 'fire'
  | 'wind'
  | 'frost'
  | 'volt'
  | 'mend'
  | 'strike'
  | 'arts'
  | 'guard'
  | 'item'
  | 'storm'
  | 'attack'
  | 'shot'
  | 'aim'
  | 'heavy'
  | 'ailment'
  | 'shell'
  | 'call'
  | 'channel'
  | 'overload'
  | 'windup'
  | 'recover'
  | 'burn'
  | 'broken'
  | 'back'
  | 'unknown';

const P: Record<IconName, string> = {
  fire: '<path class="f" d="M12 2.8c.9 3.3 5.4 5.7 5.4 10.6a5.4 5.4 0 0 1-10.8 0c0-2.6 1.4-4.2 2.6-5.3.1 1.9 1 3 2.1 3.5C10.7 9.1 10.9 5.6 12 2.8z"/><path d="M12 20.4a2.5 2.5 0 0 1-2.5-2.5c0-1.5 1-2.3 1.8-3 .2 1.1.8 1.6 1.4 1.8.5-.7.6-1.6.5-2.5 1 .8 1.3 2 1.3 3.2a2.5 2.5 0 0 1-2.5 3"/>',
  wind: '<path d="M3 8.5h10.5a3 3 0 1 0-3-3"/><path d="M3 12.5h15a3 3 0 1 1-3 3"/><path d="M3 16.5h6.5a2.4 2.4 0 1 1-2.4 2.4"/>',
  frost: '<path class="f" d="M12 2l4.6 6.4L14.2 22H9.8L7.4 8.4z"/><path d="M7.4 8.4l4.4 1.4 4.8-1.4M11.8 9.8L12 2M11.8 9.8l-2 12.2M11.8 9.8l2.4 12.2"/>',
  volt: '<path class="f" d="M14.2 2.4L6.6 12.6h5L9.4 21.6l8.2-11.2h-5z"/><path d="M10.6 16.6L7.2 18l-.8 3"/>',
  mend: '<circle class="f" cx="12" cy="12" r="8.2"/><path d="M12 7.6v8.8M7.6 12h8.8"/>',
  strike: '<path d="M4 20.5L15.2 9.3"/><path class="f" d="M15.2 9.3c.6-3.4 2.6-5.6 5.8-6.3-.3 3.3-2.4 5.7-5.8 6.3z"/><path d="M5.6 15.8l2.6 2.6"/>',
  arts: '<path class="f" d="M12 3l6.8 6.6L12 21 5.2 9.6z"/><path d="M5.2 9.6h13.6M9.2 9.6L12 3l2.8 6.6L12 21z"/>',
  guard: '<path class="f" d="M12 3l7 2.8v5.4c0 4.9-3 8.3-7 9.8-4-1.5-7-4.9-7-9.8V5.8z"/><path d="M12 6.6v11.2"/>',
  item: '<path d="M9.4 3h5.2M10.2 3v5.2L6.4 16.6a2.6 2.6 0 0 0 2.4 3.9h6.4a2.6 2.6 0 0 0 2.4-3.9L13.8 8.2V3"/><path class="f" d="M7.6 14h8.8l1.2 2.6a2.6 2.6 0 0 1-2.4 3.9H8.8a2.6 2.6 0 0 1-2.4-3.9z"/>',
  storm: '<path d="M3.5 17.5C7 9 13.5 5.5 20.5 6"/><path d="M3.5 21C8.5 14 14 12 20.5 12.6"/><path d="M6.5 11.5C8.8 6.6 12.5 3.6 17 3"/>',
  attack: '<path d="M5 19L17.5 6.5"/><path d="M14.2 4.8l5 5"/><path d="M4.2 15.6l4.2 4.2"/>',
  shot: '<path class="f" d="M2.6 8.4h9.6v4.4H2.6z"/><path d="M12.2 10.6h3.2M6 12.8l-1 4.6M9.6 12.8v3.2M17.6 10.6h.01M20 10.6h.01M22.4 10.6h.01"/>',
  aim: '<circle cx="12" cy="12" r="6.4"/><path d="M12 2.8v3.6M12 17.6v3.6M2.8 12h3.6M17.6 12h3.6"/><circle class="f" cx="12" cy="12" r="1.8"/>',
  heavy: '<path class="f" d="M8 3.5h8v6.2l2.6.1L12 16.4 5.4 9.8 8 9.7z"/><path d="M4 20.5h16"/>',
  ailment: '<path class="f" d="M9.6 4.2c.7 2.4 4 4.2 4 7.7a4 4 0 0 1-8 0c0-1.9 1-3.1 1.9-3.9.1 1.4.7 2.2 1.5 2.6.1-2.2-.1-4.6.6-6.4z"/><path d="M16.5 14.5h4M16.5 18.5h4M6 20.5h9"/>',
  shell: '<path class="f" d="M3.5 17.5a8.5 8.5 0 0 1 17 0z"/><path d="M3 17.5h18M8 12.2l.01 0M12 10.6l.01 0M16 12.2l.01 0"/>',
  call: '<circle class="f" cx="10" cy="14" r="5.6"/><circle cx="10" cy="14" r="1.6"/><path d="M18.5 3v6M15.5 6h6"/>',
  channel: '<rect class="f" x="7" y="4.5" width="10" height="16" rx="1.6"/><path d="M10 2.5h4M9.6 16.5h4.8M9.6 12.8h4.8M9.6 9.1h4.8"/>',
  overload: '<path class="f" d="M12 3.2l9.6 16.6H2.4z"/><path d="M12 9.2v5.2M12 17.2l.01 0"/>',
  windup: '<path d="M18.5 12a6.5 6.5 0 1 1-2.2-4.9"/><path d="M17 3.2v4.4h-4.4"/>',
  recover: '<path d="M12 20.5V5"/><path d="M6.5 10.5L12 5l5.5 5.5"/>',
  burn: '<path class="f" d="M12 3.4c.8 2.8 4.6 4.9 4.6 9a4.6 4.6 0 0 1-9.2 0c0-2.2 1.2-3.6 2.2-4.5.1 1.6.8 2.6 1.8 3 .1-2.6-.1-5.4.6-7.5z"/>',
  broken: '<path class="f" d="M4 5h16v14H4z"/><path d="M11 5l-1.6 4.6 3.4 2-2.2 7.4"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  unknown: '<circle class="f" cx="12" cy="12" r="8.2"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.9v.5M12 17.2l.01 0"/>',
};

export function icon(name: IconName, cls = ''): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `bt-icon${cls ? ' ' + cls : ''}`);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = P[name];
  return s;
}
