import { byId, button } from './dom';
import type { QrScanner } from './qr-scanner';
import type { PlaybackRoute } from './routes';
import exampleMap from './graph/map.json';
import { asPlaybackRoute, turnAt } from './graph/playback';
import { findPath, getNode, getRooms } from './graph/routing';
import type { MapNode } from './graph/types';

const map = exampleMap;
const svgNamespace = 'http://www.w3.org/2000/svg';

function drawMap(svg: SVGSVGElement, path: MapNode[], start: MapNode | null, target: MapNode | null) {
  const left = Math.min(...map.nodes.map(node => node.x));
  const top = Math.max(...map.nodes.map(node => node.y));
  const right = Math.max(...map.nodes.map(node => node.x));
  const bottom = Math.min(...map.nodes.map(node => node.y));
  const scale = 22, margin = 30;
  svg.setAttribute('viewBox', `0 0 ${(right - left) * scale + margin * 2} ${(top - bottom) * scale + margin * 2}`);
  const position = (node: MapNode) => [(node.x - left) * scale + margin, (top - node.y) * scale + margin];
  const marker = (name: string, attrs: Record<string, string | number>) => {
    const element = document.createElementNS(svgNamespace, name);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
    svg.append(element);
    return element;
  };
  svg.replaceChildren();
  for (const edge of map.edges) {
    const from = getNode(map, edge.from), to = getNode(map, edge.to);
    if (!from || !to) continue;
    const [x1, y1] = position(from), [x2, y2] = position(to);
    marker('line', { x1, y1, x2, y2, class: 'map-edge' });
  }
  if (path.length > 1) {
    marker('polyline', { points: path.map(node => position(node).join(',')).join(' '), class: 'map-path' });
  }
  for (const node of map.nodes) {
    const [cx, cy] = position(node);
    const role = node === start ? ' map-start' : node === target ? ' map-end' : '';
    marker('circle', { cx, cy, r: role ? 9 : 5, class: 'map-node' + role });
    if (node.room) {
      marker('text', { x: cx, y: cy + (node.y < 0 ? 21 : -13), 'text-anchor': 'middle' }).textContent = node.name.replace('Raum ', '');
    }
  }
}

export class MapNavigation {
  private readonly start = byId<HTMLSelectElement>('map-start');
  private readonly destination = byId<HTMLSelectElement>('map-destination');
  private readonly mapAr = button('map-ar');
  private readonly checkIn = button('map-check-in');
  private readonly scan = button('map-scan');
  private readonly stop = button('map-stop-scan');
  private readonly scannerElement = byId('map-scanner');
  private readonly mapStatus = byId('map-status');
  private readonly scanStatus = byId('map-scan-status');
  private readonly list = byId<HTMLOListElement>('map-directions');
  private readonly svg = document.querySelector<SVGSVGElement>('#floor-map')!;

  private arSupported = false;
  private arBusy = false;
  private scannerBusy = false;
  private scanner?: QrScanner;
  private arRoute: PlaybackRoute | null = null;
  private arDestination?: MapNode;
  private nextCheckIn?: MapNode;

  constructor(play: (route: PlaybackRoute, onArrival: () => void) => void) {
    for (const node of map.nodes) this.start.add(new Option(node.name, node.id));
    for (const room of getRooms(map)) this.destination.add(new Option(room.name, room.id));
    const links = byId('map-marker-links');
    for (const node of map.nodes) {
      const link = document.createElement('a');
      link.href = `${import.meta.env.BASE_URL}qr-codes/${node.id}.png`;
      link.textContent = node.name;
      links.append(link);
    }

    this.scan.onclick = () => { void this.startScanning(); };
    this.stop.onclick = () => {
      this.scanStatus.textContent = '';
      void this.stopScanning();
    };
    this.start.onchange = () => this.render();
    this.destination.onchange = () => this.render();
    this.checkIn.onclick = () => { if (this.nextCheckIn) this.locate(this.nextCheckIn); };
    this.mapAr.onclick = () => {
      const end = this.arDestination;
      if (this.arRoute && end) play(this.arRoute, () => this.locate(end));
    };
    this.render();
  }

