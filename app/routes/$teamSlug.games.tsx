import {
	LoaderFunctionArgs,
	MetaArgs,
	MetaFunction,
	defer,
} from '@remix-run/node'
import {
	useFetcher,
	useLoaderData,
	useLocation,
	useNavigate,
	Await,
} from '@remix-run/react'
import {
	addHours,
	endOfDay,
	format,
	formatDistanceToNowStrict,
	formatISO,
	parseISO,
} from 'date-fns'
import invariant from 'tiny-invariant'
import { Button } from '~/components/ui/button'
import { Skeleton } from '~/components/ui/skeleton'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'
import Nav from '~/components/ui/nav'
import { DemoCtaBar } from '~/components/ui/demo-cta-bar'
import { Badge } from '~/components/ui/badge'
import { getDb } from '~/lib/getDb'
import { z } from 'zod'
import {
	LoaderCircle,
	Share,
	MapPin,
	Users,
	Calendar,
	Plus,
	Import,
	ChevronsUpDown,
	Cloud,
	Thermometer,
	Wind,
	Mail,
	MailCheck,
	MailX,
	Pencil,
	Ban,
	Undo2,
	Trash2,
} from 'lucide-react'

import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
	DialogClose,
	DialogDescription,
} from '~/components/ui/dialog'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
} from '~/components/ui/dropdown-menu'

import More from '~/components/ui/icons/more'
import {
	ReactNode,
	useContext,
	useEffect,
	useMemo,
	useState,
	Suspense,
} from 'react'
import { authenticator, hasAccessToTeam } from '~/lib/auth.server'
import { createInsertSchema } from 'drizzle-zod'
import { games, Team, teams } from '~/schema'
import { useToast } from '~/components/ui/use-toast'
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from '~/components/ui/card'
import { Separator } from '~/components/ui/separator'

import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from '~/components/ui/collapsible'
import { TeamColorContext } from '~/lib/teamColorContext'
import mixpanel from 'mixpanel-browser'
import { Checkbox } from '~/components/ui/checkbox'
import { StatsDialog } from '~/components/ui/stats-dialog'
import { BackToLeaderboardAlert } from '~/components/ui/back-to-leaderboard-alert'
import { getGamesWithStatsCount } from '~/lib/getGamesWithStatsCount'
import { RsvpForm } from '~/components/ui/rsvp-form'
import { GoogleIcon } from '~/components/ui/google-icon'
import { AppleIcon } from '~/components/ui/apple-icon'
import {
	getGameForecast,
	GameForecastResult,
	WeatherData,
} from '~/lib/weather-service'
import { ogImageVersion } from '~/lib/og-image-version.server'
import { slugEquals } from '~/lib/team-slug.server'

export const meta: MetaFunction = ({ data }: MetaArgs) => {
	const {
		team: { name, slug },
		ogVersion,
	} = data as { team: Team; ogVersion: string }

	const title = `${name} games - TeamStats`
	const description = `Games for ${name}. Next game, previous games, and upcoming games. Shareable next game.`
	const url = `https://teamstats.tweeres.com/${slug}/games`

	return [
		{ title },
		{
			name: 'description',
			content: description,
		},
		{ name: 'robots', content: 'noindex' },
		{
			tagName: 'link',
			rel: 'canonical',
			href: url,
		},
		{ property: 'og:title', content: title },
		{ property: 'og:type', content: 'website' },
		{ property: 'og:description', content: description },
		{
			property: 'og:image',
			content: `${url}/og.png?v=${ogVersion}`,
		},
		{ property: 'og:image:width', content: '1200' },
		{ property: 'og:image:height', content: '630' },
		{ name: 'twitter:card', content: 'summary_large_image' },
		{ property: 'og:url', content: url },
	]
}

type Game = Awaited<
	ReturnType<Awaited<ReturnType<typeof loader>>['json']>
>['team']['games'][0]

type Player = Awaited<
	ReturnType<Awaited<ReturnType<typeof loader>>['json']>
>['team']['players'][0]

