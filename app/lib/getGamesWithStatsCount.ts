import { isNotNull, eq, and } from 'drizzle-orm'
import { getDb } from './getDb'
import { statEntries, players, freeGameUses } from '~/schema'

/**
 * The games that have used one of the team's free slots: every game recorded
 * in free_game_uses plus every game that has stats today. The union covers
 * teams whose games had stats before free_game_uses existed, and means
 * deleting a game's stats never gives its slot back
 */
export async function getFreeGameIds(teamId: number): Promise<Set<number>> {
	const db = getDb()

	const [withStats, recorded] = await Promise.all([
		db
			.selectDistinct({ gameId: statEntries.gameId })
			.from(statEntries)
			.innerJoin(players, eq(statEntries.playerId, players.id))
			.where(and(isNotNull(statEntries.gameId), eq(players.teamId, teamId))),
		db
			.select({ gameId: freeGameUses.gameId })
			.from(freeGameUses)
			.where(eq(freeGameUses.teamId, teamId)),
	])

	return new Set(
		[...withStats, ...recorded]
			.map(({ gameId }) => gameId)
			.filter((id): id is number => id !== null)
	)
}

/**
 * Count of games that have used a free slot for a team
 */
export async function getGamesWithStatsCount(teamId: number): Promise<number> {
	return (await getFreeGameIds(teamId)).size
}
