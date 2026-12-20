import type {
	LoaderFunctionArgs,
	MetaArgs,
	MetaFunction,
	ActionFunction,
} from '@remix-run/node'
import { json } from '@remix-run/node'
import { Form, useFetcher, useLoaderData } from '@remix-run/react'

import { getDb } from '~/lib/getDb'
import { useEffect, useState } from 'react'
import { useDebouncedCallback } from 'use-debounce'
import invariant from 'tiny-invariant'
import { type Team, teams } from '~/schema'
import Nav from '~/components/ui/nav'
import { authenticator, hasAccessToTeam } from '~/lib/auth.server'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { upperFirst } from 'lodash-es'
import { Checkbox } from '~/components/ui/checkbox'
import { eq } from 'drizzle-orm'
import { geocodeLocation } from '~/lib/weather-service'
import { slugEquals } from '~/lib/team-slug.server'
import { assistEmojiOptions, mvpEmojiOptions } from '~/lib/stat-types'
import { currentSubscription } from '~/lib/teamHasActiveSubscription'

export const meta: MetaFunction = ({ data }: MetaArgs) => {
	const {
		team: { name, slug },
	} = data as { team: Team }

	const title = `Edit ${name} - TeamStats`
	const description = `Edit ${name}.`
	const url = `https://teamstats.tweeres.com/${slug}/edit`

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
		// { property: 'og:image', content: `` }, todo: add og:image
		{ property: 'og:url', content: url },
		{ tagName: 'link', rel: 'canonical', href: url },
	]
}

export async function loader({
	params: { teamSlug },
	request,
}: LoaderFunctionArgs) {
	const db = getDb()

	invariant(teamSlug, 'Missing teamSlug parameter')

	const [team, user] = await Promise.all([
		db.query.teams.findFirst({
			where: () => slugEquals(teamSlug),
			with: {
				subscriptions: true,
			},
		}),
		authenticator.isAuthenticated(request),
	])

	if (!team) {
		throw new Response('Team not found', { status: 404 })
	}

	if (!user) {
		throw new Response(null, { status: 401 })
	}

	const userHasAccessToTeam = await hasAccessToTeam(user, team.id)

	if (!userHasAccessToTeam) {
		throw new Response(null, { status: 401 })
	}

	const { subscriptions, ...teamFields } = team
	const subscriptionStatus =
		currentSubscription(subscriptions)?.subscriptionStatus ?? null

	return { team: teamFields, subscriptionStatus }
}

export const action: ActionFunction = async ({ request, params }) => {
	const db = getDb()
	const { teamSlug } = params
	invariant(teamSlug, 'Missing teamSlug parameter')

	const [team, user] = await Promise.all([
		db.query.teams.findFirst({
			where: () => slugEquals(teamSlug),
		}),
		authenticator.isAuthenticated(request),
	])

	if (!team) {
		throw new Response('Team not found', { status: 404 })
	}

	if (!user) {
		throw new Response(null, { status: 401 })
	}

	const userHasAccessToTeam = await hasAccessToTeam(user, team.id)

	if (!userHasAccessToTeam) {
		throw new Response(null, { status: 401 })
	}

	const formData = await request.formData()
	const location = formData.get('location')
	const nextGameForecast = formData.get('nextGameForecast')
	const showRsvps = formData.get('showRsvps')
	const name = formData.get('name')
	const assistEmoji = formData.get('assistEmoji')
	const mvpEmoji = formData.get('mvpEmoji')

	if (
		(location !== null && typeof location !== 'string') ||
		(nextGameForecast !== null && typeof nextGameForecast !== 'string') ||
		(showRsvps !== null && typeof showRsvps !== 'string') ||
		(name !== null && typeof name !== 'string') ||
		(assistEmoji !== null &&
			!assistEmojiOptions.some((option) => option.emoji === assistEmoji)) ||
		(mvpEmoji !== null &&
			!mvpEmojiOptions.some((option) => option.emoji === mvpEmoji))
	) {
		throw new Response('Invalid form data', { status: 400 })
	}

	// A team with a blank name renders as nothing everywhere it appears
	if (name !== null && !name.trim()) {
		throw new Response('Team name is required', { status: 400 })
	}

	// Each form on this page posts only its own fields, so anything absent has
	// to be left alone rather than cleared
	const locationSubmitted = formData.has('location')

	// Geocode here so weather lookups can skip Nominatim at request time
	const locationChanged =
		locationSubmitted && (location || null) !== team.location
	const geocoded =
		locationChanged && location ? await geocodeLocation(location) : null

	await db
		.update(teams)
		.set({
			...(name !== null ? { name: name.trim() } : {}),
			...(typeof assistEmoji === 'string' ? { assistEmoji } : {}),
			...(typeof mvpEmoji === 'string' ? { mvpEmoji } : {}),
			...(locationSubmitted ? { location: location || null } : {}),
			...(locationChanged
				? {
						latitude: geocoded?.latitude ?? null,
						longitude: geocoded?.longitude ?? null,
						countryCode: geocoded?.countryCode ?? null,
				  }
				: {}),
			nextGameForecast:
				nextGameForecast === 'true'
					? true
					: nextGameForecast === 'false'
					? false
					: undefined,
			showRsvps:
				showRsvps === 'true' ? true : showRsvps === 'false' ? false : undefined,
		})
		.where(eq(teams.id, team.id))

	// Save the location either way. A location we can't place just means there
	// is no forecast, which the form says out loud
	return json({
		geocodeFailed: Boolean(locationChanged && location && !geocoded),
	})
}