function GameForm({
	closeModal,
	game,
	teamId,
}: {
	closeModal: () => void
	game?: Game
	teamId?: number
}) {
	invariant(game || teamId, 'game or teamId is required')

	const fetcher = useFetcher()
	const datepickerTimestampString = (
		game?.timestamp ?? formatISO(new Date())
	).slice(0, 16) // Chop off offset
	const saving = fetcher.state !== 'idle'
	const saveError = (fetcher.data as { error?: string } | undefined)?.error

	useEffect(() => {
		// A refused save (the free-games paywall) keeps the form open to say why
		if (fetcher.state === 'loading' && !saveError) {
			closeModal()
		}
	}, [closeModal, fetcher.state, saveError])

	return (
		<fetcher.Form
			action={game ? `/games/${game.id}` : '/games'}
			method={game ? 'put' : 'post'}
		>
			{game ? null : <input type="hidden" name="team_id" value={teamId} />}
			<fieldset className="space-y-3" disabled={saving}>
				{saveError ? (
					<p className="text-sm text-destructive" role="alert">
						{saveError}
					</p>
				) : null}
				<div>
					<label htmlFor="timestamp_input">Date and time</label>
					<Input
						type="datetime-local"
						step="60"
						id="timestamp_input"
						defaultValue={datepickerTimestampString}
						onChange={(e) => {
							const timestampInput =
								e.target.parentElement?.querySelector<HTMLInputElement>(
									'#hidden_timestamp_input' // I should use a ref at some point
								)
							invariant(timestampInput, 'timestampInput not found')
							timestampInput.value = formatISO(e.target.value)
						}}
					/>
					<input
						type="hidden"
						name="timestamp"
						id="hidden_timestamp_input"
						defaultValue={formatISO(datepickerTimestampString)}
					/>
				</div>
				<div>
					<label htmlFor="opponent_input">Opponent</label>
					<Input
						id="opponent_input"
						name="opponent"
						defaultValue={game?.opponent ?? undefined}
					/>
				</div>
				<div>
					<label htmlFor="location_input">Location</label>
					<Input
						id="location_input"
						name="location"
						defaultValue={game?.location ?? undefined}
					/>
				</div>
				<DialogFooter>
					<Button type="submit" className="w-full">
						{game ? 'Update' : 'Add'}
					</Button>
				</DialogFooter>
			</fieldset>
		</fetcher.Form>
	)
}

function CancelForm({
	closeModal,
	game,
}: {
	closeModal: () => void
	game: Game
}) {
	const fetcher = useFetcher()

	const saving = fetcher.state !== 'idle'

	useEffect(() => {
		if (fetcher.state === 'loading') {
			closeModal()
		}
	}, [closeModal, fetcher.state])

	return (
		<fieldset disabled={saving}>
			<DialogFooter>
				<Button variant="secondary" onClick={closeModal}>
					Close
				</Button>
				<Button
					variant={game.cancelledAt ? 'default' : 'destructive'}
					className="w-full sm:w-auto"
					onClick={() => {
						fetcher.submit(
							{ cancelledAt: game.cancelledAt ? '' : formatISO(new Date()) },
							{ method: 'patch', action: `/games/${game.id}` }
						)
					}}
				>
					{game.cancelledAt ? 'Uncancel' : 'Cancel'} game
				</Button>
			</DialogFooter>
		</fieldset>
	)
}

const GameResultSchema = z.object({
	games: createInsertSchema(games).omit({ teamId: true }).array(),
})

