import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import type { Request, Response, Router } from 'express';
import { getConfig, type Account } from './config.js';
import { PlexError, Pms, plexHeaders, serverIdentity } from './plex.js';

/**
 * Playing in the browser (direct play or Plex's HLS transcoder, proxied so tokens stay here),
 * reporting progress back to Plex, and casting to Plex players through play queues.
 */

const PLAYER_ID = () => `${getConfig().clientId}-player`;

/** Formats a browser <video> element plays as-is. Anything else goes through the transcoder. */
function directPlayable(media: any) {
  const c = String(media?.container ?? '').toLowerCase();
  const v = String(media?.videoCodec ?? '').toLowerCase();
  const a = String(media?.audioCodec ?? '').toLowerCase();
  if (['mp4', 'm4v', 'mov'].includes(c)) return v === 'h264' && ['aac', 'mp3', ''].includes(a);
  if (c === 'webm') return ['vp8', 'vp9', 'av1'].includes(v) && ['opus', 'vorbis', ''].includes(a);
  return false;
}

function playerHeaders(token: string) {
  return {
    ...plexHeaders(token),
    'X-Plex-Client-Identifier': PLAYER_ID(),
    'X-Plex-Platform': 'Chrome',
    'X-Plex-Device': 'Web',
    'X-Plex-Device-Name': 'Plex Manager',
    'X-Plex-Product': 'Plex Manager',
  };
}

