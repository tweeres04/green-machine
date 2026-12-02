import { Link } from '@remix-run/react'
import { UserPlus } from 'lucide-react'
import { ReactNode } from 'react'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'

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
			{/* A status marker, not a control. People kept clicking it, so the
			    click passes through to the row's link instead of dead-ending */}
			<Checkbox
				checked={done}
				tabIndex={-1}
				aria-hidden
				className="mt-1 pointer-events-none"
			/>
			<span className={done ? 'line-through opacity-70' : undefined}>
				{children}
			</span>
		</>
	)

	return (
		<li>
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

// Shows until the first stats are logged, then TrialStatus takes over that
// spot. The last item is the exit condition, so it's never seen checked
export function SetupChecklist({
	teamSlug,
	hasTeammates,
	userIsPlayer,
	hasFutureGame,
	hasCustomizedSettings,
}: {
	teamSlug: string
	hasTeammates: boolean
	userIsPlayer: boolean
	hasFutureGame: boolean
	hasCustomizedSettings: boolean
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
				<ChecklistItem done={hasFutureGame} to={`/${teamSlug}/games`}>
					<span className="underline">
						Add your next game or import your schedule
					</span>{' '}
					(optional, shows your next game with the weather)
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
				<ChecklistItem done={false}>
					Add goals and assists after your first game
				</ChecklistItem>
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
