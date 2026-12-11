# Gordian Quest Party Builder

A fan-made planner for **Gordian Quest**: build a party of three heroes with the game's real numbers — skill grids that unlock
like in the game, talents, gear with affixes, sockets and runes, decks with ranks, masteries and sideboard — then compare,
share and discuss builds with other players.

**Use it:** https://b-man-altf4.github.io/gordian-quest-builder/ · **Report a bug:** use the 🐞 button on the site (it opens a pre-filled issue here)

## Features
- **Import your game save** (PC, Steam Deck, Android): every hero comes in exactly as you play them — read in your browser, never uploaded.
- Skill grid, talents, equipment (affixes, augments, rune sockets), deck with main deck / sideboard, synergy sockets, run bonuses (artifacts).
- **Accurate:** checked against real save files — max HP, AP, SP, hand size and minimum deck size match the game for every hero tested,
  and card mastery choices are computed by the game's own code. See [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) for what is not calculated.
- **Improve a build:** edit it and see the differences against the build as played; pilot notes per hero and a team plan.
- **Best item finder**, opening-hand **draw odds**, **compare** two builds, keyword tooltips, an **encyclopedia** of every card, item, talent and rune.
- **Community:** publish your party (and any of your other heroes) as public, link-only or private; vote, comment, copy a build with credit, report abuse; share links, codes and images.

## Privacy
Save files are read locally by your browser. Parties are stored in your browser unless you publish them. Publishing uses an anonymous
account tied to your browser — only that browser can edit, hide or delete what it published. A published build can be public, link-only
(not listed; only people with the link can open it) or private (only you); the database enforces this with row-level security. Optional visit counts use GoatCounter (no cookies).

## Credits and takedown
Gordian Quest, its art, names and data belong to **Mixed Realms**. This project is not affiliated with or endorsed by Mixed Realms.
Game data and art are used to make an accurate fan tool; if you are the rights holder and want anything removed, please open an issue
or contact the maintainer and it will be taken down.

## Development
See [docs/SETUP.md](docs/SETUP.md) (local server, tests, deploying, community database). Technical reference: [REFERENCE.md](REFERENCE.md).