  setArState(supported: boolean, busy: boolean) {
    this.arSupported = supported;
    this.arBusy = busy;
    this.updateControls();
  }

  private updateControls() {
    this.mapAr.disabled = !this.arSupported || this.arBusy || this.scannerBusy || !this.arRoute;
    this.scan.disabled = this.scannerBusy || this.arBusy;
    this.start.disabled = this.arBusy;
    this.destination.disabled = this.arBusy;
    this.checkIn.disabled = this.arBusy || this.scannerBusy;
  }

  private render() {
    const here = getNode(map, this.start.value);
    const there = getNode(map, this.destination.value);
    const path = here && there ? findPath(map, here.id, there.id) ?? [] : [];
    this.arRoute = asPlaybackRoute(path);
    this.arDestination = path.at(-1);
    this.nextCheckIn = path.find((_, index) => turnAt(path, index))
      ?? (path.length > 1 ? this.arDestination : undefined);
    drawMap(this.svg, path, here, there);

    this.list.replaceChildren();
    this.list.hidden = path.length < 2;
    this.checkIn.hidden = !this.nextCheckIn;
    if (this.nextCheckIn) this.checkIn.textContent = `I’m at ${this.nextCheckIn.name}`;
    if (!here || !there) {
      this.mapStatus.textContent = 'Choose a starting point or scan its QR code, then choose a room.';
    } else if (here === there) {
      this.mapStatus.textContent = `You’re at ${there.name}.`;
    } else if (!path.length) {
      this.mapStatus.textContent = 'There is no route between these points on this map.';
    } else {
      let total = 0;
      for (let i = 1; i < path.length; i++) {
        const node = path[i], previous = path[i - 1];
        const distance = Math.hypot(node.x - previous.x, node.y - previous.y);
        total += distance;
        const turn = turnAt(path, i - 1);
        const item = document.createElement('li');
        item.textContent = `${turn ? `Turn ${turn} and go` : 'Go'} ${Math.round(distance)} m to ${node.name}.`;
        this.list.append(item);
      }
      this.mapStatus.textContent = `${here.name} → ${there.name} · ${Math.round(total)} m`;
    }
    this.updateControls();
  }

  private locate(node: MapNode) {
    this.start.value = node.id;
    this.render();
  }

  private async startScanning() {
    if (this.scannerBusy) return;
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      this.scanStatus.textContent = 'QR scanning needs camera access on HTTPS. You can select your starting point instead.';
      return;
    }
    this.scannerBusy = true;
    this.scannerElement.hidden = false;
    this.scanStatus.textContent = 'Starting the camera…';
    this.updateControls();
    let found = false;
    let started = false;
    try {
      if (!this.scanner) {
        const { QrScanner } = await import('./qr-scanner');
        this.scanner = new QrScanner(this.scannerElement.id);
      }
      await this.scanner.start(({ node }) => {
        if (found) return;
        const match = getNode(map, node);
        if (!match) {
          this.scanStatus.textContent = 'This marker is not on the sample floor map.';
          return;
        }
        found = true;
        this.locate(match);
        this.scanStatus.textContent = `Marker found at ${match.name}.`;
        if (started) void this.stopScanning();
      });
      started = true;
      if (found) {
        await this.stopScanning();
        return;
      }
      this.stop.hidden = false;
      this.stop.disabled = false;
      this.scanStatus.textContent = 'Point the camera at one of this map’s QR markers.';
    } catch {
      this.scanStatus.textContent = 'The camera could not start. Check camera permission or select your starting point.';
      this.resetScannerControls();
    }
  }

  private async stopScanning() {
    this.stop.disabled = true;
    try {
      await this.scanner?.stop();
      this.resetScannerControls();
    } catch {
      this.scanStatus.textContent = 'The camera could not stop. Use Stop camera to retry.';
      this.stop.hidden = false;
      this.stop.disabled = false;
    }
  }

  private resetScannerControls() {
    this.scannerElement.hidden = true;
    this.stop.hidden = true;
    this.stop.disabled = true;
    this.scannerBusy = false;
    this.updateControls();
  }
}
