import { byId, button, errorText, input, message } from './dom';
import { THRESHOLD, canAdvance, distance, segments, toLocal, toWorld, validateRoute } from './routes';
import type { Calibration, PlaybackRoute, Point, Position, Route } from './routes';

// A-Frame and WebXR are provided by the browser/CDN, not bundled dependencies.
declare const window: Window & { AFRAME?: any };
interface Pose { transform: { position: Position; orientation: { x: number; y: number; z: number; w: number } }; emulatedPosition?: boolean }
interface Space extends EventTarget {}
interface HitSource { cancel(): void }
interface Frame {
  getViewerPose(space: Space): Pose | null;
  getHitTestResults(source: HitSource): { getPose(space: Space): Pose | null }[];
}
interface Session extends EventTarget {
  visibilityState: string;
  domOverlayState?: { type: string };
  requestReferenceSpace(type: string): Promise<Space>;
  requestHitTestSource(options: { space: Space }): Promise<HitSource>;
  requestAnimationFrame(callback: (time: number, frame: Frame) => void): number;
  end(): Promise<void>;
}
interface Scene extends HTMLElement {
  hasLoaded: boolean;
  enterAR(): Promise<void>;
  renderer: { xr: { getSession(): Session | null } };
}

// Chrome 156+ exposes WebXR projection layers; three.js then renders into them, but nothing appears in immersive-ar.
// Removing the method makes three.js fall back to the classic XRWebGLLayer path.
const binding = (globalThis as { XRWebGLBinding?: { prototype: Record<string, unknown> } }).XRWebGLBinding;
if (binding) delete binding.prototype.createProjectionLayer;

function registerArrow(aframe: NonNullable<typeof window.AFRAME>) {
  // Reuse the cylinder + cone arrow, with +X as the canonical direction.
  aframe.registerComponent('direction-arrow', {
    schema: { length: { default: .45 }, direction: { type: 'vec3', default: '0 0 -1' }, color: { default: '#e53935' } },
    init(this: any) {
      this.shaft = document.createElement('a-cylinder');
      this.head = document.createElement('a-cone');
      this.el.append(this.shaft, this.head);
    },
    update(this: any) {
      const length = this.data.length, shaft = length * .72, head = length * .28;
      const direction = new aframe.THREE.Vector3(this.data.direction.x, 0, this.data.direction.z).normalize();
      this.el.object3D.quaternion.setFromUnitVectors(new aframe.THREE.Vector3(1, 0, 0), direction);
      this.shaft.setAttribute('geometry', `primitive: cylinder; radius: ${length * .06}; height: ${shaft}`);
      this.head.setAttribute('geometry', `primitive: cone; radiusBottom: ${length * .20}; radiusTop: 0; height: ${head}`);
      this.shaft.setAttribute('position', `${-head / 2} 0 0`);
      this.head.setAttribute('position', `${shaft / 2} 0 0`);
      for (const part of [this.shaft, this.head]) {
        part.setAttribute('rotation', '0 0 -90');
        part.setAttribute('material', `color: ${this.data.color}; roughness: 0.35`);
      }
    },
  });
}

function loadAFrame(): Promise<NonNullable<typeof window.AFRAME>> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://aframe.io/releases/1.7.1/aframe.min.js';
    script.onload = () => window.AFRAME
      ? resolve(window.AFRAME)
      : reject(new Error('A-Frame is unavailable. The map and QR check-in still work.'));
    script.onerror = () => reject(new Error('A-Frame could not load. The map and QR check-in still work.'));
    document.head.append(script);
  });
}

interface ArEvents {
  hasDraft(): boolean;
  onRecordingComplete(route: Route): void;
  onStateChange(supported: boolean, busy: boolean): void;
}

