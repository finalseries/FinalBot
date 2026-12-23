export function SourceLink({ url }: { url: string }) {
	// Not known right after a session ended; the next load has it.
	if (!url) return null;
	return <a href={url} target="_blank" rel="noreferrer" className="ml-1 underline underline-offset-2 hover:text-foreground">原始码（AGPL-3.0）</a>;
}
