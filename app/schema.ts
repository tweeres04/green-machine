import { relations } from 'drizzle-orm'
import {
	sqliteTable,
	integer,
	text,
	real,
	index,
	uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import { createInsertSchema } from 'drizzle-zod'
import { z } from 'zod'

import Stripe from 'stripe'

export const teams = sqliteTable('teams', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	slug: text('slug').notNull().unique(),
	// The owner is always an admin and can't be demoted
	ownerId: integer('owner_id'),
	color: text('color').notNull().default('gray'),
	location: text('location'),
	// Geocoded from location so weather lookups skip Nominatim at request time
	latitude: real('latitude'),
	longitude: real('longitude'),
	countryCode: text('country_code'),
	nextGameForecast: integer('next_game_forecast', { mode: 'boolean' })
		.notNull()
		.default(false),
	// Off hides attendance counts on game cards, showing only who's out
	showRsvps: integer('show_rsvps', { mode: 'boolean' }).notNull().default(true),
	// One of assistEmojiOptions / mvpEmojiOptions in ~/lib/stat-types
	assistEmoji: text('assist_emoji').notNull().default('🎯'),
	mvpEmoji: text('mvp_emoji').notNull().default('⭐'),
	// Whether a logo is uploaded, so share images skip the file server for
	// teams without one. Null means unknown (teams from before this column);
	// the first share image finds out and fills it in
	hasLogo: integer('has_logo', { mode: 'boolean' }).default(false),
})

export type Team = typeof teams.$inferSelect

export const teamRelations = relations(teams, ({ many }) => ({
	players: many(players),
	games: many(games),
	teamsUsers: many(teamsUsers),
	subscriptions: many(teamSubscriptions),
	seasons: many(seasons),
	userInviteRequests: many(userInviteRequests),
}))

export const weatherForecasts = sqliteTable(
	'weather_forecasts',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		gameId: integer('game_id'),
		forecastData: text('forecast_data').notNull(), // JSON string
		createdAt: text('created_at').notNull(),
	},
	(table) => ({
		gameIdIdx: index('weather_forecasts_game_id_idx').on(table.gameId),
		createdAtIdx: index('weather_forecasts_created_at_idx').on(table.gameId),
	})
)

export type WeatherForecast = typeof weatherForecasts.$inferSelect

export const weatherForecastsRelations = relations(
	weatherForecasts,
	({ one }) => ({
		game: one(games, {
			fields: [weatherForecasts.gameId],
			references: [games.id],
		}),
	})
)

export const teamSubscriptions = sqliteTable(
	'team_subscriptions',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		stripeSubscriptionId: text('stripe_subscription_id').notNull().unique(),
		subscriptionStatus: text('subscription_status')
			.$type<Stripe.Subscription.Status>()
			.notNull(),
		periodEnd: integer('period_end').notNull(),
		cancelAtPeriodEnd: integer('cancel_at_period_end', {
			mode: 'boolean',
		}).notNull(),
		teamId: integer('team_id').notNull(),
	},
	(table) => ({
		teamIdIdx: index('team_subscriptions_team_id_idx').on(table.teamId),
	})
)

export type TeamSubscription = typeof teamSubscriptions.$inferSelect

export const teamSubscriptionsRelations = relations(
	teamSubscriptions,
	({ one }) => ({
		team: one(teams, {
			fields: [teamSubscriptions.teamId],
			references: [teams.id],
		}),
	})
)

export const players = sqliteTable(
	'players',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		teamId: integer('team_id').notNull(),
		name: text('name').notNull(),
		// Bumped on photo upload; cache-busts the image URL, which never changes
		imageUpdatedAt: text('image_updated_at'),
	},
	(table) => ({
		teamIdIdx: index('players_team_id_idx').on(table.teamId),
	})
)

export type Player = typeof players.$inferSelect

export const playersRelations = relations(players, ({ many, one }) => ({
	statEntries: many(statEntries),
	team: one(teams, {
		fields: [players.teamId],
		references: [teams.id],
	}),
	userInvites: many(userInvites),
	rsvps: many(rsvps),
}))

export const userInvites = sqliteTable(
	'user_invites',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		userId: integer('user_id'),
		email: text('email').notNull(),
		playerId: integer('player_id').notNull(),
		createdAt: text('created_at').notNull(),
		acceptedAt: text('accepted_at'),
		token: text('token').notNull(),
		inviterId: integer('inviter_id').notNull(),
	},
	(table) => ({
		idIdx: index('user_invites_id_idx').on(table.id), // TODO: I think this is unnecessary because there's a pk on this field
		userIdIdx: index('user_invites_user_id_idx').on(table.userId),
		playerIdIdx: index('user_invites_player_id_idx').on(table.playerId),
		inviterIdIdx: index('user_invites_inviter_id_idx').on(table.inviterId),
	})
)

export const userInvitesRelations = relations(userInvites, ({ one }) => ({
	player: one(players, {
		fields: [userInvites.playerId],
		references: [players.id],
	}),
	inviter: one(users, {
		fields: [userInvites.inviterId],
		references: [users.id],
		relationName: 'sent_invites',
	}),
	user: one(users, {
		fields: [userInvites.userId],
		references: [users.id],
		relationName: 'received_invites',
	}),
}))

export const userInviteRequests = sqliteTable(
	'user_invite_requests',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		userId: integer('user_id').notNull(),
		teamId: integer('team_id').notNull(),
		token: text('token').notNull(), // We probably don't need a token since the admin will be logged in
		createdAt: text('created_at').notNull(),
		acceptedAt: text('accepted_at'),
	},
	(table) => ({
		userIdIdx: index('user_invite_requests_user_id_idx').on(table.userId),
		teamIdIdx: index('user_invite_requests_team_id_idx').on(table.teamId),
	})
)