export class ArNavigation {
  private readonly scene = document.querySelector<Scene>('a-scene')!;
  private supported = false;
  private starting = false;
  private session: Session | null = null;
  private space: Space | null = null;
  private hitSource: HitSource | null = null;
  private mode: 'record' | 'play' = 'record';
  private activeRoute: PlaybackRoute | null = null;
  private onArrival: (() => void) | undefined;
  private points: Point[] = [];
  private calibration: Calibration | null = null;
  private origin: Position | null = null;
  private viewer: Position | null = null;
  private hit: Position | null = null;
  private yaw: number | null = null;
  private tracked = false;
  private interrupted = false;
  private segmentIndex = 0;
  private arrived = false;
  private renderedKey = '';

  constructor(private readonly events: ArEvents) {
    this.scene.addEventListener('enter-vr', () => { void this.setupSession(); });
    button('origin').onclick = () => this.confirmOrigin();
    button('heading').onclick = () => this.confirmHeading();
    button('add').onclick = () => this.addPoint('arrow');
    button('turn-left').onclick = () => this.addPoint('turn', 'left');
    button('turn-right').onclick = () => this.addPoint('turn', 'right');
    button('finish').onclick = () => this.addPoint('destination');
    button('undo').onclick = () => this.undo();
    button('advance').onclick = () => this.advance();
    button('xr-exit').onclick = () => this.exit();
    byId('xr-overlay').addEventListener('beforexrselect', event => event.preventDefault());
  }

  record(route: Route) { this.begin('record', route); }

  play(route: PlaybackRoute, onArrival?: () => void) { this.begin('play', route, onArrival); }

  private notifyState() {
    this.events.onStateChange(this.supported, this.starting || !!this.session);
  }

  async probe() {
    const xr = (navigator as Navigator & { xr?: { isSessionSupported(mode: string): Promise<boolean> } }).xr;
    try {
      if (!isSecureContext) throw new Error('HTTPS is required (localhost is allowed for development).');
      if (!xr || !await xr.isSessionSupported('immersive-ar')) throw new Error('This browser/device does not support immersive WebXR AR. Use a compatible AR device and browser.');
      const aframe = await loadAFrame();
      registerArrow(aframe);
      if (!this.scene.hasLoaded) await new Promise<void>(resolve => this.scene.addEventListener('loaded', () => resolve(), { once: true }));
      this.supported = true;
      byId('capability').textContent = 'Immersive AR is supported. Hit-test and DOM-overlay support will be required when you start; permission may be requested.';
    } catch (error) { byId('capability').textContent = errorText(error); }
    this.notifyState();
  }

  private begin(nextMode: 'record' | 'play', route: PlaybackRoute, onArrival?: () => void) {
    if (!this.supported || this.starting || this.session) return;
    this.mode = nextMode;
    this.activeRoute = route;
    this.onArrival = onArrival;
    this.points = [];
    this.calibration = null;
    this.origin = null;
    this.segmentIndex = 0;
    this.arrived = false;
    this.interrupted = false;
    input('xr-spot').value = route.instructions.spot;
    input('xr-facing').value = route.instructions.facing;
    this.starting = true;
    this.notifyState();
    // No asynchronous capability checks here: preserve the click's user activation.
    void this.scene.enterAR().catch(error => {
      message(`AR could not start: ${errorText(error)}. Hit testing and DOM overlay are mandatory; check permissions, HTTPS and browser support.`, true);
    }).finally(() => { this.starting = false; this.notifyState(); });
  }

  private async setupSession() {
    const current = this.scene.renderer.xr.getSession();
    if (!current || this.session === current) return;
    this.session = current;
    current.addEventListener('end', () => this.endSession(current), { once: true });
    const start = this.activeRoute?.start ?? 'U328';
    current.addEventListener('visibilitychange', () => {
      if (current.visibilityState !== 'visible') this.interrupt(current, `Session interrupted. Exit and recalibrate at ${start}.`);
    });
    document.documentElement.classList.add('xr-active');
    try {
      if (!current.domOverlayState) throw new Error('DOM-overlay controls are unavailable.');
      const space = await current.requestReferenceSpace('local');
      if (this.session !== current) return;
      this.space = space;
      space.addEventListener('reset', () => {
        this.interrupt(current, `XR reference space reset. Exit and recalibrate at ${start}.`);
      });
      const viewerSpace = await current.requestReferenceSpace('viewer');
      if (this.session !== current) return;
      const hitSource = await current.requestHitTestSource({ space: viewerSpace });
      if (this.session !== current) {
        hitSource.cancel();
        return;
      }
      this.hitSource = hitSource;
      const nextFrame = (_time: number, frame: Frame) => {
        if (this.session !== current) return;
        current.requestAnimationFrame(nextFrame);
        this.updateFrame(frame);
      };
      current.requestAnimationFrame(nextFrame);
    } catch (error) {
      if (this.session !== current) return;
      message(`WebXR setup failed: ${errorText(error)}. No fallback is used.`, true);
      try { await current.end(); } catch { this.endSession(current); }
    }
  }

