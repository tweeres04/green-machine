import { LoaderFunctionArgs } from '@remix-run/node'
import { Link } from '@remix-run/react'
import { Button } from '~/components/ui/button'
import Nav from '~/components/ui/nav'
import { authenticator } from '~/lib/auth.server'
import { mixpanelServer } from '~/lib/mixpanel.server'

export async function loader({ request }: LoaderFunctionArgs) {
	const user = await authenticator.isAuthenticated(request)
	const teamId = new URL(request.url).searchParams.get('team_id')

	if (user) {
		mixpanelServer.track('checkout canceled', {
			distinct_id: user.id,
			'team id': teamId ? Number(teamId) : undefined,
		})
	}

	return null
}

export default function Canceled() {
	return (
		<>
			<Nav title="TeamStats" />
			<h1>No problem!</h1>
			<p>Your team is still set up with 3 free games. You can subscribe anytime to track unlimited games.</p>
			<Button asChild>
				<Link to="/">Back to my teams</Link>
			</Button>
		</>
	)
}
