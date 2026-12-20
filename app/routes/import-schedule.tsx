import { ActionFunction, json } from '@remix-run/node'

import { authenticator } from '~/lib/auth.server'
import { safeFetch, UnsafeUrlError } from '~/lib/safe-fetch.server'

const MAX_PASTE_BYTES = 50_000
const MAX_FETCH_BYTES = 500_000
const FETCH_TIMEOUT_MS = 15_000

async function fetchSchedule(rawUrl: string): Promise<string> {
	let response: Response
	try {
		response = await safeFetch(rawUrl, {
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		})
	} catch (error) {
		if (error instanceof UnsafeUrlError) {
			throw new Response('URL not allowed', { status: 400 })
		}
		throw error
	}
	if (!response.body) return ''

	const chunks: Uint8Array[] = []
	let bytes = 0
	for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
		bytes += chunk.length
		if (bytes > MAX_FETCH_BYTES) break
		chunks.push(chunk)
	}
	return Buffer.concat(chunks).toString('utf-8')
}

export const action: ActionFunction = async ({ request }) => {
	const user = await authenticator.isAuthenticated(request)

	if (!user) {
		throw new Response(null, { status: 401 })
	}

	const formData = await request.formData()
	const scheduleUrl = formData.get('schedule_url') as string | null
	const pastedSchedule = formData.get('schedule_text') as string | null
	const teamName = formData.get('team_name')

	if (!teamName || (!scheduleUrl && !pastedSchedule)) {
		return new Response(null, { status: 400 })
	}

	if (pastedSchedule && pastedSchedule.length > MAX_PASTE_BYTES) {
		return new Response(null, { status: 400 })
	}

	const scheduleContent = scheduleUrl
		? await fetchSchedule(scheduleUrl)
		: (pastedSchedule as string)

	const response = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
		method: 'POST',
		headers: {
			accept: 'application/json',
			'content-type': 'application/json',
			Authorization: `Bearer ${process.env.GOOGLE_AI_API_KEY}`,
		},
		body: JSON.stringify({
			model: 'gemini-2.5-flash-lite',
			messages: [
				{
					role: 'system',
					content: `The input is text or webpage content that may or may not contain a sports schedule. Extract a JSON formatted list of the games in the input for the team called ${teamName}. Include the timestamp in ISO format but without the Z character, opponent, and location. Never invent games that are not in the input. If the input contains no games, respond with an empty JSON array. Only respond with JSON. Do not include any other enclosing text.`,
				},
				{
					role: 'user',
					content: scheduleContent,
				},
			],
		}),
	})

	const data = await response.json()
	const cleanedString = data.choices[0].message.content
		.replace(/^```json\n/, '')
		.replace(/```$/, '')

	let games

	try {
		games = JSON.parse(cleanedString)
	} catch (e) {
		games = []
	}

	return json({ games })
}

export default function ImportSchedule() {
	return null
}
