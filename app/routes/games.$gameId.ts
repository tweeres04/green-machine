import { ActionFunctionArgs, json } from '@remix-run/node'
import { eq } from 'drizzle-orm'
import invariant from 'tiny-invariant'
import { authenticator, hasAccessToTeam } from '~/lib/auth.server'
import { getDb } from '~/lib/getDb'
import { Game, games } from '~/schema'
import { getFreeGameIds } from '~/lib/getGamesWithStatsCount'
import {
	FREE_GAMES_LIMIT,
	hasPaidSubscription,
	withinCorrectionWindow,
} from '~/lib/teamHasActiveSubscription'

async function handlePut(game: Game, formData: FormData) {
	const db = getDb()
	const gameId = game.id

	const timestamp = formData.get('timestamp')
	const opponent = formData.get('opponent')
	const location = formData.get('location')

	if (
		(timestamp !== null && typeof timestamp !== 'string') ||
		(opponent !== null && typeof opponent !== 'string') ||
		(location !== null && typeof location !== 'string')
	) {
		throw new Response('Invalid form data', { status: 400 })
	}

	// Moving a used free game to a new date would let an unpaid team keep
	// tracking new games on it. Honest date fixes shortly after the game
	// still go through
	// The form re-formats the date in the viewer's timezone, so compare
	// instants, not strings
	const timestampMoved =
		timestamp !== null &&
		(game.timestamp === null ||
			new Date(timestamp).getTime() !== new Date(game.timestamp).getTime())
	if (timestampMoved) {
		const [subscriptions, freeGameIds] = await Promise.all([
			db.query.teamSubscriptions.findMany({
				where: (ts, { eq }) => eq(ts.teamId, game.teamId),
			}),
			getFreeGameIds(game.teamId),
		])
		const isCorrection =
			game.timestamp !== null &&
			withinCorrectionWindow(game.timestamp) &&
			withinCorrectionWindow(timestamp)
		if (
			!hasPaidSubscription(subscriptions) &&
			freeGameIds.size >= FREE_GAMES_LIMIT &&
			freeGameIds.has(game.id) &&
			!isCorrection
		) {
			return json(
				{
					error:
						"This game's stats used one of your 3 free games, so its date can't move. Subscribe to track unlimited games.",
					paywall: true,
				},
				{ status: 402 }
			)
		}
	}

	// Blank fields become null so the UI shows its TBD fallbacks instead of
	// empty strings
	return db
		.update(games)
		.set({
			timestamp,
			opponent: opponent || null,
			location: location || null,
		})
		.where(eq(games.id, gameId))
}

async function handlePatch(gameId: string, formData: FormData) {
	const db = getDb()

	const cancelledAt = formData.get('cancelledAt')

	return db
		.update(games)
		.set({
			cancelledAt: cancelledAt === 'null' ? null : cancelledAt,
		})
		.where(eq(games.id, Number(gameId)))
}

export async function action({ params, request }: ActionFunctionArgs) {
	const { gameId } = params

	invariant(gameId, 'No gameId')

	const user = await authenticator.isAuthenticated(request)

	if (!user) {
		throw new Response(null, { status: 401 })
	}

	const db = getDb()

	const game = await db.query.games.findFirst({
		where: (games, { eq }) => eq(games.id, Number(gameId)),
	})

	if (!game) {
		throw new Response(null, { status: 404 })
	}

	const userHasAccessToTeam = await hasAccessToTeam(user, game.teamId)

	if (!userHasAccessToTeam) {
		throw new Response(null, { status: 403 })
	}

	if (request.method.toLowerCase() === 'put') {
		const formData = await request.formData()
		return handlePut(game, formData)
	} else if (request.method.toLowerCase() === 'patch') {
		const formData = await request.formData()
		return handlePatch(gameId, formData)
	}
	throw new Response(null, { status: 404 })
}