function ImportScheduleForm({
	closeModal,
	teamId,
	teamName,
}: {
	closeModal: () => void
	teamId: number
	teamName: string
}) {
	const fetcher = useFetcher()
	const saving = fetcher.state !== 'idle'

	const games = useMemo(() => {
		const parseResult = GameResultSchema.safeParse(fetcher.data)
		return parseResult.success
			? parseResult.data.games.map((g) => ({
					...g,
					timestamp: g.timestamp ? formatISO(g.timestamp) : g.timestamp, // This adds the timezone offset from the client side
			  }))
			: null
	}, [fetcher.data])

	const [selectedTimestamps, setSelectedTimestamps] = useState<string[]>([])
	const [source, setSource] = useState<'url' | 'paste'>('url')
	// Shows the form again after a failed attempt. The inputs unmount when a
	// result shows, so their values are captured on submit for the prefill
	const [retrying, setRetrying] = useState(false)
	const [lastSubmission, setLastSubmission] = useState<{
		scheduleUrl: string
		scheduleText: string
		teamName: string
	} | null>(null)

	useEffect(() => {
		if (games) {
			setSelectedTimestamps(games.map((g) => g.timestamp))
			setRetrying(false)
		}
	}, [games])

	return games && !retrying ? (
		games.length > 0 ? (
			<>
				<p>Select which games to add:</p>
				<table className="w-full [&_td]:py-1 [&_td]:px-2">
					<thead>
						<tr>
							<th>
								<Checkbox
									onCheckedChange={(checked) => {
										checked
											? setSelectedTimestamps(games.map((g) => g.timestamp))
											: setSelectedTimestamps([])
									}}
									checked={games
										.map((g) => g.timestamp)
										.every((ts) => selectedTimestamps.includes(ts))}
								/>
							</th>
							<th>Date and time</th>
							<th>Opponent</th>
							<th>Location</th>
						</tr>
					</thead>
					<tbody>
						{games.map((game) => (
							<tr key={game.timestamp}>
								<td>
									<Checkbox
										onCheckedChange={(checked) => {
											setSelectedTimestamps((selectedTimestamps) =>
												checked
													? [...selectedTimestamps, game.timestamp]
													: selectedTimestamps?.filter(
															(st) => st !== game.timestamp
													  )
											)
										}}
										checked={selectedTimestamps?.includes(game.timestamp)}
									/>
								</td>
								<td>
									{game.timestamp
										? format(game.timestamp, "E MMM d 'at' h:mma")
										: 'TBD'}
								</td>
								<td>{game.opponent}</td>
								<td>{game.location ?? 'TBD'}</td>
							</tr>
						))}
					</tbody>
				</table>
				<DialogFooter>
					<Button onClick={closeModal} variant="secondary">
						Cancel
					</Button>
					<fetcher.Form action="/import-schedule/confirm" method="post">
						<input
							type="hidden"
							name="games"
							value={JSON.stringify(
								games.filter((g) => selectedTimestamps.includes(g.timestamp))
							)}
						/>
						<input type="hidden" name="team_id" value={teamId} />
						<Button
							type="submit"
							onClick={closeModal}
							className="w-full sm:w-auto"
						>
							Import games
						</Button>
					</fetcher.Form>
				</DialogFooter>
			</>
		) : (
			<>
				<p>
					We couldn't find any games in there. Pasting the schedule text
					sometimes works better than a URL. Or close this and add your games
					one at a time.
				</p>
				<DialogFooter>
					<Button onClick={closeModal} variant="secondary">
						Close
					</Button>
					<Button
						onClick={() => {
							setRetrying(true)
							mixpanel.track('retry import schedule')
						}}
					>
						Try again
					</Button>
				</DialogFooter>
			</>
		)
	) : (
		<fetcher.Form
			action="/import-schedule"
			method="post"
			onSubmit={(event) => {
				const formData = new FormData(event.currentTarget)
				setLastSubmission({
					scheduleUrl: String(formData.get('schedule_url') ?? ''),
					scheduleText: String(formData.get('schedule_text') ?? ''),
					teamName: String(formData.get('team_name') ?? ''),
				})
			}}
		>
			<fieldset className="space-y-3" disabled={saving}>
				<div className="flex gap-4">
					<label className="flex items-center gap-2">
						<input
							type="radio"
							name="source"
							value="url"
							checked={source === 'url'}
							onChange={() => setSource('url')}
						/>
						URL
					</label>
					<label className="flex items-center gap-2">
						<input
							type="radio"
							name="source"
							value="paste"
							checked={source === 'paste'}
							onChange={() => setSource('paste')}
						/>
						Paste
					</label>
				</div>
				{source === 'url' ? (
					<div>
						<label htmlFor="schedule_url_input">Schedule URL</label>
						<Input
							id="schedule_url_input"
							required
							name="schedule_url"
							type="url"
							defaultValue={lastSubmission?.scheduleUrl}
						/>
					</div>
				) : (
					<div>
						<label htmlFor="schedule_text_input">Schedule</label>
						<Textarea
							id="schedule_text_input"
							required
							name="schedule_text"
							rows={8}
							placeholder="Paste your schedule here"
							defaultValue={lastSubmission?.scheduleText}
						/>
					</div>
				)}
				<div>
					<label htmlFor="team_name_input">Team Name</label>
					<Input
							id="team_name_input"
							required
							name="team_name"
							type="text"
							defaultValue={lastSubmission?.teamName ?? teamName}
						/>
				</div>
				{(() => {
					const footer = (
						<DialogFooter>
							<Button type="submit" className="w-full">
								Submit
							</Button>
						</DialogFooter>
					)
					return fetcher.state === 'submitting' ? (
						<div className="flex items-center gap-3">
							<div className="flex flex-grow items-center">
								Looking for games
								<LoaderCircle className="ml-2 animate-spin" />
							</div>
							{footer}
						</div>
					) : (
						footer
					)
				})()}
			</fieldset>
		</fetcher.Form>
	)
}

