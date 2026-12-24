/**
 * Admin API client.
 *
 * GitHub credentials stay in the Vercel function. This module deliberately
 * contains no token or repository configuration so they cannot reach a browser.
 */

export interface GithubConfig {
  connected: true;
}

const ADMIN_API_URL = '/api/admin';
const MAX_PROJECT_IMAGE_SIZE = 3 * 1024 * 1024;

async function adminRequest<T>(method: 'GET' | 'POST' | 'DELETE', payload?: Record<string, unknown>): Promise<T> {
  const query = method === 'GET' && payload
    ? `?${new URLSearchParams(Object.entries(payload).map(([key, value]) => [key, String(value)])).toString()}`
    : '';

  const response = await fetch(`${ADMIN_API_URL}${query}`, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' || !payload ? undefined : JSON.stringify(payload),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || `Admin API error ${response.status}`);
  }

  return result as T;
}

export async function login(password: string): Promise<GithubConfig> {
  if (!password) throw new Error('Passwort ist erforderlich.');
  await adminRequest('POST', { action: 'login', password });
  return { connected: true };
}

export async function logout(): Promise<void> {
  await adminRequest('POST', { action: 'logout' });
}

/** Read a JSON data file from the protected server-side GitHub connection. */
export async function readDataFile<T>(_cfg: GithubConfig, name: string): Promise<{ data: T; sha: string }> {
  return adminRequest('GET', { action: 'read-data', name });
}

/** Write a JSON data file and create a Git commit. */
export async function writeDataFile<T>(_cfg: GithubConfig, name: string, data: T, sha: string, action: string) {
  return adminRequest<{ content: { sha: string } }>('POST', { action: 'write-data', name, data, sha, message: action });
}

/** Read one project or insight including its full content. */
export async function readItem<T>(_cfg: GithubConfig, collection: string, id: string): Promise<{ data: T; sha: string }> {
  return adminRequest('GET', { action: 'read-item', collection, id });
}

/** Write one project or insight and create a Git commit. */
export async function writeItem<T>(_cfg: GithubConfig, collection: string, id: string, data: T, sha: string | undefined, action: string) {
  return adminRequest('POST', { action: 'write-item', collection, id, data, sha, message: action });
}

/** Delete one project or insight data file. */
export async function deleteFile(_cfg: GithubConfig, filePath: string, sha: string, message: string) {
  return adminRequest('DELETE', { action: 'delete-item', filePath, sha, message });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }

  return btoa(binary);
}

/** Upload an image to GitHub and return its public path in this project. */
export async function uploadProjectImage(_cfg: GithubConfig, file: File, projectTitle: string): Promise<string> {
  const acceptedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!acceptedTypes.has(file.type)) {
    throw new Error('Bitte nur PNG-, JPG- oder WebP-Dateien auswählen.');
  }
  if (file.size === 0 || file.size > MAX_PROJECT_IMAGE_SIZE) {
    throw new Error('Das Bild darf maximal 3 MB groß sein.');
  }

  const base64 = arrayBufferToBase64(await file.arrayBuffer());
  const result = await adminRequest<{ imagePath: string }>('POST', {
    action: 'upload-project-image',
    fileName: file.name,
    contentType: file.type,
    contentBase64: base64,
    projectTitle,
  });

  return result.imagePath;
}