type ImageLoadingStatus = 'idle' | 'loading' | 'loaded' | 'error'

function useImageLoadingStatus(
	src?: string,
	referrerPolicy?: React.HTMLAttributeReferrerPolicy
) {
	const [loadingStatus, setLoadingStatus] = useState<ImageLoadingStatus>('idle')

	useEffect(() => {
		if (!src) {
			setLoadingStatus('error')
			return
		}

		let isMounted = true
		const image = new window.Image()

		const updateStatus = (status: ImageLoadingStatus) => () => {
			if (!isMounted) return
			setLoadingStatus(status)
		}

		setLoadingStatus('loading')
		image.onload = updateStatus('loaded')
		image.onerror = updateStatus('error')
		image.src = src
		if (referrerPolicy) {
			image.referrerPolicy = referrerPolicy
		}

		return () => {
			isMounted = false
		}
	}, [src, referrerPolicy])

	return loadingStatus
}

function Logo({
	teamId,
	randomCacheBuster,
}: {
	teamId: number
	randomCacheBuster: number
}) {
	const imageStatus = useImageLoadingStatus(
		`https://files.tweeres.com/teamstats/teams/${teamId}/logo?${randomCacheBuster}`
	)

	return imageStatus === 'loaded' ? (
		<img
			src={`https://files.tweeres.com/teamstats/teams/${teamId}/logo?${randomCacheBuster}`}
			width="100"
			height="100"
			alt="Team logo"
		/>
	) : null
}

