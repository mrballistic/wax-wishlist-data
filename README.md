# Wax Wishlist data

The release lists and covers that the [Wax Wishlist](https://waxwishlist.com/) apps for iPhone and Android download, and that its website is built from.

This is a fan-made project. It is **not affiliated with, endorsed by, or sponsored by** Record Store Day or any participating label, artist, or store.

## What’s here

| File | What it is |
|---|---|
| `current.json` | The current drop |
| `seasons.json` | Every drop, newest first |
| `markets.json` | The country lists, and the countries each one covers |
| `app.json` | The oldest app versions these files support |
| `releases/<drop>/releases.json` | The releases of one drop |
| `releases/<drop>/extras.json` | Releases sold in neither the US nor the UK, when a drop has them |
| `releases/<drop>/art/` | Covers |
| `docs/` | The [privacy policy](https://mrballistic.github.io/wax-wishlist-data/privacy/) |

`package.json`, `pnpm-lock.yaml` and `scripts/` are used to build the iPhone app.

The files are published automatically. A change made here by hand stops the next update until someone has looked at it.

## Credits

This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.
