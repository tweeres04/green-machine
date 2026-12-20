import Mailgun from 'mailgun.js'
import { and, eq, inArray } from 'drizzle-orm'
import invariant from 'tiny-invariant'

import { getDb } from '~/lib/getDb'
import { emailHtml, escapeHtml } from '~/lib/email-html.server'
import { getFreeGameIds } from '~/lib/getGamesWithStatsCount'
import { mixpanelServer } from '~/lib/mixpanel.server'
import {
	FREE_GAMES_LIMIT,
	hasPaidSubscription,
} from '~/lib/teamHasActiveSubscription'
import {
	freeGameUses,
	games,
	lifecycleEmails,
	players,
	statEntries,
	TeamSubscription,
} from '~/schema'

type Kind = 'paywall' | 'renewal' | 'payment_failed' | 'winback'

type Email = { subject: string; text: string; html: string }

const DAY_MS = 24 * 60 * 60 * 1000

// Paywall follow-up goes out this long after the team used its last free game
const PAYWALL_FOLLOW_UP_DAYS = 2
// Renewal reminder goes out when the period ends within this many days
const RENEWAL_NOTICE_DAYS = 14
// Win-back goes to teams whose subscription ended between these many days ago
const WINBACK_MIN_DAYS = 7
const WINBACK_MAX_DAYS = 60

type TeamForEmail = {
	id: number
	name: string
	slug: string
	subscriptions: TeamSubscription[]
	teamsUsers: { user: { email: string; name: string } | null }[]
}

/**
 * Decides which lifecycle email, if any, each team is due today. Pure so it
 * can be checked without a database or a clock
 */
export function dueEmail(
	team: TeamForEmail,
	{
		now,
		freeGamesUsed,
		lastFreeGameUsedAt,
	}: {
		now: Date
		freeGamesUsed: number
		lastFreeGameUsedAt: Date | null
	}
): { kind: Kind; key: string; subscription?: TeamSubscription } | null {
	const nowSeconds = now.getTime() / 1000
	const subs = team.subscriptions

	const pastDue = subs.find((s) => s.subscriptionStatus === 'past_due')
	// Also after the grace period, when the team is locked and needs the
	// update-card link most
	if (pastDue) {
		return {
			kind: 'payment_failed',
			key: String(pastDue.periodEnd),
			subscription: pastDue,
		}
	}

	const renewing = subs.find(
		(s) =>
			s.subscriptionStatus === 'active' &&
			!s.cancelAtPeriodEnd &&
			s.periodEnd > nowSeconds &&
			s.periodEnd - nowSeconds <= RENEWAL_NOTICE_DAYS * 86400
	)
	if (renewing) {
		return {
			kind: 'renewal',
			key: String(renewing.periodEnd),
			subscription: renewing,
		}
	}

	if (hasPaidSubscription(subs, now)) {
		return null
	}

	if (subs.length > 0) {
		const latest = [...subs].sort((a, b) => b.periodEnd - a.periodEnd)[0]
		const endedDaysAgo = (nowSeconds - latest.periodEnd) / 86400
		if (
			latest.subscriptionStatus === 'canceled' &&
			endedDaysAgo >= WINBACK_MIN_DAYS &&
			endedDaysAgo <= WINBACK_MAX_DAYS
		) {
			return {
				kind: 'winback',
				key: latest.stripeSubscriptionId,
				subscription: latest,
			}
		}
		// Teams that paid before get the win-back, never the trial follow-up
		return null
	}

	if (
		freeGamesUsed >= FREE_GAMES_LIMIT &&
		lastFreeGameUsedAt &&
		now.getTime() - lastFreeGameUsedAt.getTime() >=
			PAYWALL_FOLLOW_UP_DAYS * DAY_MS
	) {
		return { kind: 'paywall', key: 'trial-ended' }
	}

	return null
}

// When the team used up its free games: the third recorded use, or for teams
// whose games had stats before uses were recorded, the third game's date
async function lastFreeGameUsedAt(teamId: number, freeGameIds: Set<number>) {
	const db = getDb()
	const recorded = await db
		.select({ createdAt: freeGameUses.createdAt })
		.from(freeGameUses)
		.where(eq(freeGameUses.teamId, teamId))
		.orderBy(freeGameUses.createdAt)
	if (recorded.length >= FREE_GAMES_LIMIT) {
		return new Date(recorded[FREE_GAMES_LIMIT - 1].createdAt)
	}
	if (freeGameIds.size < FREE_GAMES_LIMIT) {
		return null
	}
	const freeGames = await db
		.select({ timestamp: games.timestamp })
		.from(games)
		.where(inArray(games.id, [...freeGameIds]))
	const times = freeGames
		.map((g) => (g.timestamp ? new Date(g.timestamp).getTime() : NaN))
		.filter((t) => !Number.isNaN(t))
		.sort((a, b) => a - b)
	const third = times[FREE_GAMES_LIMIT - 1]
	return third === undefined ? null : new Date(third)
}

async function topScorer(teamId: number) {
	const db = getDb()
	const goals = await db
		.select({ name: players.name })
		.from(statEntries)
		.innerJoin(players, eq(players.id, statEntries.playerId))
		.where(and(eq(players.teamId, teamId), eq(statEntries.type, 'goal')))
	const counts = new Map<string, number>()
	for (const { name } of goals) {
		counts.set(name, (counts.get(name) ?? 0) + 1)
	}
	const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1])
	return { totalGoals: goals.length, best }
}

function formatDate(seconds: number) {
	return new Date(seconds * 1000).toLocaleDateString('en-US', {
		month: 'long',
		day: 'numeric',
	})
}

