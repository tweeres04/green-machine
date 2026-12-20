import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

const DEFAULT_MAX_REDIRECTS = 5

function isPrivateIpv4(ip: string): boolean {
	const parts = ip.split('.').map(Number)
	if (parts.length !== 4 || parts.some(Number.isNaN)) return true
	const [a, b] = parts
	if (a === 10 || a === 127 || a === 0) return true
	if (a === 169 && b === 254) return true
	if (a === 172 && b >= 16 && b <= 31) return true
	if (a === 192 && b === 168) return true
	if (a === 100 && b >= 64 && b <= 127) return true
	// Multicast and reserved
	if (a >= 224) return true
	return false
}

export function isPrivateIp(ip: string): boolean {
	const lower = ip.toLowerCase()
	if (lower.startsWith('::ffff:')) return isPrivateIpv4(lower.slice(7))
	if (isIP(lower) === 6) {
		return (
			lower === '::' ||
			lower === '::1' ||
			/^f[cd]/.test(lower) ||
			/^fe[89ab]/.test(lower)
		)
	}
	return isPrivateIpv4(lower)
}

async function defaultLookup(hostname: string): Promise<string[]> {
	const addresses = await dnsLookup(hostname, { all: true })
	return addresses.map((a) => a.address)
}

export class UnsafeUrlError extends Error {}

async function assertPublicUrl(
	url: URL,
	lookup: (hostname: string) => Promise<string[]>
) {
	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		throw new UnsafeUrlError('Only http and https URLs are allowed')
	}
	// URL keeps IPv6 literals in brackets
	const hostname = url.hostname.replace(/^\[|\]$/g, '')
	const addresses = isIP(hostname) ? [hostname] : await lookup(hostname)
	if (addresses.length === 0 || addresses.some(isPrivateIp)) {
		throw new UnsafeUrlError('URL not allowed')
	}
}

/**
 * fetch for URLs a user typed in. Refuses anything that resolves to a private,
 * loopback or link-local address, and follows redirects itself so every hop
 * gets the same check: a public page that redirects to 169.254.169.254 or
 * localhost is refused instead of followed.
 *
 * DNS is checked separately from the connection, so a host that changes its
 * answer between the two (DNS rebinding) isn't covered. That needs pinning the
 * resolved address into the connection, which plain fetch can't do
 */
export async function safeFetch(
	rawUrl: string,
	init: RequestInit = {},
	deps: {
		lookup?: (hostname: string) => Promise<string[]>
		fetchImpl?: typeof fetch
		maxRedirects?: number
	} = {}
): Promise<Response> {
	const lookup = deps.lookup ?? defaultLookup
	const fetchImpl = deps.fetchImpl ?? fetch
	const maxRedirects = deps.maxRedirects ?? DEFAULT_MAX_REDIRECTS

	let url: URL
	try {
		url = new URL(rawUrl)
	} catch {
		throw new UnsafeUrlError('Invalid URL')
	}

	for (let hop = 0; hop <= maxRedirects; hop++) {
		await assertPublicUrl(url, lookup)

		const response = await fetchImpl(url.toString(), {
			...init,
			redirect: 'manual',
		})

		const location = response.headers.get('location')
		if (response.status >= 300 && response.status < 400 && location) {
			// Drop the redirect body; only the final response is read
			await response.body?.cancel().catch(() => {})
			url = new URL(location, url)
			continue
		}

		return response
	}

	throw new UnsafeUrlError('Too many redirects')
}
