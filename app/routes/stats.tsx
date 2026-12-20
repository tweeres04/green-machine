import type { ActionFunctionArgs } from '@remix-run/node'
import { json } from '@remix-run/node'
import {
	statEntries,
	players,
	statEntrySchema,
	games,
	freeGameUses,
} from '../schema'
import { eq, inArray, and } from 'drizzle-orm'

import { getDb } from '~/lib/getDb'
import { authenticator, hasAccessToTeam } from '~/lib/auth.server'
import { z, ZodError } from 'zod'
import {
	withinCorrectionWindow,
	hasPaidSubscription,
	FREE_GAMES_LIMIT,
} from '~/lib/teamHasActiveSubscription'
import { oncePerGameStatTypes, statLabel } from '~/lib/stat-types'
import { getFreeGameIds } from '~/lib/getGamesWithStatsCount'
import { mixpanelServer } from '~/lib/mixpanel.server'

export async function action({ request }: ActionFunctionArgs) {
	if (request.method.toLowerCase() !== 'post') {
		throw new Response(null, { status: 404 })
	}

	const [user, data] = await Promise.all([
		authenticator.isAuthenticated(request),
		request.json(),
	])

	if (!user) {
		throw new Response(null, { status: 401 })
	}

	let newEntries: z.infer<typeof statEntrySchema>[]
	let removedStatIds: number[]
	try {
		const payload = z
			.object({
				stats: z.array(statEntrySchema),
				removedStatIds: z.array(z.number().int()),
			})
			.parse(data)
		newEntries = payload.stats
		// Deduped so the access check below can compare counts
		removedStatIds = [...new Set(payload.removedStatIds)]
	} catch (err) {
		if (err instanceof ZodError) {
			throw new Response(err.message, {
				status: 400,
				headers: { 'Content-Type': 'application/json' },
			})
		}
		throw err
	}

	if (newEntries.length === 0 && removedStatIds.length === 0) {
		throw new Response('Nothing to save', { status: 400 })
	}

	const db = getDb()
	const newPlayerIds = newEntries.map((e) => e.playerId)

	// Resolve which teams are involved without assuming membership, then
	// authorize each one through hasAccessToTeam. Joining teams_users here
	// instead would be a second, quietly different definition of access, and
	// support elevation would never reach it.
	//
	// A save can be nothing but removals, so each side is only queried when it
	// has something in it. inArray rejects an empty list
	const [newPlayerTeams, removableStats] = await Promise.all([
		newPlayerIds.length > 0
			? db
					.selectDistinct({ playerId: players.id, teamId: players.teamId })
					.from(players)
					.where(inArray(players.id, newPlayerIds))
			: [],
		removedStatIds.length > 0
			? db
					.selectDistinct({ id: statEntries.id, teamId: players.teamId })
					.from(statEntries)
					.innerJoin(players, eq(players.id, statEntries.playerId))
					.where(inArray(statEntries.id, removedStatIds))
			: [],
	])

	const teamIds = [
		...new Set([
			...newPlayerTeams.map(({ teamId }) => teamId),
			...removableStats.map(({ teamId }) => teamId),
		]),
	]

	const allPlayersFound = newPlayerIds.every((id) =>
		newPlayerTeams.map(({ playerId }) => playerId).includes(id)
	)

	const teamAccess = await Promise.all(
		teamIds.map((id) => hasAccessToTeam(user, id))
	)

	// A short removals result means an id doesn't exist. A failed access check
	// means it belongs to someone else
	if (
		!allPlayersFound ||
		removableStats.length !== removedStatIds.length ||
		teamAccess.some((hasAccess) => !hasAccess)
	) {
		throw new Response(null, { status: 403 })
	}

	// A save can only add stats for one team at a time. The dialog is per
	// team; anything else is a crafted request
	const newEntryTeamIds = [...new Set(newPlayerTeams.map((p) => p.teamId))]
	if (newEntryTeamIds.length > 1) {
		throw new Response('Stats for one team at a time', { status: 400 })
	}

	const teamId = newEntryTeamIds[0] ?? teamIds[0]

	// Every game a new stat points at must be this team's
	const targetGameIds = [
		...new Set(
			newEntries.map((e) => e.gameId).filter((id): id is number => id != null)
		),
	]
	const targetGames =
		targetGameIds.length > 0
			? await db
					.select({
						id: games.id,
						teamId: games.teamId,
						timestamp: games.timestamp,
					})
					.from(games)
					.where(inArray(games.id, targetGameIds))
			: []
	if (
		targetGames.length !== targetGameIds.length ||
		targetGames.some((g) => g.teamId !== teamId)
	) {
		throw new Response(null, { status: 403 })
	}

	const [teamSubscriptionRows, freeGameIds] = await Promise.all([
		db.query.teamSubscriptions.findMany({
			where: (ts, { eq }) => eq(ts.teamId, teamId),
		}),
		getFreeGameIds(teamId),
	])
	const isPaid = hasPaidSubscription(teamSubscriptionRows)

	// Games this save would put stats on for the first time while unpaid. A
	// stat with no gameId creates a new game, which takes a slot too
	const createsGame = newEntries.some((e) => !e.gameId)
	const newFreeGameIds = targetGameIds.filter((id) => !freeGameIds.has(id))
	const freeGamesAfterSave =
		freeGameIds.size + newFreeGameIds.length + (createsGame ? 1 : 0)

	// Taking stats away never costs a free game
	let blocked = false
	let pastCorrectionWindow = false
	if (newEntries.length > 0 && !isPaid) {
		// A new game past the last free slot
		if (
			freeGamesAfterSave > FREE_GAMES_LIMIT &&
			(createsGame || newFreeGameIds.length > 0)
		) {
			blocked = true
		}
		// With every free game used, stats can still go on those games, but
		// only shortly after they were played. Otherwise one old game could
		// keep tracking a whole season
		if (!blocked && freeGameIds.size >= FREE_GAMES_LIMIT) {
			pastCorrectionWindow = blocked = targetGames.some(
				(g) => !g.timestamp || !withinCorrectionWindow(g.timestamp)
			)
		}
	}

	if (blocked) {
		mixpanelServer.track('paywall hit', {
			distinct_id: user.id,
			'team id': teamId,
			'free games used': freeGameIds.size,
		})
		return json(
			{
				error: pastCorrectionWindow
					? "Free teams can fix a game's stats for 7 days after it's played. Subscribe to track unlimited games."
					: "You've tracked stats for 3 games, the max for free teams. Subscribe to track unlimited games.",
				paywall: true,
			},
			{
				status: 402,
			}
		)
	}

	// One award stat (MVP, clean sheet) per game. The dialog prevents doubles
	// too, but don't rely on the UI alone
	for (const type of oncePerGameStatTypes) {
		const gameIds = newEntries
			.filter((e) => e.type === type)
			.map((e) => e.gameId)
		// Duplicate null gameIds count too: they all land in the same new game
		if (gameIds.length !== new Set(gameIds).size) {
			return json(
				{ error: `Only one ${statLabel[type]} per game` },
				{ status: 400 }
			)
		}
	}

	// An award stat added to a game that already has one moves it: the old
	// entry is deleted so the award lands on the new player
	const awardGameIds = newEntries
		.filter((e) => (oncePerGameStatTypes as readonly string[]).includes(e.type))
		.map((e) => e.gameId)
		.filter((id): id is number => id != null)

	let replacedAwardIds: number[] = []
	if (awardGameIds.length > 0) {
		const existingAwards = await db
			.select({
				id: statEntries.id,
				gameId: statEntries.gameId,
				type: statEntries.type,
			})
			.from(statEntries)
			.where(
				and(
					inArray(statEntries.gameId, awardGameIds),
					inArray(statEntries.type, [...oncePerGameStatTypes])
				)
			)
		replacedAwardIds = existingAwards
			.filter((existing) =>
				newEntries.some(
					(e) => e.gameId === existing.gameId && e.type === existing.type
				)
			)
			.map((existing) => existing.id)
	}

	const createdGameId = await db.transaction(async (tx) => {
		let newGameId = null
		if (newEntries.some((e) => !e.gameId)) {
			const timestamp = newEntries[0].timestamp
			const [game] = await tx
				.insert(games)
				.values({ teamId, timestamp })
				.returning({ id: games.id })
			newEntries.forEach((entry) => {
				entry.gameId = game.id
			})
			newGameId = game.id
		}
		// Staged removals and replaced awards go out together, in the same
		// transaction as the insert, so a save lands whole or not at all
		const idsToDelete = [...new Set([...replacedAwardIds, ...removedStatIds])]
		if (idsToDelete.length > 0) {
			await tx.delete(statEntries).where(inArray(statEntries.id, idsToDelete))
		}
		if (newEntries.length > 0) {
			await tx.insert(statEntries).values(newEntries)
		}
		// Unpaid teams use up a free slot for each game that gets stats.
		// Recorded so deleting the stats later doesn't hand the slot back
		if (!isPaid && newEntries.length > 0) {
			const usedGameIds = [
				...new Set(newEntries.map((e) => e.gameId as number)),
			].filter((id) => !freeGameIds.has(id))
			if (usedGameIds.length > 0) {
				const createdAt = new Date().toISOString()
				await tx
					.insert(freeGameUses)
					.values(usedGameIds.map((gameId) => ({ teamId, gameId, createdAt })))
					.onConflictDoNothing()
			}
		}
		return newGameId
	})

	// Property names match the old client-side event for continuity
	mixpanelServer.track('add stats', {
		distinct_id: user.id,
		'team id': teamId,
		goals: newEntries.filter((e) => e.type === 'goal').length,
		assists: newEntries.filter((e) => e.type === 'assist').length,
		mvps: newEntries.filter((e) => e.type === 'mvp').length,
		cleanSheets: newEntries.filter((e) => e.type === 'clean_sheet').length,
		removed: removedStatIds.length,
	})

	return createdGameId
}

// This page used to list every stat entry of every team, with player names,
// to anyone. Stats now live on each team's own page
export async function loader() {
	throw new Response('Not found', { status: 404 })
}
