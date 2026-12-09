import { MAX_ROUTES, parseLibrary, serializeLibrary, validateRoute } from './routes';
import type { Route } from './routes';

const STORAGE_KEY = 'inna.u328.routes.v1';

export class RouteLibrary {
  private routes: Route[] = [];
  private draftRoute: Route | null = null;
  private rawStorage: string | null = null;
  private storageBlocked = false;

  constructor(private readonly storage: () => Storage = () => localStorage) {}

  get savedRoutes(): readonly Route[] { return this.routes; }
  get draft(): Route | null { return this.draftRoute; }
  get rawBackup(): string | null { return this.rawStorage; }
  get blocked(): boolean { return this.storageBlocked; }
  get canSave(): boolean { return !this.storageBlocked && this.routes.length < MAX_ROUTES; }

  load() {
    try {
      this.rawStorage = this.storage().getItem(STORAGE_KEY);
      this.routes = this.rawStorage === null ? [] : parseLibrary(this.rawStorage);
      this.storageBlocked = false;
    } catch (error) {
      this.storageBlocked = true;
      throw error;
    }
  }

  setDraft(route: Route | null) {
    this.draftRoute = route;
  }

  saveDraft(): Route | null {
    if (!this.draftRoute) return null;
    const saved = validateRoute({ ...this.draftRoute, id: crypto.randomUUID() });
    this.persist([...this.routes, saved]);
    this.draftRoute = null;
    return saved;
  }

  delete(id: string) {
    this.persist(this.routes.filter(route => route.id !== id));
  }

  clear() {
    this.storage().removeItem(STORAGE_KEY);
    this.storageBlocked = false;
    this.rawStorage = null;
    this.routes = [];
  }

  private persist(next: Route[]) {
    if (this.storageBlocked) {
      throw new Error('Storage is blocked. Export the unsaved track or recover storage first.');
    }
    const storage = this.storage();
    if (storage.getItem(STORAGE_KEY) !== this.rawStorage) {
      this.storageBlocked = true;
      throw new Error('Stored data changed in another tab. Reload before saving; export any unsaved track first');
    }
    const raw = serializeLibrary(next);
    storage.setItem(STORAGE_KEY, raw);
    this.routes = next;
    this.rawStorage = raw;
  }
}
