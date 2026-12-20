import type { TeamSubscription } from '~/schema'

type Team = { subscriptions: TeamSubscription[] }

export const FREE_GAMES_LIMIT = 3

// A failed renewal leaves the subscription past_due while Stripe retries the
// card. Keep the team unlocked for this long after the period ends so a
// temporary card problem doesn't lock anyone out mid-season, but stop there so
// a card that never gets fixed doesn't mean a free team forever
export const PAST_DUE_GRACE_DAYS = 7

// Stats for a used free game can still be corrected for this long after the
// game once the free games are gone. Past this, adding stats to an old game
// would just be tracking new games under an old date
export const CORRECTION_WINDOW_DAYS = 7

const DAY_SECONDS = 24 * 60 * 60

export function teamHasActiveSubscription(team: Team) {
	return hasPaidSubscription(team.subscriptions)
}

/**
 * Whether a single subscription row currently unlocks its team.
 * active and trialing are paid. past_due is paid until the grace period after
 * periodEnd runs out. Everything else (incomplete, incomplete_expired, paused,
 * canceled, unpaid) is not
 */
export function activeSubscription(
	teamSubscription: TeamSubscription | null | undefined,
	now: Date = new Date()
) {
	if (!teamSubscription) {
		return false
	}

	const { subscriptionStatus, periodEnd } = teamSubscription

	if (subscriptionStatus === 'active' || subscriptionStatus === 'trialing') {
		return true
	}

	if (subscriptionStatus === 'past_due') {
		const graceEnd = periodEnd + PAST_DUE_GRACE_DAYS * DAY_SECONDS
		return now.getTime() / 1000 < graceEnd
	}

	return false
}

/**
 * A team can collect several subscription rows (cancel, then subscribe again).
 * The team is paid if any of them is
 */
export function hasPaidSubscription(
	subscriptions: TeamSubscription[] | null | undefined,
	now: Date = new Date()
) {
	return (subscriptions ?? []).some((s) => activeSubscription(s, now))
}

/**
 * The row that best describes the team's billing state: a paid row if there
 * is one, otherwise the one with the latest period end
 */
export function currentSubscription(
	subscriptions: TeamSubscription[] | null | undefined,
	now: Date = new Date()
): TeamSubscription | null {
	const list = subscriptions ?? []
	const paid = list.find((s) => activeSubscription(s, now))
	if (paid) {
		return paid
	}
	return (
		[...list].sort((a, b) => b.periodEnd - a.periodEnd || b.id - a.id)[0] ??
		null
	)
}

export function withinCorrectionWindow(
	gameTimestamp: string,
	now: Date = new Date()
) {
	const played = new Date(gameTimestamp).getTime()
	if (Number.isNaN(played)) {
		return false
	}
	return now.getTime() - played <= CORRECTION_WINDOW_DAYS * DAY_SECONDS * 1000
}
