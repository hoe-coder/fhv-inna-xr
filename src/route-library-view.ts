import { byId, button, errorText, input, message } from './dom';
import { RouteLibrary } from './route-library';
import { MAX_BYTES, parseRoute, segments, serialize, validateRoute } from './routes';
import type { Route } from './routes';

export class RouteLibraryView {
  private readonly selector = byId<HTMLSelectElement>('route-select');
  private arSupported = false;
  private arBusy = false;

  constructor(
    private readonly library: RouteLibrary,
    record: (route: Route) => void,
    play: (route: Route) => void,
  ) {
    this.selector.addEventListener('change', () => this.render());
    button('export').onclick = () => this.exportRoute(this.selected());
    button('export-draft').onclick = () => this.exportRoute(this.library.draft);
    button('export-storage').onclick = () => {
      const raw = this.library.rawBackup;
      if (raw !== null) this.download(raw, 'inna-unreadable-storage.json');
    };
    button('clear-storage').onclick = () => this.clearStorage();
    button('delete').onclick = () => this.deleteSelected();
    button('save').onclick = () => this.saveDraft();
    button('discard').onclick = () => {
      if (!confirm('Discard the unsaved track?')) return;
      this.library.setDraft(null);
      this.render();
    };
    byId('import').addEventListener('change', () => { void this.importFile(); });
    byId('record-form').addEventListener('submit', event => {
      event.preventDefault();
      try {
        const route = this.newRoute();
        if (this.library.draft) {
          message('Save, export and discard, or discard the existing unsaved track before recording another.', true);
          return;
        }
        record(route);
      } catch (error) { message(errorText(error), true); }
    });
    button('play').onclick = () => {
      const route = this.selected();
      if (route) play(route);
    };

    try {
      this.library.load();
    } catch (error) {
      message(`Local storage could not be loaded: ${errorText(error)}. Nothing has been overwritten. Recording, import and JSON export remain available.`, true);
    }
    this.render();
  }

  setArState(supported: boolean, busy: boolean) {
    this.arSupported = supported;
    this.arBusy = busy;
    this.render();
  }

  showRecording(route: Route) {
    this.library.setDraft(route);
    message('Track completed but not yet saved. Save as new track or export JSON below.');
    this.render();
  }

  private selected() {
    return this.library.savedRoutes.find(route => route.id === this.selector.value);
  }

  private render(selectId = this.selector.value) {
    const { savedRoutes, draft, blocked, rawBackup, canSave } = this.library;
    this.selector.replaceChildren();
    if (!savedRoutes.length) this.selector.add(new Option('No saved routes', ''));
    for (const route of savedRoutes) this.selector.add(new Option(route.destination, route.id));
    if (savedRoutes.some(route => route.id === selectId)) this.selector.value = selectId;
    const route = this.selected();
    byId('route-details').textContent = route
      ? `${route.points.length} points · ${segments(route).length} corridor segments. Start at U328: ${route.instructions.spot}. Face: ${route.instructions.facing}`
      : 'No routes saved yet. Import a route JSON file or create a track.';
    const arUnavailable = !this.arSupported || this.arBusy;
    button('play').disabled = !route || arUnavailable;
    button('record').disabled = arUnavailable;
    button('export').disabled = !route;
    button('delete').disabled = !route || blocked;
    byId('storage-recovery').hidden = !blocked;
    button('export-storage').disabled = rawBackup === null;
    byId('draft-panel').hidden = !draft;
    byId('draft-details').textContent = draft
      ? `U328 → ${draft.destination} · ${draft.points.length} points. Starting spot: ${draft.instructions.spot}. Face: ${draft.instructions.facing}`
      : '';
    button('save').disabled = !canSave;
  }

  private download(raw: string, filename: string) {
    const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private exportRoute(route: Route | null | undefined) {
    if (route) this.download(serialize(route), `inna-${route.id}.json`);
  }

  private clearStorage() {
    if (!confirm('Clear unreadable local storage? Export the original data first. This cannot be undone.')) return;
    try {
      this.library.clear();
      message('Unreadable storage cleared. Save your unsaved track explicitly.');
      this.render();
    } catch (error) { message(`Storage could not be cleared: ${errorText(error)}`, true); }
  }

  private deleteSelected() {
    const route = this.selected();
    if (!route || !confirm(`Delete the route to "${route.destination}" locally? Export it first if you need a backup.`)) return;
    try {
      this.library.delete(route.id);
      message('Track deleted.');
    } catch (error) { this.reportSaveError(error); }
    this.render();
  }

  private saveDraft() {
    try {
      const saved = this.library.saveDraft();
      if (!saved) return;
      message('Saved as a new local track. Export JSON for a separate backup.');
      this.render(saved.id);
    } catch (error) {
      this.reportSaveError(error);
      this.render();
    }
  }

  private reportSaveError(error: unknown) {
    message(`Could not save local changes: ${errorText(error)}. Your unsaved track is still available for JSON export.`, true);
  }

  private async importFile() {
    const control = byId<HTMLInputElement>('import');
    const file = control.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw new Error('File exceeds the 1 MB limit.');
      const imported = parseRoute(await file.text());
      if (this.library.draft && !confirm('Replace the unsaved track with this import? Export it first if needed.')) return;
      this.library.setDraft(imported);
      this.render();
      message('Imported and validated. Review the destination and starting instructions, then Save as new track.');
    } catch (error) {
      message(`Import failed: ${errorText(error)}`, true);
    } finally { control.value = ''; }
  }

  private newRoute(): Route {
    return validateRoute({
      id: crypto.randomUUID(),
      start: 'U328',
      destination: input('destination').value.trim(),
      instructions: { spot: input('start-spot').value.trim(), facing: input('start-facing').value.trim() },
      points: [{ x: 0, z: 0, kind: 'arrow' }, { x: 0, z: -1, kind: 'destination' }],
    });
  }
}