export const userInviteRequestsRelations = relations(
	userInviteRequests,
	({ one }) => ({
		user: one(users, {
			fields: [userInviteRequests.userId],
			references: [users.id],
		}),
		team: one(teams, {
			fields: [userInviteRequests.teamId],
			references: [teams.id],
		}),
	})
)

export const games = sqliteTable(
	'games',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		teamId: integer('team_id').notNull(),
		opponent: text('opponent'),
		timestamp: text('timestamp'),
		location: text('location'),
		cancelledAt: text('cancelled_at'),
	},
	(table) => ({
		teamIdIdx: index('games_team_id_idx').on(table.teamId),
	})
)

export type Game = typeof games.$inferSelect

export const gamesRelations = relations(games, ({ one, many }) => ({
	team: one(teams, {
		fields: [games.teamId],
		references: [teams.id],
	}),
	rsvps: many(rsvps),
	statEntries: many(statEntries),
}))

const statSchema = z.enum(['goal', 'assist', 'mvp', 'clean_sheet'])
type Stat = z.infer<typeof statSchema>

export const statEntries = sqliteTable(
	'stat_entries',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		playerId: integer('player_id').notNull(),
		timestamp: text('timestamp').notNull(),
		type: text('type').$type<Stat>().notNull(),
		gameId: integer('game_id'),
	},
	(table) => ({
		playerIdIdx: index('player_id_idx').on(table.playerId),
		gameIdIdx: index('game_id_idx').on(table.gameId),
	})
)

export const statEntriesRelations = relations(statEntries, ({ one }) => ({
	player: one(players, {
		fields: [statEntries.playerId],
		references: [players.id],
	}),
	game: one(games, {
		fields: [statEntries.gameId],
		references: [games.id],
	}),
}))

export type StatEntry = typeof statEntries.$inferSelect
export const statEntrySchema = createInsertSchema(statEntries, {
	timestamp: (schema) =>
		schema.timestamp.datetime({
			offset: true,
		}),
	type: statSchema,
})

export const users = sqliteTable('users', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	email: text('email').notNull().unique(),
	// Null for accounts created with Google sign in
	password: text('password'),
	name: text('name').notNull(),
	stripeCustomerId: text('stripe_customer_id'),
})

export const userRelations = relations(users, ({ many }) => ({
	teamsUsers: many(teamsUsers),
	sentInvites: many(userInvites, { relationName: 'sent_invites' }),
	receivedInvites: many(userInvites, { relationName: 'received_invites' }),
}))

export type User = Omit<typeof users.$inferSelect, 'password'>

export const teamsUsers = sqliteTable(
	'users_teams',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		userId: integer('user_id').notNull(),
		teamId: integer('team_id').notNull(),
	},
	(table) => ({
		userIdIdx: index('users_teams_user_id_idx').on(table.userId),
		teamIdIdx: index('users_teams_team_id_idx').on(table.teamId),
	})
)

export const usersTeamsRelations = relations(teamsUsers, ({ one }) => ({
	user: one(users, {
		fields: [teamsUsers.userId],
		references: [users.id],
	}),
	team: one(teams, {
		fields: [teamsUsers.teamId],
		references: [teams.id],
	}),
}))

type Rsvp = 'yes' | 'no'

export const rsvps = sqliteTable(
	'rsvps',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		playerId: integer('player_id').notNull(),
		gameId: integer('game_id').notNull(),
		rsvp: text('rsvp').$type<Rsvp>().notNull(),
	},
	(table) => ({
		idIdx: index('rsvps_id_idx').on(table.id),
		playerIdIdx: index('rsvps_player_id_idx').on(table.playerId),
		gameIdIdx: index('rsvps_game_id_idx').on(table.gameId),
	})
)

export const rsvpsRelations = relations(rsvps, ({ one }) => ({
	player: one(players, {
		fields: [rsvps.playerId],
		references: [players.id],
	}),
	game: one(games, {
		fields: [rsvps.gameId],
		references: [games.id],
	}),
}))

export const seasons = sqliteTable('seasons', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	startDate: text('start_date').notNull(),
	endDate: text('end_date').notNull(),
	teamId: integer('team_id').notNull(),
})

export const seasonsRelations = relations(seasons, ({ one }) => ({
	team: one(teams, {
		fields: [seasons.teamId],
		references: [teams.id],
	}),
}))

export type Season = typeof seasons.$inferSelect

// Games that used one of an unpaid team's free slots. Kept separately from
// stat_entries so deleting a game's stats doesn't hand the slot back
export const freeGameUses = sqliteTable(
	'free_game_uses',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		teamId: integer('team_id').notNull(),
		gameId: integer('game_id').notNull(),
		createdAt: text('created_at').notNull(),
	},
	(table) => ({
		teamGameIdx: uniqueIndex('free_game_uses_team_game_idx').on(
			table.teamId,
			table.gameId
		),
	})
)

export type FreeGameUse = typeof freeGameUses.$inferSelect

// One row per lifecycle email sent. The unique index is what makes the daily
// job safe to run twice: the row is claimed before the email goes out
export const lifecycleEmails = sqliteTable(
	'lifecycle_emails',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		teamId: integer('team_id').notNull(),
		kind: text('kind')
			.$type<'paywall' | 'renewal' | 'payment_failed' | 'winback'>()
			.notNull(),
		// Distinguishes repeat sends of the same kind, e.g. one renewal
		// reminder per billing period
		key: text('key').notNull(),
		sentAt: text('sent_at').notNull(),
	},
	(table) => ({
		teamKindKeyIdx: uniqueIndex('lifecycle_emails_team_kind_key_idx').on(
			table.teamId,
			table.kind,
			table.key
		),
	})
)
