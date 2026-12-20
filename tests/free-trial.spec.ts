import { test, expect, type Page } from '@playwright/test'

// One team walks through the free trial, so the steps share a page and run
// in order: each builds on the data the one before it saved
test.describe.configure({ mode: 'serial' })

test.describe('Free Trial', () => {
	const timestamp = Date.now()
	const email = `test-${timestamp}@example.com`
	const password = 'testpassword123'
	const teamName = `Test Team ${timestamp}`
	const teamSlug = `test-team-${timestamp}`

	let page: Page

	test.beforeAll(async ({ browser }) => {
		page = await browser.newPage()
	})

	test.afterAll(async () => {
		await page.close()
	})

	const addStatsDialog = () =>
		page.getByRole('dialog').filter({
			has: page.getByRole('heading', { name: 'Add stats' }),
		})

	// Opens the add stats dialog on the team page, picks the game against
	// `opponent`, adds a goal for Player One and saves
	async function addGoalForPlayerOne(opponent: string) {
		await page.goto(`/${teamSlug}`)
		await page.getByRole('button', { name: 'Add stats', exact: true }).click()

		const dialog = addStatsDialog()
		await expect(dialog).toBeVisible({ timeout: 10000 })

		await dialog.getByRole('combobox').click()
		await page.getByRole('option', { name: `vs ${opponent}` }).click()

		await dialog.getByRole('searchbox', { name: 'Search players' }).fill('One')
		const playerOneRow = dialog.locator('li').filter({ hasText: 'Player One' })
		await expect(dialog.locator('li')).toHaveCount(1)
		await playerOneRow.getByRole('button', { name: '⚽️' }).click()
		await expect(playerOneRow).toContainText('+1⚽️')

		await dialog.getByRole('button', { name: 'Save' }).click()

		return dialog
	}

	test('sign up and create a team', async () => {
		await page.goto('/signup')
		await page.locator('#email_input').fill(email)
		await page.locator('#name_input').fill('Test User')
		await page.locator('#password_input').fill(password)
		await page.locator('#repeat_password_input').fill(password)
		await page.getByRole('button', { name: 'Sign up' }).click()

		// New accounts stop at the "how did you hear about us" survey first
		await expect(page).toHaveURL(/\/welcome/)

		await page.goto('/teams/new')
		await page.waitForLoadState('networkidle')
		await page.getByLabel('Team Name').fill(teamName)
		await page.getByLabel('Slug').clear()
		await page.getByLabel('Slug').fill(teamSlug)

		// Wait for slug availability check
		await expect(page.getByText('Slug available')).toBeVisible({
			timeout: 10000,
		})

		await page.getByRole('button', { name: 'Create Team' }).click()

		await expect(page).toHaveURL(new RegExp(`/${teamSlug}$`), {
			timeout: 30000,
		})
	})

	test('add 2 players', async () => {
		await page.goto(`/${teamSlug}/players`)

		// The dialog stays open after each save so several players can go in
		await page.getByRole('button', { name: 'Add player' }).click()
		const dialog = page.getByRole('dialog', { name: 'Add player' })
		for (const name of ['Player One', 'Player Two']) {
			await dialog.getByLabel('Name').fill(name)
			await dialog.getByRole('button', { name: 'Save' }).click()
			await expect(
				dialog.getByText(`${name} has been added to the team`)
			).toBeVisible({ timeout: 10000 })
		}
		await dialog.getByRole('button', { name: 'Close' }).first().click()
		await expect(dialog).not.toBeVisible()

		for (const name of ['Player One', 'Player Two']) {
			await expect(page.getByText(name, { exact: true })).toBeVisible()
		}
	})

	test('add 4 games', async () => {
		await page.goto(`/${teamSlug}/games`)

		for (let i = 1; i <= 4; i++) {
			await page.getByRole('button', { name: 'Add game' }).click()

			const dialog = page.getByRole('dialog')
			await expect(dialog).toBeVisible()
			// The date defaults to now, so every game counts as played today
			await dialog.getByLabel('Opponent').fill(`Opponent ${i}`)
			await dialog.getByRole('button', { name: 'Add' }).click()

			// Wait for the dialog to close (game was added successfully)
			await expect(dialog).not.toBeVisible({ timeout: 10000 })
			await expect(page.getByText(`Opponent ${i}`)).toBeVisible()
		}
	})

	test('stats on 3 games are free', async () => {
		for (let gameNum = 1; gameNum <= 3; gameNum++) {
			const dialog = await addGoalForPlayerOne(`Opponent ${gameNum}`)

			// Dialog closes once the stats are saved
			await expect(dialog).not.toBeVisible({ timeout: 10000 })
		}
	})

	test('stats on a 4th game show the paywall', async () => {
		const dialog = await addGoalForPlayerOne('Opponent 4')

		await expect(
			dialog.getByText(
				"You've tracked stats for 3 games, the max for free teams"
			)
		).toBeVisible({ timeout: 10000 })

		await expect(dialog.getByRole('link', { name: 'Subscribe' })).toBeVisible()

		// Dialog stays open on error so the paywall can be read
		await expect(dialog).toBeVisible()
	})

	test('stats on a free game played today can still be corrected', async () => {
		// Within 7 days of the game, adding to a used free game is a correction
		const dialog = await addGoalForPlayerOne('Opponent 1')

		await expect(dialog).not.toBeVisible({ timeout: 10000 })

		// Reopen on game 1 to see both goals were saved
		await page.getByRole('button', { name: 'Add stats', exact: true }).click()
		await expect(dialog).toBeVisible()
		await dialog.getByRole('combobox').click()
		await page.getByRole('option', { name: 'vs Opponent 1' }).click()
		await expect(
			dialog.locator('li').filter({ hasText: 'Player One' })
		).toContainText('2⚽️')
	})

	test('editing a free game without moving its date still saves', async () => {
		await page.goto(`/${teamSlug}/games`)

		// Each game card has a menu button; the one with the game's opponent
		// opens its menu
		const card = page
			.locator('div')
			.filter({ hasText: 'Opponent 1' })
			.filter({ has: page.getByRole('button') })
			.last()
		await card.getByRole('button').last().click()
		await page.getByRole('menuitem', { name: 'Edit' }).click()

		const dialog = page.getByRole('dialog')
		await expect(
			dialog.getByRole('heading', { name: 'Edit game against Opponent 1' })
		).toBeVisible()
		await dialog.getByLabel('Opponent').fill('Opponent 1 Renamed')
		await dialog.getByRole('button', { name: 'Update' }).click()

		await expect(dialog).not.toBeVisible({ timeout: 10000 })
		await expect(page.getByText('Opponent 1 Renamed')).toBeVisible()

		// The save landed, not just the dialog closing
		await page.reload()
		await expect(page.getByText('Opponent 1 Renamed')).toBeVisible()
	})
})
