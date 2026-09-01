'use strict';

/**
 * Scans every blog post description for YouTube / SoundCloud links and makes
 * sure each blog post has a media player populated with those tracks.
 *
 * Rules:
 *  - SoundCloud playlists (widget iframes with an api.soundcloud.com/playlists
 *    id, or page URLs containing /sets/) are expanded into their first
 *    5 tracks, added individually. The playlist itself is not added.
 *  - SoundCloud widget iframes embedding api.soundcloud.com/tracks/<id> are
 *    resolved to the track's permalink URL.
 *  - SoundCloud artist-profile URLs (single path segment) and YouTube
 *    `videoseries` playlist embeds are ignored — they are not playable tracks.
 *  - A blog that already has a linked media player keeps it; only missing
 *    tracks are added.
 *  - An unlinked media player whose title matches the blog title (en or es)
 *    is reused and linked instead of creating a duplicate.
 *  - Otherwise a new player titled "[BLOG] <en title>" is created.
 *  - Tracks that already exist as media items attached to another player are
 *    skipped and reported (media items belong to a single player).
 *
 * Playlist/track-id resolution uses SoundCloud's public api-v2 with a
 * client_id scraped from the SoundCloud web app (no credentials involved).
 *
 * Usage: node scripts/link-blog-media.js [--dry-run]
 */

const { parseMediaUrl } = require('../src/api/media-item/utils/parse-media-url');

const BLOG_UID = 'api::blog-post.blog-post';
const PLAYER_UID = 'api::media-player.media-player';
const ITEM_UID = 'api::media-item.media-item';
const LOCALES = ['es', 'en'];
const PLAYLIST_TRACK_LIMIT = 5;

const URL_RE = /https?:\/\/[^\s"'<>()\\]+/g;
// Matches api.soundcloud.com/playlists/... and /tracks/... inside widget
// iframe srcs, where the id may appear bare or as a double-encoded URN
// (soundcloud%253Aplaylists%253A<id>).
const SC_API_EMBED_RE =
	/api\.soundcloud\.com\/(playlists|tracks)\/(?:soundcloud%253A(?:playlists|tracks)%253A)?(\d+)/gi;

// ---------------------------------------------------------------------------
// SoundCloud api-v2 helpers
// ---------------------------------------------------------------------------

let clientIdPromise = null;

function getClientId() {
	if (!clientIdPromise) {
		clientIdPromise = (async () => {
			const home = await (
				await fetch('https://soundcloud.com/', {
					headers: { 'User-Agent': 'Mozilla/5.0' },
				})
			).text();
			const scripts = [
				...home.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g),
			].map(m => m[1]);
			for (const src of scripts.reverse()) {
				const js = await (await fetch(src)).text();
				const match = js.match(/client_id[:=]"([a-zA-Z0-9]{32})"/);
				if (match) return match[1];
			}
			throw new Error('Could not scrape a SoundCloud client_id.');
		})();
	}
	return clientIdPromise;
}

async function scApi(path) {
	const clientId = await getClientId();
	const glue = path.includes('?') ? '&' : '?';
	const response = await fetch(
		`https://api-v2.soundcloud.com${path}${glue}client_id=${clientId}`,
		{ headers: { Accept: 'application/json' } }
	);
	if (!response.ok) {
		throw new Error(`SoundCloud api-v2 ${response.status} for ${path}`);
	}
	return response.json();
}

const resolveCache = new Map();

function cached(key, fn) {
	if (!resolveCache.has(key)) resolveCache.set(key, fn());
	return resolveCache.get(key);
}

// First PLAYLIST_TRACK_LIMIT track permalink URLs of a playlist. api-v2 only
// hydrates the first few tracks; the rest are id-only stubs fetched on demand.
async function resolvePlaylistTracks(playlist) {
	const tracks = (playlist.tracks || []).slice(0, PLAYLIST_TRACK_LIMIT);
	const stubIds = tracks.filter(t => !t.permalink_url).map(t => t.id);

	let stubs = new Map();
	if (stubIds.length) {
		const fetched = await scApi(`/tracks?ids=${stubIds.join(',')}`);
		stubs = new Map(fetched.map(t => [t.id, t]));
	}

	return tracks
		.map(t => (t.permalink_url ? t : stubs.get(t.id)))
		.filter(t => t?.permalink_url)
		.map(t => t.permalink_url);
}

function playlistTracksById(id) {
	return cached(`playlist:${id}`, async () => {
		const playlist = await scApi(`/playlists/${id}`);
		return { title: playlist.title, urls: await resolvePlaylistTracks(playlist) };
	});
}

function playlistTracksByUrl(url) {
	return cached(`set:${url}`, async () => {
		const playlist = await scApi(`/resolve?url=${encodeURIComponent(url)}`);
		if (playlist?.kind !== 'playlist') {
			throw new Error(`Not a playlist: ${url}`);
		}
		return { title: playlist.title, urls: await resolvePlaylistTracks(playlist) };
	});
}