export default function EditTeam() {
	const [randomCacheBuster, setRandomCacheBuster] = useState(() =>
		Math.random()
	)

	const { team, subscriptionStatus } = useLoaderData<typeof loader>()
	const { id, slug, color } = team
	const fetcher = useFetcher()

	// Weather-specific fetcher for debounced location submission
	const weatherFetcher = useFetcher<{ geocodeFailed: boolean }>()
	const [locationValue, setLocationValue] = useState(team.location || '')
	const [nextGameForecast, setNextGameForecast] = useState(
		team.nextGameForecast ?? false
	)
	const [isSavingWeather, setIsSavingWeather] = useState(false)

	const nameFetcher = useFetcher()
	const assistEmojiFetcher = useFetcher()
	const mvpEmojiFetcher = useFetcher()

	const rsvpsFetcher = useFetcher()
	const [showRsvps, setShowRsvps] = useState(team.showRsvps)

	// Debounced submission when location or forecast changes
	const debouncedWeatherSubmit = useDebouncedCallback(
		(location: string, nextGameForecast: boolean) => {
			setIsSavingWeather(true)
			weatherFetcher.submit({ location, nextGameForecast }, { method: 'post' })
		},
		1000
	)

	// Auto-submit when location or forecast changes
	useEffect(() => {
		debouncedWeatherSubmit(locationValue, nextGameForecast)
	}, [debouncedWeatherSubmit, locationValue, nextGameForecast])

	// Handle weather fetcher completion
	useEffect(() => {
		if (weatherFetcher.state === 'idle' && isSavingWeather) {
			setIsSavingWeather(false)
		}
	}, [weatherFetcher.state, isSavingWeather])

	// Include uploading a new logo here at some point
	const submitting = fetcher.state === 'submitting'

	return (
		<>
			<Nav title="Team settings" team={team} />
			<div className="space-y-3">
				<h3 className="text-xl">Team name</h3>
				<nameFetcher.Form method="post" className="space-y-3">
					<Input
						type="text"
						name="name"
						id="name_input"
						defaultValue={team.name}
						required
					/>
					<Button disabled={nameFetcher.state !== 'idle'}>
						{nameFetcher.state === 'idle' ? 'Save name' : 'Saving'}
					</Button>
				</nameFetcher.Form>
				<h3 className="text-xl">Subscription status</h3>
				{subscriptionStatus ? upperFirst(subscriptionStatus) : 'None'}
				<h3 className="text-xl">Team Color</h3>
				<fetcher.Form
					method="post"
					action={`/teams/${id}/color`}
					className="space-y-3"
					onInput={(event) => {
						fetcher.submit(event.currentTarget)
					}}
				>
					<input type="hidden" name="slug" value={slug} />
					{/* shadcn select box at some point */}
					<select
						name="color"
						className="w-full p-2 border rounded bg-white"
						defaultValue={color}
					>
						<option value="gray">Gray</option>
						<option value="red">Red</option>
						<option value="orange">Orange</option>
						<option value="yellow">Yellow</option>
						<option value="green">Green</option>
						<option value="blue">Blue</option>
						<option value="purple">Purple</option>
						<option value="pink">Pink</option>
					</select>
				</fetcher.Form>
				<h3 className="text-xl">Assist emoji</h3>
				<assistEmojiFetcher.Form
					method="post"
					onChange={(event) => {
						assistEmojiFetcher.submit(event.currentTarget)
					}}
				>
					<select
						name="assistEmoji"
						aria-label="Assist emoji"
						className="w-full p-2 border rounded bg-white"
						defaultValue={team.assistEmoji}
					>
						{assistEmojiOptions.map(({ emoji, label }) => (
							<option key={emoji} value={emoji}>
								{emoji} {label}
							</option>
						))}
					</select>
				</assistEmojiFetcher.Form>
				<h3 className="text-xl">MVP emoji</h3>
				<mvpEmojiFetcher.Form
					method="post"
					onChange={(event) => {
						mvpEmojiFetcher.submit(event.currentTarget)
					}}
				>
					<select
						name="mvpEmoji"
						aria-label="MVP emoji"
						className="w-full p-2 border rounded bg-white"
						defaultValue={team.mvpEmoji}
					>
						{mvpEmojiOptions.map(({ emoji, label }) => (
							<option key={emoji} value={emoji}>
								{emoji} {label}
							</option>
						))}
					</select>
				</mvpEmojiFetcher.Form>
				<h3 className="text-xl">Weather Forecast</h3>
				<weatherFetcher.Form
					method="post"
					action={`/teams/${id}/weather`}
					className="space-y-3"
				>
					<div>
						<label htmlFor="location">Location</label>
						<Input
							type="text"
							name="location"
							id="location"
							value={locationValue}
							onChange={(e) => setLocationValue(e.target.value)}
							placeholder="e.g., San Francisco, CA"
						/>
						<p className="text-sm text-muted-foreground">
							City, state or general area where your team plays
						</p>
						{weatherFetcher.data?.geocodeFailed ? (
							<p className="text-sm text-destructive">
								{`We couldn't find that place on the map, so the forecast won't show. Try a city and region, like "San Francisco, CA".`}
							</p>
						) : null}
					</div>
					<div className="flex items-center space-x-2">
						<Checkbox
							id="nextGameForecast"
							name="nextGameForecast"
							checked={nextGameForecast}
							disabled={!locationValue}
							onCheckedChange={(checked) => {
								setNextGameForecast(checked)
							}}
						/>
						<label
							htmlFor="nextGameForecast"
							className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
						>
							Show weather forecast on next game card (requires location)
						</label>
					</div>
				</weatherFetcher.Form>
				<h3 className="text-xl">RSVPs</h3>
				<rsvpsFetcher.Form method="post">
					<div className="flex items-center space-x-2">
						<Checkbox
							id="showRsvps"
							checked={showRsvps}
							onCheckedChange={(checked) => {
								setShowRsvps(checked === true)
								rsvpsFetcher.submit(
									{ showRsvps: checked === true },
									{ method: 'post' }
								)
							}}
						/>
						<label
							htmlFor="showRsvps"
							className="text-sm font-medium leading-none"
						>
							Show RSVPs on game cards
						</label>
					</div>
					<p className="text-sm text-muted-foreground">
						{`When off, game cards only show who can't make it`}
					</p>
				</rsvpsFetcher.Form>
			</div>
			<fieldset className="space-y-3" disabled={submitting}>
				<h3 className="text-xl">Team Logo</h3>
				<Logo teamId={id} randomCacheBuster={randomCacheBuster} />
				<div className="flex flex-col sm:flex-row w-full gap-1">
					<Form
						method="post"
						action={`/teams/${id}/logo`}
						encType="multipart/form-data"
						className="flex flex-col sm:flex-row gap-1"
						reloadDocument
						onSubmit={() => {
							setRandomCacheBuster(Math.random())
							return true
						}}
					>
						<Input type="file" name="logo" accept="image/*" />
						<Button>Upload logo</Button>
					</Form>
					<fetcher.Form method="delete" action={`/teams/${id}/logo`}>
						<Button variant="destructive">Remove logo</Button>
					</fetcher.Form>
				</div>
			</fieldset>
		</>
	)
}
