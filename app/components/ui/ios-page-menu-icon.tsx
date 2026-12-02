// Safari's page menu button, next to the address bar since iOS 26
export function IosPageMenuIcon({ className }: { className?: string }) {
	return (
		<svg
			className={className}
			xmlns="http://www.w3.org/2000/svg"
			height="24"
			viewBox="0 0 24 24"
			width="24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
		>
			<path d="M4 7h16" />
			<path d="M4 12h13" />
			<path d="M4 17h8" />
		</svg>
	)
}