  private interrupt(current: Session, status: string) {
    if (this.session !== current) return;
    this.interrupted = true;
    this.loseTracking();
    this.updateOverlay(status);
  }

  private loseTracking() {
    this.tracked = false;
    this.hit = null;
    this.viewer = null;
    this.yaw = null;
    byId('arrows').setAttribute('visible', 'false');
    byId('reticle').setAttribute('visible', 'false');
  }

  private endSession(current: Session) {
    if (this.session !== current) return;
    this.hitSource?.cancel();
    this.hitSource = null;
    this.session = null;
    this.space = null;
    this.loseTracking();
    this.calibration = null;
    this.origin = null;
    this.renderedKey = '';
    byId('arrows').replaceChildren();
    document.documentElement.classList.remove('xr-active');
    if (this.mode === 'record' && this.points.length && !this.events.hasDraft()) {
      message('Recording ended before completion. Incomplete points were discarded; only finished tracks can be saved. Recalibrate at U328 to start again.');
    }
    this.points = [];
    this.onArrival = undefined;
    this.notifyState();
  }

  private updateFrame(frame: Frame) {
    if (!this.session || !this.space || !this.hitSource) return;
    if (this.interrupted || this.session.visibilityState !== 'visible') {
      this.loseTracking();
      this.updateOverlay(`Session interrupted. Exit and start again at ${this.activeRoute?.start ?? 'U328'}.`);
      return;
    }
    try {
      const pose = frame.getViewerPose(this.space);
      if (!pose || pose.emulatedPosition) {
        this.loseTracking();
        this.updateOverlay('Tracking lost. Arrows hidden; controls paused. Move slowly to recover tracking.');
        return;
      }
      const { x, y, z } = pose.transform.position;
      this.tracked = true;
      this.viewer = { x, y, z };
      const q = pose.transform.orientation;
      const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
      this.yaw = Math.hypot(fx, fz) > .3 ? Math.atan2(-fx, -fz) : null;
      const result = frame.getHitTestResults(this.hitSource)[0]?.getPose(this.space);
      this.hit = null;
      if (result) {
        const rotation = result.transform.orientation;
        const normalY = 1 - 2 * (rotation.x * rotation.x + rotation.z * rotation.z);
        const p = result.transform.position;
        if (normalY > .9 && (!this.origin || Math.abs(p.y - this.origin.y) < .25)) this.hit = { x: p.x, y: p.y, z: p.z };
      }
      const showHit = !!this.hit && (this.mode === 'record' || !this.origin);
      byId('reticle').setAttribute('visible', String(showHit));
      if (this.hit) byId('reticle').setAttribute('position', `${this.hit.x} ${this.hit.y + .015} ${this.hit.z}`);
      this.renderArrows();
      this.updateOverlay();
    } catch {
      this.loseTracking();
      this.updateOverlay('Tracking data unavailable. Controls paused; exit and recalibrate if this persists.');
    }
  }

