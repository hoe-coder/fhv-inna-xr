import type { PlaybackRoute, Point } from '../routes';
import type { MapNode } from './types';

export function turnAt(path: MapNode[], index: number): Point['turn'] {
  const previous = path[index - 1];
  const current = path[index];
  const next = path[index + 1];
  if (!previous || !next) return;
  const ax = current.x - previous.x, ay = current.y - previous.y;
  const bx = next.x - current.x, by = next.y - current.y;
  const angle = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  return Math.abs(angle) < Math.PI / 12 ? undefined : angle > 0 ? 'left' : 'right';
}

export function asPlaybackRoute(path: MapNode[]): PlaybackRoute | null {
  const start = path[0], next = path[1], end = path.at(-1);
  if (!start || !next || !end) return null;
  const length = Math.hypot(next.x - start.x, next.y - start.y);
  if (!length) return null;
  const forwardX = (next.x - start.x) / length;
  const forwardY = (next.y - start.y) / length;
  return {
    id: 'map-' + start.id + '-' + end.id,
    start: start.name,
    destination: end.name,
    instructions: {
      spot: `Stand at the marked floor point for ${start.name}.`,
      facing: `Face along the first leg toward ${next.name}.`,
    },
    points: path.map((node, index): Point => {
      const dx = node.x - start.x, dy = node.y - start.y;
      const x = dx * forwardY - dy * forwardX;
      const z = -(dx * forwardX + dy * forwardY);
      if (index === path.length - 1) return { x, z, kind: 'destination' };
      const turn = turnAt(path, index);
      return turn ? { x, z, kind: 'turn', turn } : { x, z, kind: 'arrow' };
    }),
  };
}