export function registerPlaybackRoutes(
  router: Router,
  pms: (res: Response) => Pms,
  account: (req: Request) => Account,
  serverUrl: () => string,
) {
  /** How to play one item: a URL on this app (direct file or HLS), plus where to resume. */
  router.get('/play/:rk', async (req, res) => {
    const rk = String(req.params.rk);
    if (!/^\d+$/.test(rk)) throw new PlexError(400, 'Bad item');
    const p = pms(res);
    const j = await p.get(`/library/metadata/${rk}`);
    const m = j?.MediaContainer?.Metadata?.[0];
    if (!m) throw new PlexError(404, 'Title not found');
    const media = m.Media?.[0];
    const part = media?.Part?.[0];
    if (!part?.key) throw new PlexError(400, 'This title has no playable file.');
    const base = `/api/a/${encodeURIComponent(String((req.params as Record<string, string>).acct))}/pms`;
    const force = req.query.transcode === '1';
    const session = crypto.randomUUID();
    let url: string;
    let mode: 'direct' | 'hls';
    if (!force && directPlayable(media)) {
      mode = 'direct';
      url = base + String(part.key);
    } else {
      mode = 'hls';
      const q = new URLSearchParams({
        path: `/library/metadata/${rk}`,
        mediaIndex: '0',
        partIndex: '0',
        protocol: 'hls',
        fastSeek: '1',
        directPlay: '0',
        directStream: '1',
        directStreamAudio: '0',
        videoQuality: '100',
        maxVideoBitrate: '20000',
        subtitleSize: '100',
        audioBoost: '100',
        location: 'lan',
        subtitles: 'burn',
        copyts: '1',
        session,
        'X-Plex-Session-Identifier': session,
        'X-Plex-Platform': 'Chrome',
        'X-Plex-Product': 'Plex Web',
        'X-Plex-Client-Identifier': PLAYER_ID(),
      });
      url = `${base}/video/:/transcode/universal/start.m3u8?${q}`;
    }
    res.json({
      mode,
      url,
      session,
      duration: m.duration ?? media?.duration,
      viewOffset: m.viewOffset ?? 0,
      title: m.title,
      container: media?.container,
      videoCodec: media?.videoCodec,
      audioCodec: media?.audioCodec,
    });
  });

  /**
   * Stream relay. Only playback paths are allowed; the profile's token is added here.
   * Range requests pass through so seeking works for direct play.
   */
  router.get(/^\/pms\/(library\/parts\/.+|video\/:\/transcode\/universal\/.+)$/, async (req, res) => {
    const acct = account(req);
    const path = req.path.slice('/pms'.length);
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
    const u = new URL(path + (qs ? `?${qs}` : ''), serverUrl());
    u.searchParams.set('X-Plex-Token', acct.serverToken);
    const headers: Record<string, string> = { ...playerHeaders(acct.serverToken), Accept: '*/*' };
    if (req.headers.range) headers.Range = String(req.headers.range);
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    let r: globalThis.Response;
    try {
      r = await fetch(u, { headers, signal: ac.signal });
    } catch (e: any) {
      if (ac.signal.aborted) return;
      throw new PlexError(502, `Could not reach Plex: ${e?.cause?.code ?? e?.message ?? e}`);
    }
    res.status(r.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified']) {
      const v = r.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('Cache-Control', 'no-store');
    if (!r.body) return void res.end();
    Readable.fromWeb(r.body as any)
      .on('error', () => res.destroy())
      .pipe(res);
  });

  /** Report playback position so Plex keeps the resume point (and counts the play). */
  router.post('/play/:rk/timeline', async (req, res) => {
    const rk = String(req.params.rk);
    if (!/^\d+$/.test(rk)) throw new PlexError(400, 'Bad item');
    const acct = account(req);
    const state = ['playing', 'paused', 'stopped', 'buffering'].includes(req.body?.state) ? String(req.body.state) : 'playing';
    const time = Math.max(0, Math.round(Number(req.body?.time) || 0));
    const duration = Math.max(0, Math.round(Number(req.body?.duration) || 0));
    const u = new URL('/:/timeline', serverUrl());
    for (const [k, v] of Object.entries({
      ratingKey: rk,
      key: `/library/metadata/${rk}`,
      state,
      time: String(time),
      duration: String(duration),
      identifier: 'com.plexapp.plugins.library',
      playbackTime: String(time),
    })) {
      u.searchParams.set(k, v);
    }
    const r = await fetch(u, { headers: playerHeaders(acct.serverToken), signal: AbortSignal.timeout(15000) }).catch(() => null);
    // Fallback for servers that ignore timeline from unknown players: save the resume point directly.
    if (!r || !r.ok) {
      await pms(res).get('/:/progress', { key: rk, identifier: 'com.plexapp.plugins.library', time, state }).catch(() => {});
    }
    res.json({ ok: true });
  });

  /** Stop a transcode session when the player closes or moves on. */
  router.post('/play/stop', async (req, res) => {
    const session = String(req.body?.session ?? '');
    if (/^[\w-]{8,64}$/.test(session)) {
      await pms(res).get('/video/:/transcode/universal/stop', { session }).catch(() => {});
    }
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- casting

  /** Plex players signed in to this profile. */
  router.get('/cast/targets', async (req, res) => {
    const acct = account(req);
    if (!acct.plexTvToken) return void res.json([]);
    const r = await fetch('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1&includeIPv6=0', {
      headers: plexHeaders(acct.plexTvToken),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new PlexError(r.status, `plex.tv: ${r.status} ${r.statusText}`);
    const list: any[] = await r.json();
    res.json(
      list
        .filter((x) => String(x.provides ?? '').split(',').includes('player'))
        .map((x) => ({
          id: String(x.clientIdentifier),
          name: String(x.name),
          product: String(x.product ?? ''),
          platform: String(x.platform ?? ''),
          online: !!x.presence,
          lastSeenAt: x.lastSeenAt,
        })),
    );
  });

  /**
   * Start playback on a Plex player: make a play queue (a playlist from a given item, or single
   * items) on the server, then tell the player to play it. The player moves on by itself.
   */
  router.post('/cast', async (req, res) => {
    const acct = account(req);
    const p = pms(res);
    const target = String(req.body?.target ?? '');
    const startKey = String(req.body?.ratingKey ?? '');
    const playlistId = req.body?.playlistId ? String(req.body.playlistId) : undefined;
    const offset = Math.max(0, Math.round(Number(req.body?.offset) || 0));
    if (!target || !/^\d+$/.test(startKey)) throw new PlexError(400, 'Pick a device and a title');
    if (!acct.plexTvToken) throw new PlexError(400, 'This profile has no plex.tv sign-in, so it cannot cast.');

    // 1. Play queue on the server.
    const { id: machine } = await serverIdentity(serverUrl());
    const uri = playlistId
      ? `server://${machine}/com.plexapp.plugins.library/playlists/${playlistId}`
      : `server://${machine}/com.plexapp.plugins.library/library/metadata/${startKey}`;
    const pq = await p.post('/playQueues', {
      type: 'video',
      uri,
      playlistID: playlistId,
      key: `/library/metadata/${startKey}`,
      continuous: playlistId ? 0 : 1,
      repeat: 0,
      own: 1,
      includeChapters: 1,
    });
    const queueId = pq?.MediaContainer?.playQueueID;
    if (!queueId) throw new PlexError(502, 'Plex did not create a play queue.');

    // 2. Find the player and how to reach it.
    const rr = await fetch('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1&includeIPv6=0', {
      headers: plexHeaders(acct.plexTvToken),
      signal: AbortSignal.timeout(15000),
    });
    const resources: any[] = rr.ok ? await rr.json() : [];
    const player = resources.find((x) => String(x.clientIdentifier) === target);
    if (!player) throw new PlexError(404, 'That device is not signed in to this profile.');

    const su = new URL(serverUrl());
    const params = new URLSearchParams({
      key: `/library/metadata/${startKey}`,
      offset: String(offset),
      machineIdentifier: machine,
      address: su.hostname,
      port: su.port || (su.protocol === 'https:' ? '443' : '80'),
      protocol: su.protocol.replace(':', ''),
      token: acct.serverToken,
      containerKey: `/playQueues/${queueId}?window=200&own=1`,
      providerIdentifier: 'com.plexapp.plugins.library',
      type: 'video',
      commandID: String(Date.now() % 100000),
    });
    const headers = {
      ...plexHeaders(acct.plexTvToken),
      'X-Plex-Target-Client-Identifier': target,
    };

    // 3. Send the command: straight to the player when it has its own address (e.g. Roku),
    //    otherwise through the Plex server, which relays it to players connected to it.
    const tried: string[] = [];
    const routes = [
      ...((player.connections ?? []) as any[])
        .filter((c) => c.uri && !String(c.uri).includes(':32400') && !c.relay)
        .map((c) => String(c.uri)),
      serverUrl(),
    ];
    for (const base of routes) {
      try {
        const r = await fetch(`${base.replace(/\/$/, '')}/player/playback/playMedia?${params}`, {
          headers: base === serverUrl() ? { ...headers, 'X-Plex-Token': acct.serverToken } : headers,
          signal: AbortSignal.timeout(10000),
        });
        if (r.ok) return void res.json({ ok: true, via: base === serverUrl() ? 'server' : 'device', queueId });
        tried.push(`${new URL(base).host}: ${r.status}`);
      } catch (e: any) {
        tried.push(`${new URL(base).host}: ${e?.cause?.code ?? e?.name ?? 'failed'}`);
      }
    }
    throw new PlexError(
      502,
      `${player.name} didn't accept the command (${tried.join('; ')}). Make sure the Plex app is open on it and signed in as ${acct.name}. Some newer Plex apps don't allow remote control.`,
    );
  });
}
