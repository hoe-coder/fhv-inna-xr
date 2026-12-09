export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const button = (id: string) => byId<HTMLButtonElement>(id);
export const input = (id: string) => byId<HTMLInputElement | HTMLTextAreaElement>(id);

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function message(text: string, error = false) {
  const element = byId('message');
  element.textContent = text;
  element.classList.toggle('error', error);
}
