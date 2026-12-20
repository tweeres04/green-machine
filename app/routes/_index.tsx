import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/node'
import { faqs } from '~/lib/faqs'
import { defer } from '@remix-run/node'
import { Await, Link, useLoaderData } from '@remix-run/react'
import { Button } from '~/components/ui/button'
import { Suspense } from 'react'
import { authenticator } from '~/lib/auth.server'
import { getDb } from '~/lib/getDb'
import Nav from '~/components/ui/nav'
import { sql } from 'drizzle-orm'
import { Badge } from '~/components/ui/badge'
import { cn } from '~/lib/utils'
import { useMixpanelIdentify } from '~/lib/useMixpanelIdentify'
import HomeLandingPage from '~/components/home-landing-page'
import { GameCard } from '~/routes/$teamSlug.games'
import {
	FREE_GAMES_LIMIT,
	teamHasActiveSubscription,
} from '~/lib/teamHasActiveSubscription'
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from '~/components/ui/collapsible'
import { ChevronsUpDown } from 'lucide-react'
import { getGameForecast } from '~/lib/weather-service'

export const meta: MetaFunction = () => {
	const appName = 'TeamStats'
	const url = 'https://teamstats.tweeres.com'
	const title = `Soccer stats tracker with leaderboards for chill teams - ${appName}`
	const description = `The simple soccer stats tracker for chill teams. Leaderboards for goals, assists, clean sheets, and MVPs, made for your group chat. Free for 3 games, then $19/year.`
	const author = 'Tyler Weeres'

	return [
		{
			title,
		},
		{
			name: 'description',
			content: description,
		},
		{
			tagName: 'link',
			rel: 'canonical',
			href: url,
		},

		// Open Graph tags
		{
			property: 'og:title',
			content: title,
		},
		{
			property: 'og:description',
			content: description,
		},
		{
			property: 'og:type',
			content: 'website',
		},
		{
			property: 'og:url',
			content: url,
		},
		{
			property: 'og:image',
			content: `${url}/opengraph.png`,
		},

		// Structured Data - SoftwareApplication
		{
			'script:ld+json': {
				'@context': 'https://schema.org',
				'@type': 'SoftwareApplication',
				name: appName,
				description: description,
				url,
				applicationCategory: 'SportsApplication',
				operatingSystem: 'Any',
				screenshot: `${url}/opengraph.png`,
				offers: {
					'@type': 'Offer',
					price: '19',
					priceCurrency: 'USD',
				},
				author: {
					'@type': 'Person',
					name: author,
					url: 'https://tweeres.ca/about',
				},
			},
		},

		// Structured Data - FAQPage
		{
			'script:ld+json': {
				'@context': 'https://schema.org',
				'@type': 'FAQPage',
				mainEntity: faqs.map((faq) => ({
					'@type': 'Question' as const,
					name: faq.question,
					acceptedAnswer: {
						'@type': 'Answer' as const,
						text: faq.answer,
					},
				})),
			},
		},
	]
}

export async function loader({ request }: LoaderFunctionArgs) {
	const user = await authenticator.isAuthenticated(request)

	const db = getDb()

	if (!user) {
		return { user: null, teams: [], stats: null, nextGame: null, weatherData: null }
	}

	const sql_ = sql`
		select distinct
			teams.id,
			teams.name,
			teams.slug,
			team_subscriptions.subscription_status subscriptionStatus,
			(
				select count(distinct stat_entries.game_id)
				from stat_entries
					inner join players on stat_entries.player_id = players.id
				where players.team_id = teams.id
					and stat_entries.game_id is not null
			) gamesWithStatsCount
		from teams
			left join users_teams on teams.id = users_teams.team_id
			left join players players_for_users on teams.id = players_for_users.team_id
			left join user_invites on user_invites.player_id = players_for_users.id
			left join team_subscriptions on teams.id = team_subscriptions.team_id
		where
			users_teams.user_id = ${user.id} or user_invites.user_id = ${user.id}
		order by teams.name
	`

	const teams_ = (await db.all(sql_)) as {
		id: number
		name: string
		slug: string
		subscriptionStatus: string | null
		gamesWithStatsCount: number
	}[]

	const teamIds = teams_.map((t) => t.id)

	const statsPromise = db
		.all(
			sql`
		select
			teams.id,
			teams.name,
			(
				select count(*)
				from stat_entries
					inner join players on stat_entries.player_id = players.id
				where team_id = teams.id
			) statCount,
			(
				select count(*)
				from players
				where team_id = teams.id
			) playerCount
		from teams
			inner join players on teams.id = players.team_id
		where
			teams.id in ${teamIds}
	`
		)
		.execute()

	const nextGamePromise = db.query.games
		.findFirst({
			where: (games, { and, gte, inArray, sql }) =>
				and(
					inArray(games.teamId, teamIds),
					gte(sql`datetime(${games.timestamp})`, sql`datetime('now')`)
				),
			orderBy: (games, { asc }) => asc(games.timestamp),
			with: {
				team: {
					with: {
						players: {
							with: {
								userInvites: true,
								rsvps: true,
							},
						},
						subscriptions: true,
					},
				},
				rsvps: true,
				statEntries: {
					with: {
						player: true,
					},
				},
			},
		})
		.execute()
		.then((nextGame) => nextGame ?? null)

	// Create weather data promise if forecast is enabled
	const weatherDataPromise = nextGamePromise.then((nextGame) => {
		return nextGame &&
			nextGame.team.nextGameForecast &&
			nextGame.team.location &&
			nextGame.timestamp
			? getGameForecast(nextGame.id)
			: Promise.resolve(null)
	})

	return defer({
		user,
		teams: teams_,
		stats: statsPromise,
		nextGame: nextGamePromise,
		weatherData: weatherDataPromise,
	})
}

