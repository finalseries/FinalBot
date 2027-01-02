# Movie recommendations: how it works and what was tried

Covers `services/movies/`. Entry points and checks are in [feature-map.md](feature-map.md).

## Who owns what

- A viewing profile (Trakt account, region) is created on the website and stored in the admin. It belongs to the website account, and linking Discord is optional.
- `/movie subscribe` only turns on daily recommendations, with `PUT /internal/movies/subscribers/{discordId}`. A 404 means this Discord account has no profile yet, so the bot replies with `${SITE_URL}/connect/discord`. That page logs in with Discord or links Discord to the current account, then asks for Trakt access. `/movie unsubscribe` turns recommendations off and keeps the profile.
- The admin's statistics sync computes taste data, and `loadTaste` in `taste.ts` reads the stored copy, at most a day old. Recommendations skip a new subscriber until the first sync finishes.
- `tmdb.ts`, `trakt.ts` and `wikipedia.ts` only forward requests to the admin's `/internal/movies/sources/*`, which holds the keys and counts usage. A new TMDB or Trakt path must also be added to the allowlist in the admin's `sources/*.py`.

## `/movie recommend`

Picks a random film the user has not seen and posts it publicly in the channel.

- The admin (`movie/recommend.py`) owns the candidate pools, the quota (3 a day by default), the 30-day no-repeat rule and the Trakt writes. The bot draws the card (`services/movies/picks.ts`) and handles the buttons.
- Button ids look like `pick:<action>:<pickId>:<userId>`. `services/picks.ts` handles the actions shared with `/anime recommend` and lets only the person who ran the command use them. `pick:ask` ("AI 怎么看") is handled in `services/movies/picks.ts` and is open to everyone.
- It needs Trakt access granted on the website. Without it the admin answers 403 `traktRequired`.
- "Want to watch" adds the film to the Trakt watchlist. "Seen it" on an unrated film first asks for a score from 1 to 10, then writes the rating and the watch.

## Decisions already tested

- **Ranking uses rules** (`taste.ts`). Voyage content vectors (`embeddings.ts`, `similar.ts`) did not rank better on real data. They are used only to show the AI the most similar titles in the user's history.
- **The AI judge defaults to Sonnet** (`judge.ts`). Haiku was clearly worse: it compared TMDB's public score with the user's own average and missed people the user follows.
- **The predicted score is the AI's own number.** It has never been calibrated.
- **Special formats** (IMAX, 4DX, ScreenX…) come from English Wikipedia, because IMAX, CJ 4DPLEX and IMDb block bots and TMDB has no such data.
  - `wikipedia.ts` finds the article through TMDB's Wikidata id and picks the sentences that mention a format.
  - The same Sonnet call judges them from those sentences only, never from memory, since most candidates are newer than the model's training data.
  - For a release reminder, Haiku reads the sentences again if they changed (`extractFormats`).
  - Queue and space out Wikimedia requests. Sending them too fast gets the bot blocked.
