import { Link } from '@remix-run/react'
import { UserPlus } from 'lucide-react'
import { ReactNode, useEffect, useState, useSyncExternalStore } from 'react'
import mixpanel from 'mixpanel-browser'
import { IosAddToHomeScreenSteps } from '~/components/ui/add-to-home-screen-card'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '~/components/ui/dialog'
import {
	getInstallPrompt,
	subscribeToInstallPrompt,
} from '~/lib/install-prompt'

// A status marker, not a control. People kept clicking it, so the click
// passes through to the row's action instead of dead-ending
function ChecklistMarker({ done }: { done: boolean }) {
	return (
		<Checkbox
			checked={done}
			tabIndex={-1}
			aria-hidden
			className="mt-1 pointer-events-none"
		/>
	)
}

function ChecklistItem({
	done,
	to,
	children,
}: {
	done: boolean
	to?: string
	children: ReactNode
}) {
	const content = (
		<>
			<ChecklistMarker done={done} />
			<span>{children}</span>
		</>
	)

	return (
		<li className={done ? 'opacity-40' : undefined}>
			{to ? (
				<Link to={to} className="flex items-start gap-2">
					{content}
				</Link>
			) : (
				<div className="flex items-start gap-2">{content}</div>
			)}
		</li>
	)
}

// For rows whose action is a click rather than a link
export function ChecklistButtonItem({
	done,
	onClick,
	label,
	note,
}: {
	done: boolean
	onClick: () => void
	label: string
	note: string
}) {
	return (
		<li className={done ? 'opacity-40' : undefined}>
			{/* The button stretches over the whole row, since the checkbox is a
			    button too and can't sit inside another one */}
			<div className="relative flex items-start gap-2">
				<ChecklistMarker done={done} />
				<span>
					<button
						type="button"
						className="underline text-left after:absolute after:inset-0"
						onClick={onClick}
					>
						{label}
					</button>{' '}
					{note}
				</span>
			</div>
		</li>
	)
}

function HomeScreenChecklistItem() {
	const installPrompt = useSyncExternalStore(
		subscribeToInstallPrompt,
		getInstallPrompt,
		() => null
	)
	// Standalone and user agent checks are client-only, so they wait for an
	// effect to avoid a hydration mismatch. Until then the item renders nothing
	const [environment, setEnvironment] = useState<{
		isIos: boolean
		standalone: boolean
	} | null>(null)
	const [promptOutcome, setPromptOutcome] = useState<
		'accepted' | 'dismissed' | null
	>(null)
	const [iosStepsOpen, setIosStepsOpen] = useState(false)

	useEffect(() => {
		setEnvironment({
			isIos: /iPad|iPhone|iPod/.test(navigator.userAgent),
			standalone: window.matchMedia('(display-mode: standalone)').matches,
		})
	}, [])

	if (!environment) {
		return null
	}

	const note = '(optional, one tap access to your stats)'

	// Done only shows where we can tell: opened from the home screen, or just
	// accepted the prompt. iOS Safari can't tell, so it stays unchecked there
	if (environment.standalone || promptOutcome === 'accepted') {
		return (
			<ChecklistItem done>
				Add TeamStats to your home screen {note}
			</ChecklistItem>
		)
	}

	// Desktop and browsers without an install prompt can't add it, and a
	// declined prompt can't be shown again this visit
	if ((!installPrompt && !environment.isIos) || promptOutcome === 'dismissed') {
		return null
	}

	return (
		<Dialog open={iosStepsOpen} onOpenChange={setIosStepsOpen}>
			<ChecklistButtonItem
				done={false}
				onClick={() => {
					if (installPrompt) {
						installPrompt.prompt()
						installPrompt.userChoice.then(({ outcome }) => {
							mixpanel.track('click add to home screen', {
								outcome,
								source: 'setup checklist',
							})
							setPromptOutcome(outcome)
						})
					} else {
						setIosStepsOpen(true)
					}
				}}
				label="Add TeamStats to your home screen"
				note={note}
			/>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Add TeamStats to your home screen</DialogTitle>
				</DialogHeader>
				<IosAddToHomeScreenSteps />
				<DialogFooter>
					<DialogClose asChild>
						<Button>Got it</Button>
					</DialogClose>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

// Centered on getting stats from the most recent game in, then the next
// game on the schedule. The leaderboard decides when it goes away
export function SetupChecklist({
	teamSlug,
	hasTeammates,
	userIsPlayer,
	hasFutureGame,
	hasCustomizedSettings,
	addStatsItem,
}: {
	teamSlug: string
	hasTeammates: boolean
	userIsPlayer: boolean
	hasFutureGame: boolean
	hasCustomizedSettings: boolean
	// The add stats dialog lives in the leaderboard route, so it passes in
	// the row that opens it
	addStatsItem: ReactNode
}) {
	// A creator who added themselves can already track their own stats, so
	// the ask shifts to rounding out the roster
	const addPlayersLabel = userIsPlayer
		? 'Add your teammates'
		: 'Add your players'

	return (
		<div className="space-y-3">
			<h2 className="text-2xl">Get your team set up</h2>
			<ul className="space-y-2">
				<ChecklistItem done={hasTeammates} to={`/${teamSlug}/players`}>
					<span className="underline">{addPlayersLabel}</span>
				</ChecklistItem>
				{addStatsItem}
				<ChecklistItem done={hasFutureGame} to={`/${teamSlug}/games`}>
					<span className="underline">
						Add your next game or import your schedule
					</span>{' '}
					(shows your next game here with the weather)
				</ChecklistItem>
				<ChecklistItem
					done={hasCustomizedSettings}
					to={`/${teamSlug}/settings`}
				>
					<span className="underline">
						Pick your color and location in settings
					</span>{' '}
					(optional, location adds weather to your games)
				</ChecklistItem>
				<HomeScreenChecklistItem />
			</ul>
			{hasTeammates ? null : (
				<Button asChild>
					<Link to={`/${teamSlug}/players`}>
						<UserPlus />
						{addPlayersLabel}
					</Link>
				</Button>
			)}
		</div>
	)
}
