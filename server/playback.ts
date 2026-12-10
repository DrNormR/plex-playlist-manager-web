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

const TEXT_SUBS = ['srt', 'subrip', 'vtt', 'webvtt', 'ass', 'ssa'];

/** Audio and subtitle tracks of a part, as the player needs them. */
function tracksOf(part: any) {
  const streams: any[] = part?.Stream ?? [];
  const audio = streams
    .filter((s) => s.streamType === 2)
    .map((s) => ({
      id: String(s.id),
      title: String(s.extendedDisplayTitle ?? s.displayTitle ?? s.language ?? `Track ${s.index}`),
      language: s.languageCode as string | undefined,
      codec: s.codec as string | undefined,
      selected: !!s.selected,
      isDefault: !!s.default,
    }));
  const subtitles = streams
    .filter((s) => s.streamType === 3)
    .map((s) => ({
      id: String(s.id),
      title: String(s.extendedDisplayTitle ?? s.displayTitle ?? s.language ?? 'Subtitles') + (s.title && !String(s.displayTitle ?? '').includes(s.title) ? ` (${s.title})` : ''),
      language: s.languageCode as string | undefined,
      codec: String(s.codec ?? ''),
      forced: !!s.forced,
      // A separate file next to the video (has its own key): can be sent as text, no burning needed.
      external: !!s.key,
      text: TEXT_SUBS.includes(String(s.codec ?? '').toLowerCase()),
      selected: !!s.selected,
    }));
  return { audio, subtitles };
}

/** Every version (file) of a title, with what the "Play Version" list shows. */
export function versionsOf(m: any) {
  return ((m?.Media ?? []) as any[]).map((md, index) => {
    const parts: any[] = md.Part ?? [];
    const file = String(parts[0]?.file ?? '');
    return {
      id: String(md.id),
      index,
      fileName: file.split(/[\\/]/).pop() ?? '',
      file,
      parts: parts.length,
      duration: (md.duration ?? parts.reduce((a: number, pt: any) => a + (pt.duration ?? 0), 0)) || undefined,
      size: parts.reduce((a: number, pt: any) => a + (Number(pt.size) || 0), 0) || undefined,
      container: md.container as string | undefined,
      videoCodec: md.videoCodec as string | undefined,
      videoResolution: md.videoResolution as string | undefined,
      width: md.width as number | undefined,
      height: md.height as number | undefined,
      videoFrameRate: md.videoFrameRate as string | undefined,
      audioCodec: md.audioCodec as string | undefined,
      audioChannels: md.audioChannels as number | undefined,
      bitrate: md.bitrate as number | undefined,
      edition: (md.editionTitle ?? m.editionTitle) as string | undefined,
      title: md.title as string | undefined,
    };
  });
}

/** SRT (or ASS) text to WebVTT for a <track> element. */
/** Frames per second of a version's video, from the stream (exact) or Plex's label (e.g. "24p"). */
export function fpsOf(media: any): number | undefined {
  const vs = (media?.Part?.[0]?.Stream ?? []).find((s: any) => s.streamType === 1);
  const exact = Number(vs?.frameRate);
  if (exact > 0) return exact;
  const byLabel: Record<string, number> = { '24p': 23.976, '25p': 25, '30p': 29.97, '48p': 48, '50p': 50, '60p': 59.94, NTSC: 29.97, PAL: 25 };
  return byLabel[String(media?.videoFrameRate ?? '')];
}

/** Chapter markers Plex found in the file. */
export function chaptersOf(m: any) {
  return ((m?.Chapter ?? []) as any[])
    .filter((c) => Number.isFinite(Number(c.startTimeOffset)))
    .map((c, i) => ({
      index: Number(c.index ?? i + 1),
      title: String(c.tag || `Chapter ${c.index ?? i + 1}`),
      start: Number(c.startTimeOffset),
      end: Number(c.endTimeOffset ?? 0) || undefined,
      thumb: c.thumb ? String(c.thumb) : undefined,
    }))
    .sort((a, b) => a.start - b.start);
}

