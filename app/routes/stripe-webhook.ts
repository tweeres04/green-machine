import { ActionFunctionArgs } from '@remix-run/node'
import { eq } from 'drizzle-orm'
import Stripe from 'stripe'
import invariant from 'tiny-invariant'
import { getDb } from '~/lib/getDb'
import { teamSubscriptions, users } from '~/schema'
import { mixpanelServer } from '~/lib/mixpanel.server'
import { sendCapiEvent } from '~/lib/facebook.server'

invariant(process.env.STRIPE_SECRET_KEY, 'Missing STRIPE_SECRET_KEY in .env')
invariant(
	process.env.STRIPE_ENDPOINT_SECRET,
	'Missing STRIPE_ENDPOINT_SECRET in .env'
)
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
	apiVersion: '2024-10-28.acacia',
})
const endpointSecret = process.env.STRIPE_ENDPOINT_SECRET

async function updateSubscription(subscription: Stripe.Subscription) {
	const teamId = subscription.metadata.team_id

	if (typeof teamId !== 'string') {
		throw new Response('No team id', { status: 400 })
	}

	const stripeCustomerId = subscription.customer

	if (typeof stripeCustomerId !== 'string') {
		throw new Response('No customer id', { status: 400 })
	}

	const db = getDb()

	await db.transaction(async (tx) => {
		const teamSubscriptionValues = {
			stripeSubscriptionId: subscription.id,
			subscriptionStatus: subscription.status,
			cancelAtPeriodEnd: subscription.cancel_at_period_end,
			periodEnd: subscription.current_period_end,
			teamId: Number(teamId),
		}
		const [billingUserId] = await Promise.all([
			billingUserIdFor(tx, Number(teamId), subscription.metadata.user_id),
			tx
				.insert(teamSubscriptions)
				.values(teamSubscriptionValues)
				.onConflictDoUpdate({
					target: teamSubscriptions.stripeSubscriptionId,
					set: teamSubscriptionValues,
				}),
		])

		invariant(billingUserId, 'No team user found')

		await tx
			.update(users)
			.set({
				stripeCustomerId,
			})
			.where(eq(users.id, billingUserId))
	})
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0]

// The customer belongs to whoever paid. Checkout records the buyer in the
// subscription metadata; older subscriptions without it fall back to the team
// owner, then to any admin
async function billingUserIdFor(
	tx: Tx,
	teamId: number,
	metadataUserId: string | undefined
): Promise<number | undefined> {
	const admins = await tx.query.teamsUsers.findMany({
		where: (teamsUsers, { eq }) => eq(teamsUsers.teamId, teamId),
		with: { team: true },
	})

	const buyerId = Number(metadataUserId)
	if (metadataUserId && admins.some((a) => a.userId === buyerId)) {
		return buyerId
	}

	const ownerId = admins[0]?.team?.ownerId
	if (ownerId && admins.some((a) => a.userId === ownerId)) {
		return ownerId
	}

	return admins[0]?.userId
}

async function trackBillingEvent(
	eventName: 'payment failed' | 'renewed' | 'subscription canceled',
	subscription: Stripe.Subscription
) {
	const teamId = Number(subscription.metadata.team_id)
	const userId = Number(subscription.metadata.user_id) || undefined
	mixpanelServer.track(eventName, {
		distinct_id: userId ?? `team-${teamId}`,
		'team id': teamId,
		'subscription id': subscription.id,
		'subscription status': subscription.status,
		ip: 0,
	})
}

async function trackNewSubscription(
	teamId: string,
	subscription: Stripe.Subscription,
	session: Stripe.Checkout.Session
) {
	const db = getDb()
	const teamUser = await db.query.teamsUsers.findFirst({
		where: (teamsUsers, { eq }) => eq(teamsUsers.teamId, Number(teamId)),
		with: {
			team: true,
			user: true,
		},
	})

	if (!teamUser?.team) {
		throw new Error('Error tracking new subscription. Team or user not found')
	}

	const amount = session.amount_total ? session.amount_total / 100 : 0

	mixpanelServer.track('New subscription', {
		distinct_id: teamUser.userId,
		'team id': teamId,
		'team name': teamUser.team.name,
		'subscription status': subscription.status,
		'subscription id': subscription.id,
		amount,
		currency: session.currency,
		ip: 0,
	})

	// No request passed: this fires from the Stripe webhook, so the request is
	// Stripe's server, not the customer's browser. Match on email + external_id.
	await sendCapiEvent({
		eventName: 'Purchase',
		eventId: subscription.id,
		user: teamUser.user,
		customData: {
			value: amount,
			currency: session.currency?.toUpperCase() ?? 'USD',
			team_id: teamId,
			subscription_id: subscription.id,
		},
	})
}

export async function action({ request }: ActionFunctionArgs) {
	const body = await request.text()
	const signature = request.headers.get('stripe-signature')

	if (typeof signature !== 'string') {
		throw new Response('Invalid signature', { status: 400 })
	}

	let event: Stripe.Event
	try {
		event = await stripe.webhooks.constructEvent(
			body,
			signature,
			endpointSecret
		)
	} catch (err) {
		if (err instanceof Error) {
			throw new Response(err.message, { status: 500 })
		}
		throw err
	}

	if (event.type === 'checkout.session.completed') {
		const session = event.data.object as Stripe.Checkout.Session

		const lineItemResponse = await stripe.checkout.sessions.listLineItems(
			session.id
		)

		if (
			lineItemResponse.data[0]?.price?.product !==
			process.env.STRIPE_TEAMSTATS_PRODUCT_ID
		) {
			return new Response() // Not a TeamStats product
		}

		if (typeof session.subscription !== 'string') {
			throw new Response('No subscription id', { status: 400 })
		}
		const subscription = await stripe.subscriptions.retrieve(
			session.subscription
		)

		await updateSubscription(subscription)

		trackNewSubscription(
			subscription.metadata.team_id,
			subscription,
			session
		).catch(console.error) // Basic error handling - log to sentry at some point

		return new Response()
	}

	if (
		event.type === 'invoice.paid' ||
		event.type === 'invoice.payment_failed'
	) {
		const invoice = event.data.object as Stripe.Invoice

		if (
			invoice.lines.data[0]?.price?.product !==
			process.env.STRIPE_TEAMSTATS_PRODUCT_ID
		) {
			return new Response() // Not a TeamStats product
		}

		if (typeof invoice.subscription !== 'string') {
			throw new Response('No subscription id', { status: 400 })
		}
		const subscription = await stripe.subscriptions.retrieve(
			invoice.subscription
		)

		await updateSubscription(subscription)

		if (event.type === 'invoice.payment_failed') {
			trackBillingEvent('payment failed', subscription)
		} else if (invoice.billing_reason === 'subscription_cycle') {
			trackBillingEvent('renewed', subscription)
		}

		return new Response()
	}

	if (
		event.type === 'customer.subscription.deleted' ||
		event.type === 'customer.subscription.updated'
	) {
		const subscription = event.data.object as Stripe.Subscription

		if (
			subscription.items.data[0]?.price?.product !==
			process.env.STRIPE_TEAMSTATS_PRODUCT_ID
		) {
			return new Response() // Not a TeamStats product
		}

		await updateSubscription(subscription)

		if (event.type === 'customer.subscription.deleted') {
			trackBillingEvent('subscription canceled', subscription)
		}

		return new Response()
	}

	return new Response()
}
