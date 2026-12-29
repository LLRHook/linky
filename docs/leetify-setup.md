# Leetify match cards

Linky can turn a shared Leetify match link into a scoreboard card: the map, the score, and each player's kills, deaths, assists, ADR and Leetify Rating. Leetify asks for an API key. **Linky does not accept API keys through Discord**, so never paste one into a message, command or form.

Match cards work in a server when either of these is true:

- The bot's operator has set a key that covers the server.
- The server saved its own key before Linky stopped accepting them. That key keeps working until it is removed.

Otherwise Linky makes no request and leaves match links unchanged. To use your own key, [host your own Linky](self-hosting.md) and set `LEETIFY_API_KEY` in its environment.

## Check your server or remove a saved key

With **Manage Server**, run `/leetify`. The private panel says whether cards are on and whose key is used. If the server has a saved key, **Remove key** deletes it. It cannot be added back through Discord.

An **Add key** or **Replace key** button on an older panel, or a key form that was already open, no longer works: Linky refuses it without reading, checking or saving the key.

## If no card appears

- **The link stays unchanged:** check that the Articles setting is on in `/setup` and that `/leetify` says cards are on. `/diagnose link:<match link>` explains both.
- **A saved key stopped working:** Leetify may have revoked it. Remove it with `/leetify`; the operator's key is then used if it covers the server.
- **A new match shows nothing:** Leetify may still be processing it. Share it again later.
- **Direct messages:** a server's saved key works only in that server.

## Where a saved key is kept

A saved key stays in a private file on the bot's host and is sent only to Leetify's API. Linky never shows it. **Remove key** deletes it, and so does removing Linky from the server. You can also delete the key at any time on [Leetify's site](https://leetify.com/app/developer).
