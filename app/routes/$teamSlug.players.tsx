import type {
	LoaderFunctionArgs,
	MetaArgs,
	MetaFunction,
} from '@remix-run/node'
import { Link, useFetcher, useLoaderData } from '@remix-run/react'
import { Input } from '~/components/ui/input'
import { Button } from '~/components/ui/button'

import { getDb } from '~/lib/getDb'
import { ReactNode, useEffect, useRef, useState } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '~/components/ui/avatar'
import invariant from 'tiny-invariant'
import { Player, teams, type Team } from '~/schema'
import Nav from '~/components/ui/nav'
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from '~/components/ui/dialog'
import { authenticator, hasAccessToTeam } from '~/lib/auth.server'
import { slugEquals } from '~/lib/team-slug.server'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import More from '~/components/ui/icons/more'
import { CircleCheck, LoaderCircle, Trophy, UserPlus } from 'lucide-react'
import { captureException } from '@sentry/remix'
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from '~/components/ui/popover'
import { Alert, AlertDescription } from '~/components/ui/alert'
import type { action as addPlayerAction } from './teams.$teamId.players'

export const meta: MetaFunction = ({ data }: MetaArgs) => {
	const {
		team: { name, slug },
	} = data as { team: Team }

	const title = `Players - ${name} - TeamStats`
	const description = `Players - ${name}.`
	const url = `https://teamstats.tweeres.com/${slug}/players`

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

	const teamIdQuery = db
		.select({ id: teams.id })
		.from(teams)
		.where(slugEquals(teamSlug))

	const [team, user, admins] = await Promise.all([
		db.query.teams.findFirst({
			where: () => slugEquals(teamSlug),
			with: {
				players: {
					with: {
						statEntries: true,
						userInvites: true,
					},
					orderBy: (players, { asc }) => [asc(players.name)],
				},
				subscription: true,
			},
		}),
		authenticator.isAuthenticated(request),
		db.query.teamsUsers.findMany({
			where: (teamsUsers, { eq }) => eq(teamsUsers.teamId, teamIdQuery),
		}),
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

	const adminUserIds = admins.map((a) => a.userId)

	return { team, adminUserIds, userId: user.id }
}

export default function EditTeam() {
	const { team, adminUserIds, userId } = useLoaderData<typeof loader>()
	const { id, players } = team
	const nameInputRef = useRef<HTMLInputElement>(null)
	const fetcher = useFetcher()
	const addPlayerFetcher = useFetcher<typeof addPlayerAction>()
	// Lives in state (not read straight off fetcher.data) so closing the
	// dialog clears it and it doesn't greet you again next time you open it
	const [addedPlayerName, setAddedPlayerName] = useState<string | null>(null)
	const [newPlayerName, setNewPlayerName] = useState('')

	const [changeImageDialog, setChangeImageDialog] = useState<Player | null>(
		null
	)
	const imageFetcher = useFetcher()
	const imageSaving = imageFetcher.state !== 'idle'
	const [imageError, setImageError] = useState<string | null>(null)

	useEffect(() => {
		if (imageFetcher.state === 'idle' && imageFetcher.data !== undefined) {
			setChangeImageDialog(null)
		}
	}, [imageFetcher.state, imageFetcher.data])

	const [{ title, description, body }, setMenuDialogState] = useState<{
		title: string | null
		description: string | null
		body: ReactNode | null
	}>({
		title: null,
		description: null,
		body: null,
	})

	const saving = fetcher.state !== 'idle'

	useEffect(() => {
		if (fetcher.state === 'loading') {
			setMenuDialogState({
				title: null,
				description: null,
				body: null,
			})
		}
	}, [fetcher.state])

	const menuDialogIsOpen = Boolean(title && body)

	const userIsLinkedToTeam = players.some((p) =>
		p.userInvites.some((ui) => ui.userId === userId && ui.acceptedAt)
	)

	// New teams start with the creator on the roster, so wait for someone
	// else before pointing back to the leaderboard. Gone once stats exist,
	// since by then they've found where stats go
	const showAddStatsNudge =
		players.some(
			(p) => !p.userInvites.some((ui) => ui.userId === userId && ui.acceptedAt)
		) && players.every((p) => p.statEntries.length === 0)

	// Clear the add player form after each save, confirm who was added,
	// and put the cursor back in the name field for the next player
	useEffect(() => {
		if (
			addPlayerFetcher.state === 'idle' &&
			addPlayerFetcher.data !== undefined
		) {
			setAddedPlayerName(addPlayerFetcher.data.name)
			setNewPlayerName('')
			nameInputRef.current?.focus()
		}
	}, [addPlayerFetcher.state, addPlayerFetcher.data])

	return (
		<>
			<Nav title="Players" team={team} />
			<div className="flex flex-col sm:flex-row-reverse">
				<Dialog
					onOpenChange={(open) => {
						if (!open) {
							setAddedPlayerName(null)
							setNewPlayerName('')
						}
					}}
				>
					<DialogTrigger asChild>
						<Button className="w-full sm:w-auto">
							<UserPlus />
							Add player
						</Button>
					</DialogTrigger>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>Add player</DialogTitle>
						</DialogHeader>
						{addedPlayerName ? (
							<Alert>
								<CircleCheck className="size-4" />
								<AlertDescription>
									{addedPlayerName} has been added to the team
								</AlertDescription>
							</Alert>
						) : null}
						<addPlayerFetcher.Form
							method="post"
							action={`/teams/${id}/players`}
							className="space-y-3"
						>
							<div>
								<label htmlFor="name_input">Name</label>
								<Input
									name="name"
									id="name_input"
									ref={nameInputRef}
									value={newPlayerName}
									onChange={(e) => setNewPlayerName(e.target.value)}
								/>
							</div>
							<DialogFooter>
								<DialogClose asChild>
									<Button variant="secondary" type="button">
										Close
									</Button>
								</DialogClose>
								<Button type="submit" disabled={newPlayerName.trim() === ''}>
									Save
								</Button>
							</DialogFooter>
						</addPlayerFetcher.Form>
					</DialogContent>
				</Dialog>
			</div>
			{showAddStatsNudge ? (
				<Alert>
					<AlertDescription className="space-y-3">
						<p className="font-semibold">
							You've got players! Head back to the leaderboard to add stats.
						</p>
						<Button asChild variant="secondary">
							<Link to={`/${team.slug}`}>
								<Trophy />
								Back to leaderboard
							</Link>
						</Button>
					</AlertDescription>
				</Alert>
			) : null}
			{players.length === 0 ? (
				<p>
					No players yet. Add your first player to get the leaderboard going.
				</p>
			) : null}
			<ul className="space-y-2">
				{players.map((p) => {
					const goalCount = p.statEntries.filter(
						(s) => s.type === 'goal'
					).length
					const assistCount = p.statEntries.filter(
						(s) => s.type === 'assist'
					).length
					const linkedUserId = p.userInvites.find(
						(ui) => ui.acceptedAt && ui.userId
					)?.userId
					const isAdmin =
						linkedUserId != null && adminUserIds.includes(linkedUserId)
					const adminLocked =
						linkedUserId === team.ownerId || linkedUserId === userId
					return (
						<li className="flex items-center gap-3" key={p.id}>
							<Popover>
								<PopoverTrigger>
									<Avatar>
										<AvatarImage
											src={`https://files.tweeres.com/teamstats/players/${
												p.id
											}/image${
												p.imageUpdatedAt
													? `?v=${encodeURIComponent(p.imageUpdatedAt)}`
													: ''
											}`}
											className="object-cover"
										/>
										<AvatarFallback>{p.name[0]}</AvatarFallback>
									</Avatar>
								</PopoverTrigger>
								<PopoverContent>
									<Link
										to={`/${team.slug}/players/${p.id}`}
										className="hover:underline"
									>
										{p.name}
									</Link>
								</PopoverContent>
							</Popover>
							<Link
								to={`/${team.slug}/players/${p.id}`}
								className="grow hover:underline hidden sm:block"
							>
								{p.name}
							</Link>
							<div className="grow sm:hidden" />
							<Link
								to={`/${team.slug}/players/${p.id}`}
								className="text-2xl hover:underline"
							>
								{p.statEntries.length === 0
									? '-'
									: `${goalCount}G ${assistCount}A`}
							</Link>
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button size="icon" variant="secondary">
										<More />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent>
									<DropdownMenuItem
										onClick={() => {
											setMenuDialogState(() => ({
												title: 'Edit name',
												description: null,
												body: (
													<fetcher.Form
														method="put"
														action={`/players/${p.id}`}
													>
														<fieldset disabled={saving} className="space-y-3">
															<div>
																<label htmlFor="name_input">Name</label>
																<Input
																	id="name_input"
																	required
																	name="name"
																	defaultValue={p.name}
																/>
															</div>
															<DialogFooter>
																<DialogClose asChild>
																	<Button variant="secondary" type="button">
																		Cancel
																	</Button>
																</DialogClose>
																<Button type="submit">Save</Button>
															</DialogFooter>
														</fieldset>
													</fetcher.Form>
												),
											}))
										}}
									>
										Edit name
									</DropdownMenuItem>
									<DropdownMenuItem
										onClick={() => {
											setChangeImageDialog(p)
										}}
									>
										Change image
									</DropdownMenuItem>
									{p.userInvites.length > 0 ? (
										<DropdownMenuItem disabled>
											{p.userInvites.some((ui) => ui.acceptedAt) ? (
												<>Invite accepted</>
											) : (
												<>Invite sent</>
											)}
										</DropdownMenuItem>
									) : (
										<DropdownMenuItem
											onClick={() => {
												setMenuDialogState(() => ({
													title: `Send invite to ${p.name}`,
													description: null,
													body: (
														<fetcher.Form
															method="post"
															action={`/players/${p.id}/invite`}
														>
															<fieldset disabled={saving} className="space-y-3">
																<div>
																	<label htmlFor="email_input">Email</label>
																	<Input
																		id="email_input"
																		required
																		name="email"
																	/>
																</div>
																<DialogFooter>
																	<DialogClose asChild>
																		<Button variant="secondary" type="button">
																			Cancel
																		</Button>
																	</DialogClose>
																	<Button type="submit">Send</Button>
																</DialogFooter>
															</fieldset>
														</fetcher.Form>
													),
												}))
											}}
										>
											Send invite
										</DropdownMenuItem>
									)}
									{!userIsLinkedToTeam &&
									!p.userInvites.some((ui) => ui.acceptedAt) ? (
										<DropdownMenuItem
											onClick={() => {
												fetcher.submit(null, {
													method: 'post',
													action: `/players/${p.id}/claim`,
												})
											}}
										>
											This is me
										</DropdownMenuItem>
									) : null}
									{linkedUserId != null ? (
										isAdmin ? (
											<DropdownMenuItem
												disabled={adminLocked}
												onClick={() => {
													fetcher.submit(
														{ userId: String(linkedUserId) },
														{
															method: 'delete',
															action: `/teams/${id}/admins`,
														}
													)
												}}
											>
												{adminLocked ? 'Admin' : 'Remove admin'}
											</DropdownMenuItem>
										) : (
											<DropdownMenuItem
												onClick={() => {
													fetcher.submit(
														{ userId: String(linkedUserId) },
														{
															method: 'post',
															action: `/teams/${id}/admins`,
														}
													)
												}}
											>
												Make admin
											</DropdownMenuItem>
										)
									) : null}
									<DropdownMenuItem
										onClick={() => {
											setMenuDialogState(() => ({
												title: 'Are you sure?',
												description: 'This action cannot be undone.',
												body: (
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
																	action: `/players/${p.id}/destroy`,
																})
															}}
														>
															Remove
														</Button>
													</DialogFooter>
												),
											}))
										}}
									>
										Remove player
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</li>
					)
				})}
			</ul>
			<Dialog
				open={menuDialogIsOpen}
				onOpenChange={(value) => {
					if (!value) {
						setMenuDialogState({
							title: null,
							description: null,
							body: null,
						})
					}
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
						{description ? (
							<DialogDescription>{description}</DialogDescription>
						) : null}
					</DialogHeader>
					{body}
				</DialogContent>
			</Dialog>
			<Dialog
				open={Boolean(changeImageDialog)}
				onOpenChange={(value) => {
					if (!value) {
						setChangeImageDialog(null)
						setImageError(null)
					}
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Change image</DialogTitle>
						{changeImageDialog ? (
							<imageFetcher.Form
								method="post"
								action={`/players/${changeImageDialog.id}/image`}
								className="space-y-3"
								encType="multipart/form-data"
							>
								<fieldset disabled={imageSaving} className="space-y-3">
									<Input
										type="file"
										accept="image/*"
										name="name"
										id="image_input"
										onChange={async (e) => {
											setImageError(null)

											const file = e.currentTarget.files?.[0]

											if (!file) {
												return
											}

											// iOS hands back photos it cannot always read, when the
											// original only lives in iCloud
											try {
												await file.slice(0, 1).arrayBuffer()
											} catch (error) {
												// Report it either way. A photo stranded in iCloud
												// is the likely cause, but swallowing this would
												// hide anything else that broke the read
												captureException(error)
												setImageError(
													`We couldn't read that photo. If it lives in iCloud, open it in Photos first, then try again.`
												)
											}
										}}
									/>
									{imageError ? (
										<p className="text-sm text-destructive">{imageError}</p>
									) : null}
									<DialogFooter className="flex-col sm:flex-row">
										<DialogClose>
											<Button variant="secondary" type="button">
												Cancel
											</Button>
										</DialogClose>
										<Button type="submit" disabled={Boolean(imageError)}>
											{imageSaving ? (
												<>
													Saving
													<LoaderCircle className="size-4 animate-spin" />
												</>
											) : (
												'Save'
											)}
										</Button>
									</DialogFooter>
								</fieldset>
							</imageFetcher.Form>
						) : null}
					</DialogHeader>
				</DialogContent>
			</Dialog>
		</>
	)
}