export function toVtt(text: string, codec: string) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT/.test(t)) return t;
  if (codec === 'ass' || codec === 'ssa') {
    const out = ['WEBVTT', ''];
    const fmt = /^Format:\s*(.+)$/m.exec(t.split('[Events]')[1] ?? '')?.[1].split(',').map((x) => x.trim().toLowerCase()) ?? [];
    const iS = fmt.indexOf('start'), iE = fmt.indexOf('end'), iT = fmt.indexOf('text');
    const ts = (x: string) => {
      const [h, m, sec] = x.trim().split(':');
      const [s2, cs = '0'] = sec.split('.');
      return `${h.padStart(2, '0')}:${m.padStart(2, '0')}:${s2.padStart(2, '0')}.${cs.padEnd(3, '0').slice(0, 3)}`;
    };
    for (const line of t.split('\n')) {
      if (!line.startsWith('Dialogue:') || iS < 0) continue;
      const parts = line.slice(9).split(',');
      const text2 = parts.slice(iT).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').trim();
      if (text2) out.push(`${ts(parts[iS])} --> ${ts(parts[iE])}`, text2, '');
    }
    return out.join('\n');
  }
  // SRT: commas to dots in timestamps, drop cue numbers.
  return 'WEBVTT\n\n' + t.replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2').replace(/^\d+\n(?=\d\d:\d\d)/gm, '');
}

/** Formats a browser <video> element plays as-is. Anything else goes through the transcoder. */
function directPlayable(media: any) {
  const c = String(media?.container ?? '').toLowerCase();
  const v = String(media?.videoCodec ?? '').toLowerCase();
  const a = String(media?.audioCodec ?? '').toLowerCase();
  if (['mp4', 'm4v', 'mov'].includes(c)) return v === 'h264' && ['aac', 'mp3', ''].includes(a);
  if (c === 'webm') return ['vp8', 'vp9', 'av1'].includes(v) && ['opus', 'vorbis', ''].includes(a);
  return false;
}

/**
 * Which version to play: the one asked for; otherwise the first, unless the browser can't play
 * that one as it is but can play another (e.g. a copy Plex optimized), which then saves converting.
 */
