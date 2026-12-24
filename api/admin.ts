import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const SESSION_COOKIE = 'ok_admin_session';
const SESSION_DURATION_SECONDS = 8 * 60 * 60;
const MAX_IMAGE_SIZE = 3 * 1024 * 1024;
const DATA_FILE_PATHS: Record<string, string> = {
  projects: 'public/data/projects/index.json',
  insights: 'public/data/insights/index.json',
  landings: 'public/data/landings.json',
  clients: 'public/data/clients.json',
  faqs: 'public/data/faqs.json',
  settings: 'public/data/settings.json',
  privacy: 'public/data/privacy.json',
  impressum: 'public/data/impressum.json',
  'special-offer': 'public/data/special-offer.json',
  'homepage-settings': 'public/data/homepage-settings.json',
  'chatbot-settings': 'public/data/chatbot-settings.json',
};
const ITEM_COLLECTIONS = new Set(['projects', 'insights']);
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

type GithubContent = { content: string; sha: string };

function getConfiguration() {
  const token = process.env.GITHUB_TOKEN || process.env.VITE_GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER || process.env.VITE_GITHUB_OWNER;
  const repository = process.env.GITHUB_REPO || process.env.VITE_GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || process.env.VITE_GITHUB_BRANCH || 'main';
  const passwordHash = process.env.ADMIN_PASSWORD_HASH || process.env.VITE_ADMIN_PASSWORD_HASH;

  if (!token || !owner || !repository || !passwordHash) {
    throw new Error('Admin server configuration is incomplete.');
  }

  return { token, owner, repository, branch, passwordHash };
}

