/**
 * Netlify Function: returns ICE servers to the client.
 *
 * Preferred mode uses METERED_API_KEY to mint short-lived TURN credentials so
 * the long-lived secret never reaches the browser bundle. If that is not
 * configured it falls back to static TURN_* environment variables.
 *
 * Deploy notes:
 * - Set METERED_API_KEY and METERED_DOMAIN in the Netlify UI.
 * - Or set TURN_B_URLS, TURN_B_USERNAME, TURN_B_CREDENTIAL.
 * - These variables are server-side only; never prefix them with VITE_.
 */

interface IceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

function staticServers(): IceServer[] {
  const urls = splitList(process.env.TURN_B_URLS)
  if (urls.length === 0) return []
  const username = process.env.TURN_B_USERNAME?.trim()
  const credential = process.env.TURN_B_CREDENTIAL?.trim()
  if (username && credential) {
    return [{ urls, username, credential }]
  }
  return [{ urls }]
}

async function meteredServers(): Promise<IceServer[] | null> {
  const key = process.env.METERED_API_KEY?.trim()
  const domain = process.env.METERED_DOMAIN?.trim()
  if (!key || !domain) return null

  try {
    const response = await fetch(
      `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`,
      { headers: { accept: 'application/json' } },
    )
    if (!response.ok) return null
    const parsed: unknown = await response.json()
    if (!Array.isArray(parsed)) return null
    const servers: IceServer[] = []
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue
      const record = item as Record<string, unknown>
      const urls = record.urls
      if (
        typeof urls === 'string' ||
        (Array.isArray(urls) && urls.every((url) => typeof url === 'string'))
      ) {
        servers.push({
          urls: urls as string | string[],
          username:
            typeof record.username === 'string' ? record.username : undefined,
          credential:
            typeof record.credential === 'string' ? record.credential : undefined,
        })
      }
    }
    return servers.length > 0 ? servers : null
  } catch {
    return null
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': 'same-origin',
    },
  })
}

export default async (request: Request): Promise<Response> => {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed' }, 405)
  }

  const minted = await meteredServers()
  const iceServers = minted ?? staticServers()
  if (iceServers.length === 0) {
    return json(
      {
        error:
          'No TURN credentials are configured. Set METERED_API_KEY or TURN_B_* environment variables.',
        iceServers: [],
      },
      503,
    )
  }
  return json({ iceServers })
}