  private updateOverlay(status?: string) {
    const recording = this.mode === 'record', calibrated = !!this.calibration;
    const start = this.activeRoute?.start ?? 'U328';
    byId('xr-title').textContent = `${recording ? 'Record' : 'Walk'} · ${start} → ${this.activeRoute?.destination ?? ''}`;
    byId('xr-edit').hidden = !recording || calibrated;
    byId('xr-instructions').textContent = !this.origin ? `${input('xr-spot').value} Aim at that floor spot and confirm the origin.` : !calibrated ? `Stand at the same spot. Face: ${input('xr-facing').value}. Hold the phone looking horizontally in that direction, then explicitly confirm.` : recording ? 'Aim at the floor ahead. Add arrows along this corridor; mark each corner with Turn left or Turn right. Finish at the destination.' : `Destination: ${this.activeRoute?.destination}. Follow only this corridor segment.`;
    const live = this.tracked && !this.interrupted;
    for (const id of ['origin', 'heading', 'add', 'turn-left', 'turn-right', 'undo', 'finish', 'advance']) button(id).disabled = true;
    button('origin').hidden = !!this.origin; button('origin').disabled = !live || !this.hit;
    button('heading').hidden = !this.origin || calibrated; button('heading').disabled = !live || this.yaw === null || !this.viewer || !this.origin || distance(this.viewer, this.origin) > 1;
    for (const id of ['add', 'turn-left', 'turn-right', 'undo', 'finish']) button(id).hidden = !recording || !calibrated || this.events.hasDraft();
    for (const id of ['add', 'turn-left', 'turn-right', 'finish']) button(id).disabled = !live || !this.hit || !calibrated;
    button('undo').disabled = !live || this.points.length < 2;
    button('advance').hidden = recording || !calibrated || this.arrived;
    if (!recording && calibrated && this.activeRoute) {
      const all = segments(this.activeRoute), end = all[this.segmentIndex].at(-1)!;
      const turnInstruction = end.turn ? `Turn ${end.turn}` : 'Corner';
      button('advance').textContent = this.segmentIndex === all.length - 1 ? 'Confirm arrival' : end.turn ? `Confirm ${end.turn} turn` : 'Confirm corner';
      button('advance').disabled = !canAdvance(this.viewer, this.calibration, end, live);
      const meters = this.viewer ? distance(this.viewer, toWorld(end, this.calibration!)).toFixed(1) : '?';
      status ??= this.arrived ? 'Arrival confirmed. Exit AR when ready.' : `Segment ${this.segmentIndex + 1} of ${all.length}. ${end.kind === 'turn' ? `${turnInstruction} in ${meters} m` : `${meters} m to destination`}; confirm within ${THRESHOLD} m.`;
    }
    if (!calibrated && this.origin && live) status ??= !this.viewer || distance(this.viewer, this.origin) > 1 ? 'Stand within 1 m of the selected floor origin to confirm your facing direction.' : this.yaw === null ? 'Hold the camera looking horizontally toward your described feature.' : 'Facing the recorded feature? Confirm the direction to finish calibration.';
    byId('xr-status').textContent = status ?? (!live ? 'Waiting for tracking…' : !calibrated ? (this.hit ? 'Horizontal surface found. Confirm that it is the correct floor spot.' : 'Move the phone slowly to find the floor.') : recording ? `${this.points.length} points captured. ${this.hit ? 'Floor target ready.' : 'Find a floor target at the calibrated floor height.'}` : '');
  }

  private canInteract() { return this.tracked && !this.interrupted && !!this.session && this.session.visibilityState === 'visible'; }

  private confirmOrigin() {
    if (!this.canInteract() || !this.hit || this.origin) return;
    if (!input('xr-spot').value.trim() || !input('xr-facing').value.trim()) { this.updateOverlay('Describe both the starting spot and facing direction first.'); return; }
    this.origin = { ...this.hit }; this.updateOverlay();
  }

  private confirmHeading() {
    if (!this.canInteract() || !this.origin || this.yaw === null || this.calibration || !this.viewer) return;
    if (distance(this.viewer, this.origin) > 1) { this.updateOverlay('Stand within 1 m of the selected floor origin before confirming direction.'); return; }
    if (!input('xr-spot').value.trim() || !input('xr-facing').value.trim()) { this.updateOverlay('Starting spot and facing instructions cannot be empty.'); return; }
    this.calibration = { ...this.origin, yaw: this.yaw };
    if (this.mode === 'record') this.points = [{ x: 0, z: 0, kind: 'arrow' }];
    this.renderedKey = ''; this.updateOverlay();
  }

