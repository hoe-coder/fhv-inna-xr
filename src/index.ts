import '../style.css';
import { ArNavigation } from './ar-navigation';
import { CameraNavigation } from './camera-navigation';
import { byId } from './dom';
import { MapNavigation } from './map-navigation';
import { RouteLibrary } from './route-library';
import { RouteLibraryView } from './route-library-view';

const library = new RouteLibrary();
const camera = new CameraNavigation();
let useWebXr = false;
const ar = new ArNavigation({
  hasDraft: () => library.draft !== null,
  onRecordingComplete: route => routes.showRecording(route),
  onStateChange: (supported, busy) => {
    useWebXr = supported;
    routes.setArState(supported, busy);
    map.setArState(supported || camera.available, busy);
    if (!supported && camera.available) {
      byId('capability').textContent = 'Walk in AR uses camera directions and manual check-ins on this device.';
      byId('map-ar').setAttribute('aria-describedby', 'capability');
      byId('ar-walk-help').textContent = 'Camera guidance shows directions over the camera feed. Confirm each waypoint when you reach it.';
    }
  },
});
const routes = new RouteLibraryView(library, route => ar.record(route), route => ar.play(route));
const map = new MapNavigation((route, path, onCheckIn) => {
  if (useWebXr) {
    ar.play(route, () => onCheckIn(path[path.length - 1]));
    return;
  }
  camera.walk(path, onCheckIn);
});

void ar.probe();
