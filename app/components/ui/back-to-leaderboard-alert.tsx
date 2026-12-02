import { Link } from '@remix-run/react'
import { Trophy } from 'lucide-react'
import { ReactNode } from 'react'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'

// Stats only get added from the leaderboard, so setup screens point people
// back there once they've done enough to need it
export function BackToLeaderboardAlert({
	teamSlug,
	children,
}: {
	teamSlug: string
	children: ReactNode
}) {
	return (
		<Alert>
			<AlertDescription className="space-y-3">
				<p className="font-semibold">{children}</p>
				<Button asChild variant="secondary">
					<Link to={`/${teamSlug}`}>
						<Trophy />
						Back to leaderboard
					</Link>
				</Button>
			</AlertDescription>
		</Alert>
	)
}