function MoreButton({
	userHasAccessToTeam,
	game,
	player,
	teamName,
}: {
	userHasAccessToTeam: boolean
	game: Game
	player?: Player | null
	teamName: string
}) {
	const fetcher = useFetcher()
	const [dialogTitle, setDialogTitle] = useState<string | null>(null)
	const [dialogDescription, setDialogDescription] = useState<string | null>(
		null
	)
	const [dialogContent, setDialogContent] = useState<ReactNode | null>(null)

	// Floating local times (no timezone), same as the .ics route, so the
	// event lands at the game's wall clock time
	const googleCalendarUrl = game.timestamp
		? `https://calendar.google.com/calendar/render?${new URLSearchParams({
				action: 'TEMPLATE',
				text: `${teamName} vs ${game.opponent ?? 'TBD'}`,
				dates: `${format(game.timestamp, "yyyyMMdd'T'HHmmss")}/${format(
					addHours(game.timestamp, 1),
					"yyyyMMdd'T'HHmmss"
				)}`,
				...(game.location ? { location: game.location } : {}),
		  })}`
		: null

	const dialogOpen = Boolean(dialogTitle && dialogContent)

	function closeModal() {
		setDialogTitle(null)
		setDialogContent(null)
	}

	useEffect(() => {
		if (fetcher.state === 'loading') {
			closeModal()
		}
	}, [fetcher.state])

	return (
		<Dialog
			open={dialogOpen}
			onOpenChange={(value) => {
				if (!value) {
					closeModal()
				}
			}}
		>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button size="icon" variant="secondary">
						<More />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent>
					{googleCalendarUrl ? (
						<>
							<DropdownMenuItem asChild>
								<a
									href={googleCalendarUrl}
									target="_blank"
									rel="noreferrer"
									className="gap-2"
									onClick={() => {
										mixpanel.track('add game to calendar', {
											gameId: game.id,
											method: 'google',
										})
									}}
								>
									<GoogleIcon />
									Add to Google Calendar
								</a>
							</DropdownMenuItem>
							<DropdownMenuItem asChild>
								<a
									href={`/games/${game.id}/calendar`}
									className="gap-2"
									onClick={() => {
										mixpanel.track('add game to calendar', {
											gameId: game.id,
											method: 'ics',
										})
									}}
								>
									<AppleIcon />
									Add to Apple Calendar
								</a>
							</DropdownMenuItem>
						</>
					) : null}
					{player ? (
						<DropdownMenuItem
							className="hidden sm:flex gap-2"
							onClick={() => {
								setDialogTitle(
									`RSVP to game against ${game.opponent ?? 'unknown opponent'}`
								)
								setDialogDescription(
									`${game.location ?? 'Location TBD'}, ${
										game.timestamp
											? format(game.timestamp, "E MMM d 'at' h:mma")
											: 'date and time TBD'
									}`
								)
								setDialogContent(
									<RsvpForm
										player={player}
										game={game}
										closeModal={closeModal}
									/>
								)
							}}
						>
							<Mail className="size-4" />
							RSVP
						</DropdownMenuItem>
					) : null}
					{userHasAccessToTeam ? (
						<DropdownMenuItem
							className="gap-2"
							onClick={() => {
								setDialogTitle(
									`Edit game against ${game.opponent ?? 'unknown opponent'}`
								)
								setDialogContent(
									<GameForm game={game} closeModal={closeModal} />
								)
							}}
						>
							<Pencil className="size-4" />
							Edit
						</DropdownMenuItem>
					) : null}
					{userHasAccessToTeam ? (
						<fetcher.Form>
							<DropdownMenuItem
								className="gap-2"
								onClick={() => {
									setDialogTitle(
										`${game.cancelledAt ? 'Uncancel' : 'Cancel'} game against ${
											game.opponent ?? 'unknown opponent'
										}?`
									)
									setDialogContent(
										<CancelForm closeModal={closeModal} game={game} />
									)
								}}
							>
								{game.cancelledAt ? (
									<Undo2 className="size-4" />
								) : (
									<Ban className="size-4" />
								)}
								{game.cancelledAt ? 'Uncancel' : 'Cancel'}
							</DropdownMenuItem>
						</fetcher.Form>
					) : null}
					{userHasAccessToTeam ? (
						<DropdownMenuItem
							className="gap-2"
							onClick={() => {
								setDialogTitle('Are you sure?')
								setDialogDescription('This action cannot be undone.')
								setDialogContent(
									<DialogFooter>
										<DialogClose asChild>
											<Button variant="secondary" type="button">
												Cancel
											</Button>
										</DialogClose>
										<Button
											variant="destructive"
											className="w-full sm:w-auto"
											onClick={() => {
												fetcher.submit(null, {
													method: 'delete',
													action: `/games/${game.id}/destroy`,
												})
											}}
										>
											Remove
										</Button>
									</DialogFooter>
								)
							}}
						>
							<Trash2 className="size-4" />
							Remove game
						</DropdownMenuItem>
					) : null}
				</DropdownMenuContent>
			</DropdownMenu>

			<DialogContent>
				<DialogHeader>
					<DialogTitle>{dialogTitle}</DialogTitle>
					{dialogDescription ? (
						<DialogDescription>{dialogDescription}</DialogDescription>
					) : null}
				</DialogHeader>
				{dialogContent}
			</DialogContent>
		</Dialog>
	)
}