export function pickVersion(media: any[], wanted: string) {
  const asked = media.findIndex((x) => String(x.id) === wanted);
  if (asked >= 0) return asked;
  if (media.length > 1 && !directPlayable(media[0])) {
    const easy = media.findIndex(directPlayable);
    if (easy > 0) return easy;
  }
  return 0;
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
  /**
   * Ask Plex for its plan before starting a conversion, as Plex's own players do. Without it,
   * Plex refuses (400) to start a title again soon after it was stopped, which breaks retries,
   * resuming, and changing version, subtitles or audio.
   */
  const transcodeDecision = async (acct: Account, q: URLSearchParams) => {
    const u = new URL('/video/:/transcode/universal/decision', serverUrl());
    q.forEach((v, k) => u.searchParams.set(k, v));
    u.searchParams.set('X-Plex-Token', acct.serverToken);
    const r = await fetch(u, { headers: { ...playerHeaders(acct.serverToken), Accept: 'application/json', 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!r) return; // starting the stream will report any real problem
    const mc = (await r.json().catch(() => null))?.MediaContainer;
    if (!r.ok) return console.warn(`[player] transcode decision ${r.status} for ${q.get('path')}`);
    // 1xxx: OK; 2xxx and up: Plex can't play or convert it.
    if (Number(mc?.generalDecisionCode ?? 0) >= 2000) {
      throw new PlexError(502, `Plex can't convert this file: ${mc?.generalDecisionText || mc?.transcodeDecisionText || 'no reason given'}`);
    }
  };

  /** How to play one item: a URL on this app (direct file or HLS), plus where to resume. */
  router.get('/play/:rk', async (req, res) => {
    const rk = String(req.params.rk);
    if (!/^\d+$/.test(rk)) throw new PlexError(400, 'Bad item');
    const p = pms(res);
    const j = await p.get(`/library/metadata/${rk}`, { includeChapters: 1 });
    const m = j?.MediaContainer?.Metadata?.[0];
    if (!m) throw new PlexError(404, 'Title not found');
    // "Play Version": a chosen version by media id, otherwise the first one (as Plex does).
    const versions = versionsOf(m);
    const wanted = String(req.query.media ?? '');
    const mediaIndex = pickVersion(m.Media ?? [], wanted);
    const media = m.Media?.[mediaIndex];
    const part = media?.Part?.[0];
    if (!part?.key) throw new PlexError(400, 'This title has no playable file.');
    const base = `/api/a/${encodeURIComponent(String((req.params as Record<string, string>).acct))}/pms`;
    const tracks = tracksOf(part);
    const sub = tracks.subtitles.find((x) => x.selected);
    const firstAudio = tracks.audio.find((x) => x.isDefault) ?? tracks.audio[0];
    const audioSel = tracks.audio.find((x) => x.selected);
    // The browser can only show a chosen subtitle itself if it's a separate text file; anything
    // else is drawn into the picture by Plex. A non-default audio track also needs Plex.
    const needsPlex = (!!sub && !(sub.external && sub.text)) || (!!audioSel && !!firstAudio && audioSel.id !== firstAudio.id);
    const force = req.query.transcode === '1' || needsPlex;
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
        mediaIndex: String(mediaIndex),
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
      await transcodeDecision(account(req), q);
    }
    res.json({
      mode,
      url,
      session,
      duration: media?.duration ?? m.duration,
      viewOffset: m.viewOffset ?? 0,
      title: m.title,
      container: media?.container,
      videoCodec: media?.videoCodec,
      audioCodec: media?.audioCodec,
      partId: String(part.id),
      mediaId: String(media.id),
      versions,
      fps: fpsOf(media),
      chapters: chaptersOf(m),
      /** Plex's seek-bar thumbnails (if made for this file): add the time in ms. */
      previewThumbs: part.indexes ? `${base}/library/parts/${part.id}/indexes/${String(part.indexes).split(',')[0]}/` : undefined,
      ...tracks,
      /** A selected separate text subtitle the page shows itself. */
      sidecar: sub && sub.external && sub.text && mode === 'direct' ? `/api/a/${encodeURIComponent(String((req.params as Record<string, string>).acct))}/play/subtitle/${sub.id}?codec=${encodeURIComponent(sub.codec)}` : undefined,
      burnedSubtitle: sub && mode === 'hls' ? sub.id : undefined,
    });
  });

  /** Choose the audio / subtitle track (saved for this profile, like choosing it in Plex). 0 = subtitles off. */
  router.post('/play/streams', async (req, res) => {
    const partId = String(req.body?.partId ?? '');
    if (!/^\d+$/.test(partId)) throw new PlexError(400, 'Bad part');
    const params: Record<string, string> = { allParts: '1' };
    if (req.body?.audioStreamID !== undefined) params.audioStreamID = String(Number(req.body.audioStreamID) || 0);
    if (req.body?.subtitleStreamID !== undefined) params.subtitleStreamID = String(Number(req.body.subtitleStreamID) || 0);
    await pms(res).put(`/library/parts/${partId}`, params);
    res.json({ ok: true });
  });

  /** A separate subtitle file, converted to WebVTT for the browser. */
  router.get('/play/subtitle/:id', async (req, res) => {
    const id = String(req.params.id);
    if (!/^\d+$/.test(id)) throw new PlexError(400, 'Bad subtitle');
    const r = await pms(res).raw(`/library/streams/${id}`);
    if (!r.ok) throw new PlexError(r.status, `Plex could not send the subtitles (${r.status}).`);
    const buf = Buffer.from(await r.arrayBuffer());
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) text = buf.toString('latin1'); // older subtitle files
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(toVtt(text, String(req.query.codec ?? 'srt').toLowerCase()));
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
    // Uncompressed: fetch would unpack a compressed reply but we'd pass on the packed length,
    // which cut long playlists short in the browser.
    const headers: Record<string, string> = { ...playerHeaders(acct.serverToken), Accept: '*/*', 'Accept-Encoding': 'identity' };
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
    const packed = !!r.headers.get('content-encoding'); // in case Plex compresses anyway
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified']) {
      if (packed && h === 'content-length') continue;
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

  /** Odd player events (e.g. an "ended" before anything played), written to the server log. */
  router.post('/play/:rk/log', (req, res) => {
    const event = String(req.body?.event ?? '').slice(0, 40).replace(/[^\w-]/g, '');
    const detail = JSON.stringify(req.body?.detail ?? {}).slice(0, 500);
    console.log(`[player] ${new Date().toISOString()} ${account(req).name} item ${String(req.params.rk).replace(/\D/g, '')}: ${event} ${detail}`);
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