export async function composeEmail(
	team: TeamForEmail,
	due: NonNullable<ReturnType<typeof dueEmail>>,
	baseUrl: string
): Promise<Email> {
	const teamUrl = `${baseUrl}/${team.slug}`
	const name = team.name
	const subscribeUrl = `${baseUrl}/teams/${team.id}/subscribe`
	const billingUrl = `${baseUrl}/manage-billing`

	const write = (
		subject: string,
		paragraphs: string[],
		link: [string, string]
	) => ({
		subject,
		text: `${paragraphs.join('\n\n')}\n\n${link[0]}: ${link[1]}\n\nTyler`,
		html: emailHtml(
			`${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}
<p><a href="${link[1]}">${escapeHtml(link[0])}</a></p>
<p>Tyler</p>`
		),
	})

	if (due.kind === 'paywall') {
		return write(
			`Keep ${name}'s leaderboard going`,
			[
				`${name} has used its 3 free games on TeamStats.`,
				`Stats you've tracked stay up for everyone to see. To keep adding games for the rest of the season, it's $19 a year for the whole team.`,
			],
			['Subscribe for $19 a year', subscribeUrl]
		)
	}

	if (due.kind === 'renewal') {
		invariant(due.subscription, 'Renewal needs a subscription')
		const { totalGoals, best } = await topScorer(team.id)
		const recap =
			totalGoals > 0 && best
				? `${name} has logged ${totalGoals} goals so far, and ${best[0]} leads the golden boot race with ${best[1]}.`
				: `Thanks for tracking ${name}'s season with TeamStats.`
		return write(
			`${name}'s TeamStats renews on ${formatDate(due.subscription.periodEnd)}`,
			[
				recap,
				`Your subscription renews on ${formatDate(
					due.subscription.periodEnd
				)} for another year. Nothing to do if you're keeping it. To change or cancel, use Manage billing.`,
			],
			['See the leaderboard', teamUrl]
		)
	}

	if (due.kind === 'payment_failed') {
		return write(
			`Payment for ${name} didn't go through`,
			[
				`The card on file for ${name}'s TeamStats subscription was declined.`,
				`Update it in a minute and the leaderboard keeps going without a gap.`,
			],
			['Update payment', billingUrl]
		)
	}

	return write(
		`${name}'s leaderboard is still here`,
		[
			`${name}'s stats are still on TeamStats, golden boot race and all.`,
			`If the team is playing again this season, pick up where you left off for $19 a year.`,
		],
		['Start tracking again', subscribeUrl]
	)
}

async function sendEmail(to: string[], email: Email) {
	// Tests run the whole job but never mail anyone
	if (process.env.NODE_ENV === 'test') {
		return
	}
	invariant(process.env.MAILGUN_API_KEY, 'No MAILGUN_API_KEY')
	invariant(process.env.MAILGUN_DOMAIN, 'No MAILGUN_DOMAIN')

	const mailgun = new Mailgun(FormData)
	const mg = mailgun.client({
		username: 'api',
		key: process.env.MAILGUN_API_KEY,
	})

	await mg.messages.create(process.env.MAILGUN_DOMAIN, {
		from: 'Tyler at TeamStats <hello@teamstats.tweeres.com>',
		to,
		...(process.env.SUPPORT_EMAIL
			? { 'h:Reply-To': process.env.SUPPORT_EMAIL }
			: {}),
		subject: email.subject,
		text: email.text,
		html: email.html,
	})
}

/**
 * The daily job. Each email is claimed in lifecycle_emails before it goes
 * out, so running the job twice (or two at once) sends nothing twice. A send
 * that fails gives its claim back so tomorrow's run tries again
 */
export async function runLifecycleEmails(now: Date = new Date()) {
	invariant(process.env.BASE_URL, 'No BASE_URL')
	const baseUrl = process.env.BASE_URL
	const db = getDb()

	const teams = await db.query.teams.findMany({
		with: {
			subscriptions: true,
			teamsUsers: { with: { user: { columns: { email: true, name: true } } } },
		},
	})

	const sent: { teamId: number; kind: Kind }[] = []

	for (const team of teams) {
		const recipients = team.teamsUsers
			.map((tu) => tu.user?.email)
			.filter((email): email is string => Boolean(email))
		if (recipients.length === 0) {
			continue
		}

		const freeGameIds = await getFreeGameIds(team.id)
		const due = dueEmail(team, {
			now,
			freeGamesUsed: freeGameIds.size,
			lastFreeGameUsedAt: await lastFreeGameUsedAt(team.id, freeGameIds),
		})
		if (!due) {
			continue
		}

		const claimed = await db
			.insert(lifecycleEmails)
			.values({
				teamId: team.id,
				kind: due.kind,
				key: due.key,
				sentAt: now.toISOString(),
			})
			.onConflictDoNothing()
			.returning({ id: lifecycleEmails.id })
		if (claimed.length === 0) {
			continue
		}

		try {
			await sendEmail(recipients, await composeEmail(team, due, baseUrl))
		} catch (error) {
			await db
				.delete(lifecycleEmails)
				.where(eq(lifecycleEmails.id, claimed[0].id))
			console.error(
				`Lifecycle email ${due.kind} failed for team ${team.id}`,
				error
			)
			continue
		}

		mixpanelServer.track('lifecycle email sent', {
			distinct_id: `team-${team.id}`,
			'team id': team.id,
			kind: due.kind,
		})
		sent.push({ teamId: team.id, kind: due.kind })
	}

	return { sent }
}