  private addPoint(kind: Point['kind'], turn?: Point['turn']) {
    if (!this.canInteract() || !this.hit || !this.calibration || this.mode !== 'record' || this.events.hasDraft()) return;
    const point: Point = { ...toLocal(this.hit, this.calibration), kind, ...(turn ? { turn } : {}) };
    if (distance(point, this.points.at(-1)!) < .25) { this.updateOverlay('Select a floor point at least 0.25 m from the last point.'); return; }
    if (Math.abs(point.x) > 500 || Math.abs(point.z) > 500 || this.points.length >= 500) { this.updateOverlay('Track limit reached (500 points, 500 m from origin). Undo a point or finish nearer the origin.'); return; }
    this.points.push(point); this.renderedKey = '';
    if (kind === 'destination') {
      try {
        const route = validateRoute({ ...this.activeRoute, instructions: { spot: input('xr-spot').value, facing: input('xr-facing').value }, points: [...this.points] });
        this.events.onRecordingComplete(route);
        void this.session?.end().catch(error => this.updateOverlay(`Track complete. Exit AR to save it: ${errorText(error)}`));
      } catch (error) { this.points.pop(); this.updateOverlay(errorText(error)); }
    } else this.updateOverlay();
  }

  private undo() {
    if (!this.canInteract() || this.mode !== 'record' || this.points.length < 2 || this.events.hasDraft()) return;
    this.points.pop();
    this.renderedKey = '';
    this.updateOverlay();
  }

  private advance() {
    if (!this.activeRoute || !this.calibration || this.mode !== 'play' || this.arrived) return;
    const all = segments(this.activeRoute), end = all[this.segmentIndex].at(-1)!;
    if (!canAdvance(this.viewer, this.calibration, end, this.canInteract())) return;
    if (this.segmentIndex === all.length - 1) {
      this.arrived = true;
      this.onArrival?.();
    } else {
      this.segmentIndex++;
    }
    this.renderedKey = '';
    this.renderArrows();
    this.updateOverlay();
  }

  private exit() { void this.session?.end().catch(error => this.updateOverlay(`Could not exit: ${errorText(error)}. Use the browser's exit control.`)); }

  private renderArrows() {
    const group = byId('arrows');
    group.setAttribute('visible', String(this.tracked && !!this.calibration && !this.arrived && !this.interrupted));
    const calibration = this.calibration;
    if (!calibration || !this.activeRoute) return;
    const key = `${this.mode}-${this.segmentIndex}-${this.points.length}-${this.arrived}`;
    if (this.renderedKey === key) return;
    this.renderedKey = key;
    group.replaceChildren();
    let visible: Point[];
    if (this.mode === 'play') visible = segments(this.activeRoute)[this.segmentIndex];
    else {
      const lastTurn = this.points.findLastIndex(p => p.kind === 'turn');
      visible = this.points.slice(Math.max(0, lastTurn));
    }
    visible.forEach((point, i) => {
      const position = toWorld(point, calibration);
      const next = visible[i + 1], previous = visible[i - 1];
      const target = next ? toWorld(next, calibration) : previous ? position : toWorld({ x: point.x, z: point.z - 1 }, calibration);
      const from = !next && previous ? toWorld(previous, calibration) : position;
      let dx = target.x - from.x, dz = target.z - from.z;
      if (!next && previous && point.kind === 'turn' && point.turn) {
        [dx, dz] = point.turn === 'left' ? [dz, -dx] : [-dz, dx];
      }
      const arrow = document.createElement('a-entity');
      arrow.setAttribute('position', `${position.x} ${position.y + .08} ${position.z}`);
      arrow.setAttribute('direction-arrow', `length: 0.45; direction: ${dx} 0 ${dz}; color: ${point.kind === 'arrow' ? '#e53935' : '#167c42'}`);
      group.append(arrow);
    });
  }
}
