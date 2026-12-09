import '../style.css';
import { ArNavigation } from './ar-navigation';
import { MapNavigation } from './map-navigation';
import { RouteLibrary } from './route-library';
import { RouteLibraryView } from './route-library-view';

const library = new RouteLibrary();
const ar = new ArNavigation({
  hasDraft: () => library.draft !== null,
  onRecordingComplete: route => routes.showRecording(route),
  onStateChange: (supported, busy) => {
    routes.setArState(supported, busy);
    map.setArState(supported, busy);
  },
});
const routes = new RouteLibraryView(library, route => ar.record(route), route => ar.play(route));
const map = new MapNavigation((route, onArrival) => ar.play(route, onArrival));

void ar.probe();
