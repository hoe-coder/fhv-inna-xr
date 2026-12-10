import { byId, button, message } from './dom';
import { turnAt } from './graph/playback';
import type { MapNode } from './graph/types';

type Orientation = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

interface Walk {
  path: MapNode[];
  from: number;
  to: number;
  onCheckIn: (waypoint: MapNode) => void;
  stream?: MediaStream;
  heading?: number;
  alignment?: number;
  alignOnReading: boolean;
  alignTimer?: number;
}

const radians = Math.PI / 180;

function routeHeading(path: MapNode[], from: number) {
  const start = path[from], next = path[from + 1];
  return Math.atan2(next.x - start.x, next.y - start.y);
}

function cameraHeading({ alpha, beta, gamma }: DeviceOrientationEvent) {
  if (alpha === null || beta === null || gamma === null) return;
  // Project the rear camera axis (-Z in the device frame) onto the horizontal plane.
  const a = alpha * radians, b = beta * radians, g = gamma * radians;
  const x = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const y = Math.cos(a) * Math.sin(b) * Math.cos(g) - Math.sin(a) * Math.sin(g);
  if (Math.hypot(x, y) < 0.3) return;
  return Math.atan2(x, y);
}

export class CameraNavigation {
  readonly available = isSecureContext && navigator.maxTouchPoints > 0
    && typeof navigator.mediaDevices?.getUserMedia === 'function';

  private readonly dialog = byId<HTMLDialogElement>('camera-walk');
  private readonly video = byId<HTMLVideoElement>('walk-video');
  private readonly instruction = byId('walk-instruction');
  private readonly status = byId('walk-status');
  private readonly arrow = byId('walk-arrow');
  private readonly align = button('walk-align');
  private readonly next = button('walk-next');
  private active?: Walk;

  constructor() {
    this.align.onclick = () => { void this.alignArrow(); };
    this.next.onclick = () => this.checkIn();
    button('walk-exit').onclick = () => this.stop();
    this.dialog.oncancel = event => {
      event.preventDefault();
      this.stop();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stop();
    });
    window.addEventListener('pagehide', () => this.stop());
  }

  walk(path: MapNode[], onCheckIn: Walk['onCheckIn']) {
    if (!this.available || this.active || path.length < 2) return;
    const walk: Walk = { path, onCheckIn, from: 0, to: 1, alignOnReading: false };
    this.active = walk;
    this.showLeg(walk);
    this.status.textContent = 'Starting the rear camera…';
    this.next.hidden = this.align.hidden = this.arrow.hidden = true;
    this.align.disabled = false;
    this.dialog.showModal();
    void this.startCamera(walk);
  }

  private async startCamera(walk: Walk) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (this.active !== walk) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      walk.stream = stream;
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
        if (this.active === walk) this.cameraFailed();
      }, { once: true }));
      this.video.srcObject = stream;
      await this.video.play();
      if (this.active !== walk) return;
      this.next.hidden = false;
      this.align.hidden = typeof window.DeviceOrientationEvent === 'undefined';
      this.status.textContent = this.align.hidden ? '' : 'Face the next waypoint and tap Align arrow to enable the direction arrow.';
    } catch {
      if (this.active === walk) this.cameraFailed();
    }
  }

  private async alignArrow() {
    const walk = this.active;
    if (!walk) return;
    this.align.disabled = true;
    try {
      const orientation: Orientation = window.DeviceOrientationEvent;
      if (orientation.requestPermission && await orientation.requestPermission() !== 'granted') {
        throw new Error('Orientation permission denied.');
      }
      if (this.active !== walk) return;
      walk.alignOnReading = true;
      this.status.textContent = 'Hold the phone upright and point the camera along the route.';
      window.addEventListener('deviceorientation', this.onOrientation);
      walk.alignTimer = window.setTimeout(() => {
        walk.alignOnReading = false;
        this.align.disabled = false;
        this.status.textContent = 'The arrow could not align. Hold the phone upright and try again, or follow the directions above.';
      }, 4000);
    } catch {
      if (this.active !== walk) return;
      this.align.disabled = false;
      this.status.textContent = 'Motion access is unavailable. Follow the directions above.';
    }
  }

  private readonly onOrientation = (event: DeviceOrientationEvent) => {
    const walk = this.active;
    if (!walk) return;
    const heading = cameraHeading(event);
    walk.heading = heading;
    if (walk.alignOnReading && heading !== undefined) {
      walk.alignment = heading - routeHeading(walk.path, walk.from);
      walk.alignOnReading = false;
      window.clearTimeout(walk.alignTimer);
      this.align.disabled = false;
      this.status.textContent = '';
    }
    this.drawArrow(walk);
  };

  private drawArrow(walk: Walk) {
    const { heading, alignment, path, from } = walk;
    this.arrow.hidden = heading === undefined || alignment === undefined;
    if (heading === undefined || alignment === undefined) return;
    const angle = routeHeading(path, from) + alignment - heading;
    this.arrow.style.transform = `rotate(${angle}rad)`;
  }

  private showLeg(walk: Walk) {
    const { path, from } = walk;
    let to = from + 1;
    let distance = 0;
    for (; to < path.length; to++) {
      const previous = path[to - 1], current = path[to];
      distance += Math.hypot(current.x - previous.x, current.y - previous.y);
      if (turnAt(path, to) || to === path.length - 1) break;
    }
    walk.to = to;
    const turn = turnAt(path, from);
    const waypoint = path[to];
    this.instruction.textContent = `${turn ? `Turn ${turn} and go` : 'Go'} about ${Math.round(distance)} m to ${waypoint.name}.`;
    this.next.textContent = `I’m at ${waypoint.name}`;
    this.drawArrow(walk);
  }

  private checkIn() {
    const walk = this.active;
    if (!walk) return;
    const waypoint = walk.path[walk.to];
    walk.onCheckIn(waypoint);
    if (walk.to === walk.path.length - 1) {
      this.stop();
      return;
    }
    walk.from = walk.to;
    this.showLeg(walk);
  }

  private cameraFailed() {
    this.stop();
    message('Camera guidance could not open or lost camera access. Check this site’s camera permission, or follow the map.', true);
  }

  private stop() {
    const walk = this.active;
    if (!walk) return;
    this.active = undefined;
    window.removeEventListener('deviceorientation', this.onOrientation);
    window.clearTimeout(walk.alignTimer);
    walk.stream?.getTracks().forEach(track => track.stop());
    this.video.srcObject = null;
    this.dialog.close();
    if (!button('map-ar').disabled) button('map-ar').focus();
    else byId('map-destination').focus();
  }
}
