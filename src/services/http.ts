import { CapacitorHttp } from '@capacitor/core';

export class HttpError extends Error {
  constructor(readonly status: number, readonly data: unknown) { super(`HTTP ${status}`); }
}
/** Fehler mit einem Text, der direkt angezeigt werden darf */
export class UserError extends Error {}

type Part = { key: string; value: string } | { key: string; file: Uint8Array; fileName: string };

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface HttpOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  form?: Record<string, string>;
  parts?: Part[];
}

/** Läuft auf Android nativ und damit ohne CORS-Beschränkung. */
export async function http<T>(url: string, o: HttpOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...o.headers };
  let data: unknown;
  let dataType: 'formData' | undefined;
  if (o.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    data = new URLSearchParams(o.form).toString();
  } else if (o.parts) {
    headers['Content-Type'] = `multipart/form-data; boundary=kurbelwerk${crypto.randomUUID()}`;
    dataType = 'formData';
    data = o.parts.map(p => 'file' in p
      ? { key: p.key, type: 'base64File', value: base64(p.file), fileName: p.fileName, contentType: 'application/octet-stream' }
      : { key: p.key, type: 'string', value: p.value });
  }
  const r = await CapacitorHttp.request({
    url, method: o.method ?? 'GET', headers, data, dataType, connectTimeout: 15000, readTimeout: 60000,
  });
  let body: unknown = r.data;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* Text bleibt Text */ } }
  if (r.status < 200 || r.status >= 300) throw new HttpError(r.status, body);
  return body as T;
}

export function explain(e: unknown, service: string): string {
  if (e instanceof UserError) return e.message;
  if (e instanceof HttpError) {
    if (e.status === 401 || e.status === 403) return `${service} lehnt die Anmeldung ab. Zugangsdaten in den Einstellungen prüfen.`;
    if (e.status === 429) return `${service} nimmt gerade keine Anfragen mehr an. Später erneut versuchen.`;
    return `${service} antwortet mit Fehler ${e.status}.`;
  }
  return `${service} ist nicht erreichbar. Internetverbindung prüfen.`;
}