function RsvpDialog({
	children,
	rsvps,
	players,
}: {
	children: ReactNode
	rsvps: Game['rsvps']
	players: Player[]
}) {
	const teamColor = useContext(TeamColorContext)
	const rsvpInfo = [
		{
			rsvp: 'Yes',
			players: players.filter((p) =>
				rsvps.some((r) => (r.playerId === p.id && r.rsvp) === 'yes')
			),
		},
		{
			rsvp: 'No',
			players: players.filter((p) =>
				rsvps.some((r) => (r.playerId === p.id && r.rsvp) === 'no')
			),
		},
		{
			rsvp: 'TBD',
			players: players.filter((p) => !rsvps.some((r) => r.playerId === p.id)),
		},
	]

	return (
		<Dialog>
			<DialogTrigger>{children}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>RSVPs</DialogTitle>
				</DialogHeader>
				<div className="space-y-1">
					{rsvpInfo.map(({ rsvp, players }) => {
						if (players.length === 0) {
							return null
						}
						return (
							<div key={rsvp}>
								<div className="font-bold">
									{rsvp} ({players.length})
								</div>
								<ul>
									{players.map((player) => (
										<li key={player.id}>
											{player.name}
											{player.userInvites.some(
												(ui) => ui?.acceptedAt
											) ? null : (
												<span className={`text-${teamColor}-500`}>*</span>
											)}
										</li>
									))}
								</ul>
							</div>
						)
					})}
					<p className={`text-sm text-${teamColor}-500`}>
						* not on TeamStats yet
					</p>
				</div>
				<DialogFooter>
					<DialogClose>
						<Button>Done</Button>
					</DialogClose>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

export async function loader({ params, request }: LoaderFunctionArgs) {
	const { teamSlug } = params
	invariant(teamSlug, 'Missing teamSlug parameter')

	const userPromise = authenticator.isAuthenticated(request)

	const db = getDb()

	const searchParams = new URL(request.url).searchParams
	const seasonId = searchParams.get('season')

	const teamQuery = db
		.select({ id: teams.id })
		.from(teams)
		.where(slugEquals(teamSlug))
	const season = seasonId
		? seasonId === 'all'
			? null
			: await db.query.seasons.findFirst({
					where: (seasons, { and, eq }) =>
						and(
							eq(seasons.teamId, teamQuery),
							eq(seasons.id, parseInt(seasonId))
						),
			  })
		: await db.query.seasons.findFirst({
				where: (seasons, { and, eq, gte, lte }) =>
					and(
						eq(seasons.teamId, teamQuery),
						lte(seasons.startDate, formatISO(new Date())),
						gte(seasons.endDate, formatISO(new Date()))
					),
		  })

	const teamPromise = db.query.teams.findFirst({
		where: () => slugEquals(teamSlug),
		with: {
			games: {
				orderBy: (games, { asc }) => asc(games.timestamp),
				with: {
					rsvps: true,
					statEntries: {
						with: {
							player: true,
						},
					},
				},
				where: season
					? (statEntries, { and, gte, lte }) => {
							let endOfSeasonEndDay: Date | string = parseISO(season.endDate)
							endOfSeasonEndDay = endOfDay(endOfSeasonEndDay)
							endOfSeasonEndDay = formatISO(endOfSeasonEndDay)

							// this _may_ fail across dst since sqlite does a string comparison (but I'll tackle that if it actually happens)
							return and(
								gte(statEntries.timestamp, season.startDate),
								lte(statEntries.timestamp, endOfSeasonEndDay)
							)
					  }
					: undefined,
			},
			players: {
				with: {
					rsvps: true,
					userInvites: true,
				},
				orderBy: (players, { asc }) => asc(players.name),
			},
			subscriptions: true,
			seasons: true,
		},
	})

	const [user, team] = await Promise.all([userPromise, teamPromise])

	if (!team) {
		throw new Response('Team not found', { status: 404 })
	}

	const [userHasAccessToTeam, gamesWithStatsCount] = await Promise.all([
		hasAccessToTeam(user, team.id),
		getGamesWithStatsCount(team.id),
	])

	const player = user
		? team.players.find((player) =>
				player.userInvites.some((ui) => ui?.userId === user.id && ui.acceptedAt)
		  )
		: null

	const userIsTylerOrMelissa = [1, 2].includes(user?.id ?? -1)

	// Get next game for weather forecast
	const now = new Date()
	const upcomingGames = team.games.filter(
		(game) => game.timestamp && new Date(game.timestamp) > now
	)
	const nextGame = upcomingGames[0]

	// Create weather data promise if forecast is enabled
	const weatherDataPromise =
		nextGame && team.nextGameForecast && team.location && nextGame.timestamp
			? getGameForecast(nextGame.id)
			: Promise.resolve(null)

	// Mirrors what the og image renders: the next game
	const ogVersion = ogImageVersion([
		team.name,
		team.color,
		season?.name,
		nextGame
			? [
					nextGame.opponent,
					nextGame.timestamp,
					nextGame.location,
					nextGame.cancelledAt,
			  ]
			: null,
	])

	return defer({
		userIsTylerOrMelissa,
		team,
		ogVersion,
		userHasAccessToTeam,
		player,
		seasons: team.seasons,
		season,
		weatherData: weatherDataPromise,
		gamesWithStatsCount,
	})
}

function SeasonDropdown({
	seasons,
	season,
}: {
	seasons: { id: number; name: string }[]
	season: { id: number; name: string } | null
}) {
	const path = useLocation().pathname
	const navigate = useNavigate()

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="secondary" className="flex items-center gap-1">
					<Calendar />
					<span>{season?.name ?? 'All seasons'}</span>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent>
				<DropdownMenuRadioGroup
					value={season?.id?.toString() ?? ''}
					onValueChange={(newSeasonId) => {
						if (newSeasonId) {
							navigate(`${path}?season=${newSeasonId}`)
						} else {
							navigate(path)
						}
					}}
				>
					<DropdownMenuRadioItem value="">All seasons</DropdownMenuRadioItem>
					{seasons.map((season) => (
						<DropdownMenuRadioItem value={season.id.toString()} key={season.id}>
							{season.name}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	)
}

function ShareNextGameButton({
	teamName,
	slug,
	nextGame,
}: {
	teamName: string
	slug: string
	nextGame: Game
}) {
	const { toast } = useToast()
	const location = useLocation()

	const shareAvailable = typeof window !== 'undefined' && 'share' in navigator

	const title = `${teamName} Next Game`
	const url = `https://teamstats.tweeres.com/${slug}/games${location.search}`
	const gameDetails = `${nextGame.opponent} ${
		nextGame.timestamp
			? format(parseISO(nextGame.timestamp), "'on' E MMM d 'at' h:mma")
			: 'TBD'
	} at ${nextGame.location ?? 'TBD'}`

	return (
		<Button
			title="Share next game"
			size="icon"
			onClick={async () => {
				if (shareAvailable) {
					mixpanel.track('share next game')
					await navigator.share({
						title,
						text: gameDetails,
						url,
					})
				} else {
					await window.navigator.clipboard.writeText(`${title}:

${gameDetails}

${url}`)
					toast({
						description: 'Next game details copied to clipboard',
					})
					mixpanel.track('copy next game')
				}
			}}
		>
			{<Share />}
		</Button>
	)
}

function GameDistanceToNow({ gameTime }: { gameTime: string | null }) {
	const [, setCurrentTime] = useState(new Date()) // just to force a rerender to update formatDistanceToNow

	useEffect(() => {
		const handleVisibilityChange = () => {
			if (document.visibilityState === 'visible') {
				setCurrentTime(new Date())
			}
		}
		document.addEventListener('visibilitychange', handleVisibilityChange)
		return () => {
			document.removeEventListener('visibilitychange', handleVisibilityChange)
		}
	}, [])

	return gameTime ? (
		<div className="text-sm">
			{formatDistanceToNowStrict(new Date(gameTime), {
				addSuffix: true,
			})}
		</div>
	) : null
}

function WeatherDisplay({ weatherData }: { weatherData: WeatherData }) {
	return (
		<div className="flex gap-5 [&>span]:flex [&>span]:gap-2 [&>span]:place-items-center">
			<span>
				<Thermometer />
				{weatherData.temperature}
			</span>
			<span>
				<Cloud />
				{weatherData.conditions}
			</span>
			{weatherData.windSpeed && (
				<span>
					<Wind />
					{weatherData.windSpeed}
				</span>
			)}
		</div>
	)
}

type GameCardProps = {
	game: Game
	team: Team & { players: Player[] }
	userHasAccessToTeam: boolean
	player: Player | null | undefined
	nextGame?: boolean
	linkToTeamPage?: boolean
	weatherData?: Promise<GameForecastResult>
}

export function GameCard({
	game,
	team,
	userHasAccessToTeam,
	player,
	nextGame = false,
	linkToTeamPage = false,
	weatherData,
}: GameCardProps) {
	const [rsvpDialogOpen, setRsvpDialogOpen] = useState(false)

	const notAttendingCount = game.rsvps.filter(
		(r: Game['rsvps'][number]) => r.rsvp === 'no'
	).length

	return (
		<Card
			className={
				nextGame
					? `shadow-lg relative border-l-4 border-l-${team.color}-900 rounded-l-none`
					: undefined
			}
		>
			<div className="flex flex-row-reverse pt-3 pr-3">
				{nextGame ? <Badge variant="secondary">Next game</Badge> : null}
			</div>
			{(() => {
				const content = (
					<CardHeader>
						<CardTitle>
							<div>
								{game.timestamp
									? format(game.timestamp, 'E MMM d - h:mma')
									: 'Date and time TBD'}
							</div>
							<GameDistanceToNow gameTime={game.timestamp} />
						</CardTitle>
						<CardDescription>
							<div className="space-y-3">
								<div className="flex gap-5">
									<span className="flex gap-2 place-items-center">
										<Users /> {game.opponent ?? 'No opponent'}
									</span>
									<span className="flex gap-2 place-items-center">
										<MapPin /> {game.location ?? 'No location'}
									</span>
								</div>
								{weatherData && (
									<Suspense
										fallback={
											<div className="flex gap-5 [&>div]:flex [&>div]:gap-2 [&>div]:place-items-center">
												<div>
													<Skeleton className="size-5" />
													<Skeleton className="h-5 w-8" />
												</div>
												<div>
													<Skeleton className="size-5" />
													<Skeleton className="h-5 w-24" />
												</div>
												<div>
													<Skeleton className="size-5" />
													<Skeleton className="h-5 w-8" />
												</div>
											</div>
										}
									>
										<Await resolve={weatherData}>
											{(weatherData) =>
												weatherData &&
												('geocodeFailed' in weatherData ? (
													// Only admins can fix the location, so only they
													// see it. Players would just think the app broke
													userHasAccessToTeam ? (
														<p>
															{`We couldn't find your location on the map, so there's no forecast.`}{' '}
															<a
																href={`/${team.slug}/settings`}
																className="underline"
															>
																Fix it in settings
															</a>
														</p>
													) : null
												) : (
													<WeatherDisplay
														weatherData={weatherData as WeatherData}
													/>
												))
											}
										</Await>
									</Suspense>
								)}
							</div>
						</CardDescription>
					</CardHeader>
				)

				return linkToTeamPage ? (
					<a href={`/${team.slug}`}>{content}</a>
				) : (
					content
				)
			})()}

			<CardContent className="space-x-1">
				{team.showRsvps ? (
					<RsvpDialog rsvps={game.rsvps} players={team.players}>
						<Badge>
							{game.rsvps.filter((r) => r.rsvp === 'yes').length}/
							{team.players.length} attending
						</Badge>
					</RsvpDialog>
				) : notAttendingCount > 0 ? (
					<RsvpDialog rsvps={game.rsvps} players={team.players}>
						<Badge>{notAttendingCount} not attending</Badge>
					</RsvpDialog>
				) : null}
				{game.statEntries.some((se) => se.type === 'goal') && (
					<StatsDialog
						game={game}
						statEntries={game.statEntries}
						player={player}
						mvpEmoji={team.mvpEmoji}
					>
						<Badge variant="secondary">
							{game.statEntries.filter((se) => se.type === 'goal').length} goal
							{game.statEntries.filter((se) => se.type === 'goal').length === 1
								? ''
								: 's'}
						</Badge>
					</StatsDialog>
				)}
				{game.statEntries.some((se) => se.type === 'assist') && (
					<StatsDialog
						game={game}
						statEntries={game.statEntries}
						player={player}
						mvpEmoji={team.mvpEmoji}
					>
						<Badge variant="secondary">
							{game.statEntries.filter((se) => se.type === 'assist').length}{' '}
							assist
							{game.statEntries.filter((se) => se.type === 'assist').length ===
							1
								? ''
								: 's'}
						</Badge>
					</StatsDialog>
				)}
			</CardContent>
			{player || nextGame || userHasAccessToTeam ? (
				<CardFooter className="justify-end gap-1">
					<>
						{player ? (
							<Dialog open={rsvpDialogOpen} onOpenChange={setRsvpDialogOpen}>
								<DialogTrigger asChild>
									{(() => {
										const rsvp = game.rsvps.find(
											(rsvp) => rsvp.playerId === player.id
										)
										return (
											<Button
												size="icon"
												variant={rsvp ? 'secondary' : 'default'}
												onClick={() => {
													mixpanel.track('open rsvp dialog', {
														gameId: game.id,
													})
												}}
											>
												{rsvp ? (
													rsvp.rsvp === 'yes' ? (
														<MailCheck />
													) : (
														<MailX />
													)
												) : (
													<Mail />
												)}
											</Button>
										)
									})()}
								</DialogTrigger>
								<DialogContent>
									<DialogHeader>
										<DialogTitle>
											RSVP to game against {game.opponent ?? 'unknown opponent'}
										</DialogTitle>
										<DialogDescription>
											{game.location ?? 'Location TBD'},{' '}
											{game.timestamp
												? format(game.timestamp, "E MMM d 'at' h:mma")
												: 'date and time TBD'}
										</DialogDescription>
									</DialogHeader>
									<RsvpForm
										player={player}
										game={game}
										closeModal={() => setRsvpDialogOpen(false)}
									/>
								</DialogContent>
							</Dialog>
						) : null}
						{nextGame ? (
							<ShareNextGameButton
								teamName={team.name}
								slug={team.slug}
								nextGame={game}
							/>
						) : null}
						{/* Players and next-game guests get the menu too, for the
						    add to calendar links */}
						{userHasAccessToTeam || game.timestamp ? (
							<MoreButton
								userHasAccessToTeam={userHasAccessToTeam}
								game={game}
								player={player}
								teamName={team.name}
							/>
						) : null}
					</>
				</CardFooter>
			) : null}
		</Card>
	)
}

export default function Games() {
	const {
		team,
		userHasAccessToTeam,
		player,
		season,
		seasons,
		weatherData,
		gamesWithStatsCount,
	} = useLoaderData<typeof loader>()
	const [newGameModal, setNewGameModal] = useState(false)
	const [importScheduleModal, setImportScheduleModal] = useState(false)

	const isDemo = Boolean(new URLSearchParams(useLocation().search).get('demo'))

	const now = new Date()
	const upcomingGames = team.games.filter(
		(game) => game.timestamp && new Date(game.timestamp) > now
	)
	const pastGames = team.games
		.filter((game) => game.timestamp && new Date(game.timestamp) <= now)
		.reverse()
	const nextGame = upcomingGames.shift()

	return (
		<>
			<Nav title="Games" team={team} />
			<div className="flex flex-col sm:flex-row-reverse gap-1">
				{userHasAccessToTeam ? (
					<>
						<Dialog open={newGameModal} onOpenChange={setNewGameModal}>
							<DialogTrigger asChild>
								<Button className="w-full sm:w-auto">
									<Plus /> Add game
								</Button>
							</DialogTrigger>
							<DialogContent>
								<DialogHeader>
									<DialogTitle>Add game</DialogTitle>
								</DialogHeader>
								<GameForm
									closeModal={() => setNewGameModal(false)}
									teamId={team.id}
								/>
							</DialogContent>
						</Dialog>{' '}
						<Dialog
							open={importScheduleModal}
							onOpenChange={setImportScheduleModal}
						>
							<DialogTrigger asChild>
								<Button variant="secondary" className="w-full sm:w-auto">
									<Import /> Import schedule
								</Button>
							</DialogTrigger>
							<DialogContent className="max-h-dvh overflow-y-scroll">
								<DialogHeader>
									<DialogTitle>Import schedule</DialogTitle>
								</DialogHeader>
								<ImportScheduleForm
									closeModal={() => setImportScheduleModal(false)}
									teamId={team.id}
									teamName={team.name}
								/>
							</DialogContent>
						</Dialog>
					</>
				) : null}
				{seasons.length > 0 && (
					<SeasonDropdown seasons={seasons} season={season} />
				)}
			</div>
			{/* Same exit as the leaderboard's setup checklist: gone once any
			    game has stats, since by then they've found where stats go */}
			{userHasAccessToTeam && gamesWithStatsCount === 0 ? (
				pastGames.length > 0 ? (
					<BackToLeaderboardAlert teamSlug={team.slug}>
						You've got a past game! Head back to the leaderboard to add stats to
						it.
					</BackToLeaderboardAlert>
				) : nextGame ? (
					<BackToLeaderboardAlert teamSlug={team.slug}>
						Your next game is on the schedule! After it's played, add stats from
						the leaderboard.
					</BackToLeaderboardAlert>
				) : null
			) : null}
			{team.games.length > 0 ? (
				<>
					<div className="space-y-10">
						{nextGame ? (
							<div className="my-3">
								<GameCard
									game={nextGame}
									team={team}
									userHasAccessToTeam={userHasAccessToTeam}
									player={player}
									nextGame
									weatherData={weatherData}
								/>
							</div>
						) : null}
						{upcomingGames.length > 0 ? (
							<>
								{nextGame ? <Separator className="w-10/12 mx-auto" /> : null}
								<Collapsible className="space-y-3" defaultOpen>
									<CollapsibleTrigger asChild>
										<div className="flex w-full place-items-center cursor-pointer">
											<h2 className="text-2xl flex-grow text-left">
												Upcoming games
											</h2>
											<Button size="icon" variant="ghost">
												<ChevronsUpDown />
											</Button>
										</div>
									</CollapsibleTrigger>
									<CollapsibleContent>
										<div className="my-3 space-y-3">
											{upcomingGames.map((pg) => (
												<GameCard
													key={pg.id}
													game={pg}
													team={team}
													userHasAccessToTeam={userHasAccessToTeam}
													player={player}
												/>
											))}
										</div>
									</CollapsibleContent>
								</Collapsible>
							</>
						) : null}
						{pastGames.length > 0 ? (
							<>
								{upcomingGames.length > 0 || nextGame ? (
									<Separator className="w-10/12 mx-auto" />
								) : null}
								<Collapsible
									className="space-y-3"
									// With nothing upcoming, a collapsed list is an empty page
									defaultOpen={!nextGame}
								>
									<CollapsibleTrigger asChild>
										<div className="flex w-full place-items-center cursor-pointer">
											<h2 className="text-2xl flex-grow text-left">
												Previous games
											</h2>
											<Button size="icon" variant="ghost">
												<ChevronsUpDown />
											</Button>
										</div>
									</CollapsibleTrigger>
									<CollapsibleContent>
										<div className="my-3 space-y-3">
											{pastGames.map((pg) => (
												<GameCard
													key={pg.id}
													game={pg}
													team={team}
													userHasAccessToTeam={userHasAccessToTeam}
													player={player}
												/>
											))}
										</div>
									</CollapsibleContent>
								</Collapsible>
							</>
						) : null}
					</div>
				</>
			) : (
				<p>No games yet</p>
			)}
			{isDemo ? <DemoCtaBar teamSlug={team.slug} /> : null}
		</>
	)
}