function trackPermalinkById(id) {
	return cached(`track:${id}`, async () => {
		const track = await scApi(`/tracks/${id}`);
		if (!track?.permalink_url) throw new Error(`No permalink for track ${id}`);
		return track.permalink_url;
	});
}

// ---------------------------------------------------------------------------
// Link extraction
// ---------------------------------------------------------------------------

function normalizeTitle(value) {
	return (value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function isSoundcloudSet(parsed) {
	const segments = parsed.key.replace(/^soundcloud:/, '').split('/').filter(Boolean);
	return segments.length >= 3 && segments[1] === 'sets';
}

function isSoundcloudProfile(parsed) {
	const segments = parsed.key.replace(/^soundcloud:/, '').split('/').filter(Boolean);
	return segments.length < 2;
}

function tryParse(url) {
	try {
		return parseMediaUrl(url.replace(/&amp;/g, '&'));
	} catch {
		return null;
	}
}

// Returns Map<canonicalKey, parsed> for one description's playable tracks,
// expanding playlists into their first PLAYLIST_TRACK_LIMIT tracks.
async function extractTracks(html, log) {
	const found = new Map();
	const add = parsed => {
		if (parsed && !found.has(parsed.key)) found.set(parsed.key, parsed);
	};
	const addPlaylist = async (label, resolution) => {
		try {
			const { title, urls } = await resolution;
			log(`  playlist "${title}" (${label}) → first ${urls.length} tracks`);
			for (const url of urls) add(tryParse(url));
		} catch (error) {
			log(`  ✖ could not resolve playlist ${label}: ${error.message}`);
		}
	};

	// Widget iframes that embed api.soundcloud.com ids.
	for (const [, kind, id] of (html || '').matchAll(SC_API_EMBED_RE)) {
		if (kind.toLowerCase() === 'playlists') {
			await addPlaylist(`playlists/${id}`, playlistTracksById(id));
		} else {
			try {
				add(tryParse(await trackPermalinkById(id)));
			} catch (error) {
				log(`  ✖ could not resolve track ${id}: ${error.message}`);
			}
		}
	}

	// Plain URLs (anchors, visible text, youtube embeds).
	for (const raw of (html || '').match(URL_RE) || []) {
		const parsed = tryParse(raw);
		if (!parsed) continue;
		if (parsed.type === 'youtube' && parsed.key === 'youtube:videoseries') continue;
		if (parsed.type === 'soundcloud') {
			if (isSoundcloudProfile(parsed)) continue;
			if (isSoundcloudSet(parsed)) {
				await addPlaylist(parsed.key, playlistTracksByUrl(parsed.url));
				continue;
			}
		}
		add(parsed);
	}

	return found;
}

// Mirrors the duplicate-lookup logic in the media-item lifecycle so we detect
// items stored with legacy key formats (bare video id / full URL).
function lookupConditions(parsed) {
	const conditions = [{ key: parsed.key }, { url: parsed.url }];
	if (parsed.type === 'youtube') {
		conditions.push({ key: parsed.key.replace(/^youtube:/, '') });
	}
	if (parsed.type === 'soundcloud') {
		conditions.push({ key: parsed.url });
	}
	return conditions;
}

function canonicalKey(item) {
	try {
		return parseMediaUrl(item.url).key;
	} catch {
		return item.key || item.url;
	}
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
	const dryRun = process.argv.includes('--dry-run');

	const { createStrapi, compileStrapi } = require('@strapi/strapi');
	const appContext = await compileStrapi();
	const strapi = await createStrapi(appContext).load();
	strapi.log.level = 'error';

	console.log(dryRun ? 'Dry run — no writes.\n' : 'Linking blog media...\n');

	try {
		// Gather blog documents (draft content matches published content).
		const docs = new Map();
		const pendingLogs = new Map();
		for (const locale of LOCALES) {
			const posts = await strapi.documents(BLOG_UID).findMany({
				locale,
				status: 'draft',
				populate: { media_player: true },
				limit: 500,
			});
			for (const post of posts) {
				if (!docs.has(post.documentId)) {
					docs.set(post.documentId, { titles: {}, tracks: new Map(), linkedPlayer: null });
					pendingLogs.set(post.documentId, []);
				}
				const doc = docs.get(post.documentId);
				doc.titles[locale] = post.title;
				if (post.media_player) doc.linkedPlayer = post.media_player;
				const log = line => pendingLogs.get(post.documentId).push(line);
				for (const [key, parsed] of await extractTracks(post.description, log)) {
					if (!doc.tracks.has(key)) doc.tracks.set(key, parsed);
				}
			}
		}

		// Existing players, indexed by normalized title, for reuse matching.
		const players = await strapi.documents(PLAYER_UID).findMany({
			status: 'draft',
			populate: { media_items: true },
			limit: 500,
		});
		const playersByTitle = new Map();
		for (const player of players) {
			const title = normalizeTitle(player.title);
			if (!playersByTitle.has(title)) playersByTitle.set(title, player);
		}
		const linkedPlayerDocIds = new Set(
			[...docs.values()]
				.filter(d => d.linkedPlayer)
				.map(d => d.linkedPlayer.documentId)
		);

		for (const [documentId, doc] of docs) {
			const label = doc.titles.en || doc.titles.es || documentId;
			console.log(`\n▶ ${label}`);
			for (const line of [...new Set(pendingLogs.get(documentId))]) console.log(line);

			if (doc.tracks.size === 0 && !doc.linkedPlayer) {
				console.log('  no media links found — skipped');
				continue;
			}

			// Resolve target player: already linked > title match > create new.
			let player = null;
			let needsBlogLink = false;
			let createdPlayer = false;

			if (doc.linkedPlayer) {
				player = players.find(p => p.documentId === doc.linkedPlayer.documentId) || null;
				if (!player) {
					console.log('  ⚠ linked player not found among drafts — skipped');
					continue;
				}
				console.log(`  player (already linked): "${player.title}"`);
			} else {
				const match =
					playersByTitle.get(normalizeTitle(doc.titles.en)) ||
					playersByTitle.get(normalizeTitle(doc.titles.es));
				if (match && !linkedPlayerDocIds.has(match.documentId)) {
					player = match;
					needsBlogLink = true;
					console.log(`  player (reusing by title): "${player.title}"`);
				} else {
					needsBlogLink = true;
					createdPlayer = true;
					const title = `[BLOG] ${doc.titles.en || doc.titles.es}`;
					console.log(`  player (creating): "${title}"`);
					if (!dryRun) {
						player = await strapi.documents(PLAYER_UID).create({
							data: { title, autoplay: false, isExpanded: false },
						});
						await strapi.documents(PLAYER_UID).publish({ documentId: player.documentId });
					} else {
						player = { documentId: '(dry-run)', title, media_items: [], publishedAt: true };
					}
				}
			}

			if (player) linkedPlayerDocIds.add(player.documentId);

			// Publish reused players that only exist as drafts.
			if (!dryRun && !createdPlayer && player.publishedAt === null) {
				const publishedVersion = await strapi
					.documents(PLAYER_UID)
					.findOne({ documentId: player.documentId, status: 'published' });
				if (!publishedVersion) {
					await strapi.documents(PLAYER_UID).publish({ documentId: player.documentId });
					console.log('  published draft-only player');
				}
			}

			const existingKeys = new Set((player.media_items || []).map(canonicalKey));

			for (const [key, parsed] of doc.tracks) {
				if (existingKeys.has(key)) continue;

				// Does this track already exist as a media item (any key format)?
				const rows = await strapi.db.query(ITEM_UID).findMany({
					where: { $or: lookupConditions(parsed) },
					select: ['id', 'document_id'],
				});
				const existingDocId = rows[0]?.document_id || rows[0]?.documentId || null;

				if (existingDocId) {
					const existingItem = await strapi.documents(ITEM_UID).findOne({
						documentId: existingDocId,
						populate: { media_player: true },
					});

					if (existingItem?.media_player) {
						console.log(
							`  ⚠ skipped ${key} — already attached to player "${existingItem.media_player.title}"`
						);
						continue;
					}

					console.log(`  connecting existing item: ${key}`);
					if (!dryRun) {
						try {
							await strapi.documents(ITEM_UID).update({
								documentId: existingDocId,
								data: { media_player: { set: [player.documentId] } },
							});
							await strapi.documents(ITEM_UID).publish({ documentId: existingDocId });
						} catch (error) {
							console.log(`  ✖ failed to connect ${key}: ${error.message}`);
						}
					}
					continue;
				}

				console.log(`  adding: ${parsed.url}`);
				if (!dryRun) {
					try {
						const item = await strapi.documents(ITEM_UID).create({
							data: {
								url: parsed.url,
								media_player: { set: [player.documentId] },
							},
						});
						await strapi.documents(ITEM_UID).publish({ documentId: item.documentId });
					} catch (error) {
						console.log(`  ✖ failed to add ${parsed.url}: ${error.message}`);
					}
				}
			}

			if (needsBlogLink) {
				console.log('  linking player to blog post (es + en) and publishing');
				if (!dryRun) {
					for (const locale of LOCALES) {
						await strapi.documents(BLOG_UID).update({
							documentId,
							locale,
							data: { media_player: { set: [player.documentId] } },
						});
						await strapi.documents(BLOG_UID).publish({ documentId, locale });
					}
				}
			}
		}

		console.log('\nDone.');
	} finally {
		await strapi.destroy();
	}
}

main().catch(error => {
	console.error('❌ link-blog-media failed:', error);
	process.exit(1);
});