export default function Index() {
	const loaderData = useLoaderData<typeof loader>()

	useMixpanelIdentify(loaderData.user)

	if (!loaderData.user) {
		return <HomeLandingPage />
	}

	const { user, teams, stats, nextGame, weatherData } = loaderData

	return (
		<div className="max-w-[700px] mx-auto space-y-8 p-2">
			<Nav title="TeamStats" />
			<Suspense>
				<Await resolve={nextGame}>
					{(nextGame) => {
						if (!nextGame) {
							return null
						}
						const teamHasActiveSubscription_ = teamHasActiveSubscription(
							nextGame.team
						)
						const player = nextGame.team.players.find((p) =>
							p.userInvites.some((ui) => ui.userId === user.id)
						)
						return (
							<Collapsible className="space-y-3" defaultOpen>
								<CollapsibleTrigger asChild>
									<div className="flex w-full place-items-center cursor-pointer">
										<h2 className="text-2xl flex-grow text-left">Next game</h2>
										<Button size="icon" variant="ghost">
											<ChevronsUpDown />
										</Button>
									</div>
								</CollapsibleTrigger>
								<CollapsibleContent>
									<GameCard
										game={nextGame}
										team={nextGame.team}
										userHasAccessToTeam={false}
										player={player}
										nextGame
										linkToTeamPage
										weatherData={weatherData}
									/>
								</CollapsibleContent>
							</Collapsible>
						)
					}}
				</Await>
			</Suspense>
			{teams.length > 0 ? (
				<div className="space-y-3">
					<h2 className="text-2xl">My teams</h2>
					<ul className="space-y-3">
						{teams.map((t) => {
							// Need to move this into the helper function at some point
							const noSubscription =
								!t.subscriptionStatus ||
								t.subscriptionStatus === 'canceled' ||
								t.subscriptionStatus === 'unpaid'
							// Free games left is a normal state, not an alarm; red is
							// reserved for the limit being reached
							const onFreeGames =
								noSubscription && t.gamesWithStatsCount < FREE_GAMES_LIMIT
							return (
								<li key={t.id}>
									<Button
										asChild
										variant="link"
										className={cn('pl-0 gap-1', {
											'text-red-900': noSubscription && !onFreeGames,
										})}
									>
										<a href={`/${t.slug}`} className="text-xl">
											{t.name}{' '}
											{noSubscription ? (
												<Badge variant="secondary">
													{onFreeGames
														? `${t.gamesWithStatsCount} of ${FREE_GAMES_LIMIT} free games`
														: 'No subscription'}
												</Badge>
											) : null}
										</a>
									</Button>
									<Suspense>
										<Await resolve={stats}>
											{(stats) => {
												const statsForTeam = stats.find((s) => s.id === t.id)
												return (
													<p>
														{statsForTeam?.playerCount ?? '0'} player
														{statsForTeam?.playerCount !== 1 && 's'},{' '}
														{statsForTeam?.statCount ?? '0'} stat
														{statsForTeam?.statCount !== 1 && 's'} recorded
													</p>
												)
											}}
										</Await>
									</Suspense>
								</li>
							)
						})}
					</ul>
				</div>
			) : (
				<p>No teams yet. Create one to get started.</p>
			)}

			<Button asChild>
				<Link to="/teams/new">Create team</Link>
			</Button>
		</div>
	)
}
