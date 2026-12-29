# Leetify match cards: add your server's key

Linky can turn a shared Leetify match link into a scoreboard card: the map, the score, and each player's kills, deaths, assists, ADR and Leetify Rating. Leetify asks for an API key, so each server adds its own. The key is free. You need **Manage Server**.

1. Sign in at [leetify.com/app/developer](https://leetify.com/app/developer), create a key and copy it.
2. In your Discord server, run `/leetify` and press **Add key**.
3. Paste the key and submit. Linky checks it with Leetify and says whether it was saved.
4. Share a match link, such as `https://leetify.com/public/match-details/...`, in a channel where Linky is on.

Only you can see the `/leetify` panel, and Linky never shows the key again. To change or delete it, run `/leetify` and press **Replace key** or **Remove key**.

## If no card appears

- **"Leetify did not accept that key":** copy the whole key again, or create a new one.
- **The link stays unchanged:** check that the Articles setting is on in `/setup` and that `/leetify` says cards are on. `/diagnose link:<match link>` explains both.
- **A new match shows nothing:** Leetify may still be processing it. Share it again later.
- **Direct messages:** a server's key works only in that server.

## Where the key goes

Linky stores the key in a private file on the bot's host and sends it only to Leetify's API. **Remove key** deletes it, and so does removing Linky from the server. You can also delete the key on Leetify's site at any time.

If you run your own Linky, `LEETIFY_API_KEY` sets one key for every server; see [self-hosting](self-hosting.md).
