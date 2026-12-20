import { ActionFunctionArgs, json } from '@remix-run/node'
import { timingSafeEqual } from 'node:crypto'

import { runLifecycleEmails } from '~/lib/lifecycle-emails.server'

// Called once a day by cron on the server, e.g.
// curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://teamstats.tweeres.com/jobs/lifecycle-emails
function authorized(request: Request) {
	const secret = process.env.CRON_SECRET
	if (!secret) {
		return false
	}
	const given = Buffer.from(request.headers.get('authorization') ?? '')
	const expected = Buffer.from(`Bearer ${secret}`)
	return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function action({ request }: ActionFunctionArgs) {
	if (request.method.toLowerCase() !== 'post') {
		throw new Response(null, { status: 405 })
	}

	if (!authorized(request)) {
		throw new Response(null, { status: 401 })
	}

	return json(await runLifecycleEmails())
}

export async function loader() {
	throw new Response(null, { status: 405 })
}