function readCookie(request: VercelRequest, name: string): string | undefined {
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return undefined;

  return cookieHeader
    .split(';')
    .map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function signSession(expiresAt: number, secret: string): string {
  const payload = `v1.${expiresAt}`;
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function hasValidSession(request: VercelRequest, secret: string): boolean {
  const session = readCookie(request, SESSION_COOKIE);
  if (!session) return false;

  const [version, expiry, signature] = session.split('.');
  const expiresAt = Number(expiry);
  if (version !== 'v1' || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || !signature) {
    return false;
  }

  const expected = signSession(expiresAt, secret).split('.')[2];
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

function setSessionCookie(response: VercelResponse, token: string) {
  response.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DURATION_SECONDS}`);
}

function clearSessionCookie(response: VercelResponse) {
  response.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
}

function getDataPath(name: unknown): string | undefined {
  return typeof name === 'string' ? DATA_FILE_PATHS[name] : undefined;
}

function getItemPath(collection: unknown, id: unknown): string | undefined {
  if (typeof collection !== 'string' || typeof id !== 'string') return undefined;
  if (!ITEM_COLLECTIONS.has(collection) || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) return undefined;
  return `public/data/${collection}/${id}.json`;
}

function getDeletePath(filePath: unknown): string | undefined {
  if (typeof filePath !== 'string') return undefined;
  const match = /^public\/data\/(projects|insights)\/([a-z0-9][a-z0-9-]{0,80})\.json$/.exec(filePath);
  return match ? getItemPath(match[1], match[2]) : undefined;
}

function slugify(value: unknown): string {
  const text = typeof value === 'string' ? value : 'project';
  const slug = text
    .toLowerCase()
    .replace(/[äöüß]/g, character => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }[character] || character))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return slug || 'project';
}

function isValidImage(contentType: string, image: Buffer): boolean {
  if (contentType === 'image/png') {
    return image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (contentType === 'image/jpeg') {
    return image.length >= 4 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  }
  if (contentType === 'image/webp') {
    return image.length >= 12 && image.subarray(0, 4).toString('ascii') === 'RIFF' && image.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

async function githubRequest<T>(path: string, configuration: ReturnType<typeof getConfiguration>, options?: RequestInit): Promise<T> {
  const response = await fetch(`https://api.github.com/repos/${configuration.owner}/${configuration.repository}/${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${configuration.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `GitHub API error ${response.status}`);
  }

  return response.json() as Promise<T>;
}

async function readFile(filePath: string, configuration: ReturnType<typeof getConfiguration>) {
  const content = await githubRequest<GithubContent>(`contents/${filePath}?ref=${encodeURIComponent(configuration.branch)}`, configuration);
  const decoded = Buffer.from(content.content.replace(/\n/g, ''), 'base64').toString('utf8');
  return { content: decoded, sha: content.sha };
}

async function writeFile(filePath: string, content: string | Buffer, message: string, sha: unknown, configuration: ReturnType<typeof getConfiguration>) {
  const body: Record<string, string> = {
    message: `admin: ${message}`.slice(0, 200),
    content: Buffer.from(content).toString('base64'),
    branch: configuration.branch,
  };
  if (typeof sha === 'string' && sha) body.sha = sha;

  return githubRequest<{ content: { sha: string } }>(`contents/${filePath}`, configuration, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

function getBody(request: VercelRequest): Record<string, unknown> {
  return request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {};
}

export default async function handler(request: VercelRequest, response: VercelResponse) {
  response.setHeader('Cache-Control', 'no-store');

  if (!['GET', 'POST', 'DELETE'].includes(request.method || '')) {
    response.setHeader('Allow', 'GET, POST, DELETE');
    return response.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const body = getBody(request);
    const action = request.method === 'GET' ? request.query.action : body.action;
    const configuration = getConfiguration();
    const sessionSecret = `${configuration.token}:${configuration.passwordHash}`;

    if (action === 'login') {
      if (request.method !== 'POST' || typeof body.password !== 'string') {
        return response.status(400).json({ error: 'Password is required.' });
      }

      const receivedHash = createHash('sha256').update(body.password).digest('hex');
      const expectedHash = configuration.passwordHash.toLowerCase();
      if (receivedHash.length !== expectedHash.length || !timingSafeEqual(Buffer.from(receivedHash), Buffer.from(expectedHash))) {
        return response.status(401).json({ error: 'Ungültiges Passwort.' });
      }

      setSessionCookie(response, signSession(Date.now() + SESSION_DURATION_SECONDS * 1000, sessionSecret));
      return response.status(200).json({ authenticated: true });
    }

    if (action === 'logout') {
      clearSessionCookie(response);
      return response.status(200).json({ loggedOut: true });
    }

    if (!hasValidSession(request, sessionSecret)) {
      return response.status(401).json({ error: 'Anmeldung erforderlich.' });
    }

    if (action === 'read-data' && request.method === 'GET') {
      const path = getDataPath(request.query.name);
      if (!path) return response.status(400).json({ error: 'Unknown data collection.' });
      const file = await readFile(path, configuration);
      return response.status(200).json({ data: JSON.parse(file.content), sha: file.sha });
    }

    if (action === 'write-data' && request.method === 'POST') {
      const path = getDataPath(body.name);
      if (!path || body.data === undefined || typeof body.message !== 'string') {
        return response.status(400).json({ error: 'Invalid data update.' });
      }
      const result = await writeFile(path, JSON.stringify(body.data, null, 2), body.message, body.sha, configuration);
      return response.status(200).json(result);
    }

    if (action === 'read-item' && request.method === 'GET') {
      const path = getItemPath(request.query.collection, request.query.id);
      if (!path) return response.status(400).json({ error: 'Invalid item.' });
      const file = await readFile(path, configuration);
      return response.status(200).json({ data: JSON.parse(file.content), sha: file.sha });
    }

    if (action === 'write-item' && request.method === 'POST') {
      const path = getItemPath(body.collection, body.id);
      if (!path || body.data === undefined || typeof body.message !== 'string') {
        return response.status(400).json({ error: 'Invalid item update.' });
      }
      const result = await writeFile(path, JSON.stringify(body.data, null, 2), body.message, body.sha, configuration);
      return response.status(200).json(result);
    }

    if (action === 'delete-item' && request.method === 'DELETE') {
      const path = getDeletePath(body.filePath);
      if (!path || typeof body.sha !== 'string' || typeof body.message !== 'string') {
        return response.status(400).json({ error: 'Invalid item deletion.' });
      }
      const result = await githubRequest(`contents/${path}`, configuration, {
        method: 'DELETE',
        body: JSON.stringify({ message: `admin: ${body.message}`.slice(0, 200), sha: body.sha, branch: configuration.branch }),
      });
      return response.status(200).json(result);
    }

    if (action === 'upload-project-image' && request.method === 'POST') {
      const extension = IMAGE_EXTENSIONS[typeof body.contentType === 'string' ? body.contentType : ''];
      if (!extension || typeof body.contentBase64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.contentBase64)) {
        return response.status(400).json({ error: 'Unsupported image format.' });
      }

      const image = Buffer.from(body.contentBase64, 'base64');
      if (!image.length || image.length > MAX_IMAGE_SIZE || !isValidImage(body.contentType, image)) {
        return response.status(400).json({ error: 'Das Bild darf maximal 3 MB groß sein.' });
      }

      const imageName = `${slugify(body.projectTitle)}-${Date.now()}.${extension}`;
      const imagePath = `public/images/projects/${imageName}`;
      await writeFile(imagePath, image, `Projektbild hochgeladen: ${imageName}`, undefined, configuration);
      return response.status(201).json({ imagePath: `/images/projects/${imageName}` });
    }

    return response.status(400).json({ error: 'Unknown admin action.' });
  } catch (error) {
    console.error('Admin API error:', error instanceof Error ? error.message : error);
    return response.status(500).json({ error: 'Serverfehler bei der Admin-Aktion.' });
  }
}
